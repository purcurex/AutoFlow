import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { link, unlink } from 'node:fs/promises'
import { once } from 'node:events'
import { finished } from 'node:stream/promises'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readSyncConfig, syncDatabaseOptions, syncRuntimeRequire, syncScope } from './workbench-sync-runtime.mjs'
import { confirmedFopOrigin } from './fop-confirmed-origin.mjs'

const entityCode = 'hzkj_orders'
const log = event => console.log(JSON.stringify(event))

function checkPage(meta, page, index, documents) {
  const query = page.query
  if (page.page_index !== index || query?.mode !== 'created' || query.pagination !== 'ordinary' ||
      query.pageNo !== index + 1 || query.to !== meta.upper || query.from !== meta.lower ||
      !Number.isSafeInteger(query.limit) || query.limit < 1 || query.limit > 200 ||
      !Array.isArray(documents) || documents.length > query.limit ||
      (index + 1 < meta.pages && documents.length !== query.limit)) throw Error('offline_invalid_page')
}
function checkComplete(meta, lastPage, count) {
  if (count !== meta.rows || !lastPage ||
      (!meta.sourcePublished && lastPage.query.verifiedTotal !== count &&
        lastPage.documents.length >= lastPage.query.limit))
    throw Error('offline_capture_completion_unverified')
}

export async function exportCapture(db, scope, path, digest, runId = null) {
  const [run] = await db.query(`SELECT id,lower_bound,upper_bound,page_count,row_count,state FROM hz_fop_timestamp_runs
    WHERE batch_id=$1 AND entity_code=$2 AND mode='initialize' AND ($3::uuid IS NULL OR id=$3)
    ORDER BY started_at DESC LIMIT 1`, [scope.batchId, entityCode, runId])
  if (!run?.upper_bound || !run.page_count) throw Error('offline_capture_missing')
  const meta = { version: 1, ...scope, runId: run.id, lower: run.lower_bound, upper: run.upper_bound,
    pages: run.page_count, rows: run.row_count, sourcePublished: ['applied', 'projection_pending'].includes(run.state) }
  const temporary = path + '.partial'
  const stream = createWriteStream(temporary, { flags: 'wx', mode: 0o600 })
  await once(stream, 'open')
  const done = finished(stream)
  done.catch(() => {})
  const hash = createHash('sha256')
  const write = async (value, hashed = true) => {
    const line = JSON.stringify(value) + '\n'
    if (hashed) hash.update(line)
    if (!stream.write(line)) await once(stream, 'drain')
  }
  let lastPage, count = 0
  try {
    await write(meta)
    for (let index = 0; index < meta.pages; index++) {
      const [page] = await db.query('SELECT page_index,query,documents,payload_hash FROM hz_fop_timestamp_pages WHERE run_id=$1 AND page_index=$2', [run.id, index])
      if (!page || digest(page.documents) !== page.payload_hash) throw Error('offline_capture_corrupt')
      checkPage(meta, page, index, page.documents)
      count += page.documents.length
      await write(page)
      lastPage = page
    }
    checkComplete(meta, lastPage, count)
    await write({ sha256: hash.digest('hex') }, false)
    stream.end()
    await done
    await link(temporary, path)
    log({ status: 'exported', rows: count, pages: meta.pages, path })
  } finally {
    stream.destroy()
    await done.catch(() => {})
    await unlink(temporary)
  }
}

export async function replayCapture(store, scope, path, runtime) {
  const { validateTimestampDocument, sourceTime } = runtime('workbench-replica/timestamp-sync')
  const { timestampPayloadDigest } = runtime('workbench-replica/timestamp-postgres')
  const input = createReadStream(path)
  const lines = createInterface({ input, crlfDelay: Infinity })
  const next = lines[Symbol.asyncIterator]()
  const hash = createHash('sha256')
  const read = async (hashed = true) => {
    const { done, value } = await next.next()
    if (done) throw Error('offline_capture_truncated')
    if (hashed) hash.update(value + '\n')
    return JSON.parse(value)
  }
  try {
    const meta = await read()
    if (meta.version !== 1 || ['batchId', 'tenantId', 'companyId', 'entityCode'].some(k => meta[k] !== scope[k]) ||
        !Number.isSafeInteger(meta.pages) || meta.pages < 1 || meta.pages > 1000 ||
        !Number.isSafeInteger(meta.rows) || meta.rows < 0 || meta.rows > 200000 ||
        sourceTime(meta.lower) >= sourceTime(meta.upper)) throw Error('offline_scope_or_manifest_invalid')
    await store.exclusive(scope, async session => {
      if (await session.checkpoint()) throw Error('offline_already_initialized')
      const runId = await session.start('initialize', meta.lower, meta.upper)
      try {
        const ids = new Set()
        let lastPage
        for (let index = 0; index < meta.pages; index++) {
          const page = await read()
          checkPage(meta, page, index, page.documents)
          if (timestampPayloadDigest(page.documents) !== page.payload_hash) throw Error('offline_capture_corrupt')
          for (const doc of page.documents) {
            validateTimestampDocument(doc, scope)
            if (!doc.createdAt || sourceTime(doc.createdAt) > sourceTime(meta.upper) || ids.has(doc.id))
              throw Error('offline_invalid_document')
            ids.add(doc.id)
          }
          await session.stage(runId, page.documents, page.query)
          lastPage = page
        }
        checkComplete(meta, lastPage, ids.size)
        const footer = await read(false)
        if (footer.sha256 !== hash.digest('hex') || !(await next.next()).done) throw Error('offline_capture_checksum_invalid')
        const result = await session.commit(runId, meta.upper, [], false, {
          protocol: 'ordinary_modified_pages', selectionTime: 'created', clockBasis: 'local_capture_time',
          consistency: 'eventual', sourceScopeProof: false, fullCompensationRequired: true,
          deletionDetection: 'pending_explicit_existence_api', offlineSourceRunId: meta.runId,
        })
        log({ status: result.state, rows: ids.size, pendingProjection: result.pendingProjection })
        if (result.state !== 'applied') process.exitCode = 1
      } catch (error) {
        await session.fail(runId, 'timestamp_offline_replay_failed')
        throw error
      }
    })
  } finally {
    lines.close()
    input.destroy()
  }
}

async function main() {
  const [action, file, ...rest] = process.argv.slice(2)
  if (!file || !['export', 'replay'].includes(action) || rest.length) {
    console.log('Usage: node scripts/workbench-fulfillment-offline.mjs export|replay <capture.jsonl>')
    if (action) process.exitCode = 1
    return
  }
  const config = readSyncConfig()
  if (action === 'replay' && (config.WORKBENCH_SYNC_ENABLED !== 'false' || config.WORKBENCH_AUTOMATIC_CALLS_ENABLED !== 'false'))
    throw Error('offline_automation_must_be_disabled')
  const production = config.NODE_ENV === 'production' && config.WORKBENCH_TIMESTAMP_ENVIRONMENT === 'production'
  if (!production && (!['127.0.0.1', 'localhost'].includes(config.DB_HOST) || config.DB_DATABASE !== 'autoflow_local_demo' || config.DB_PORT !== '55432'))
    throw Error('offline_database_scope_invalid')
  const runtime = syncRuntimeRequire(config)
  const { TimestampPostgresStore, timestampPayloadDigest } = runtime('workbench-replica/timestamp-postgres')
  const { DataSource } = createRequire(new URL('../backend/package.json', import.meta.url))('typeorm')
  const db = await new DataSource(syncDatabaseOptions(config)).initialize()
  try {
    const { tenantId, companyId, orgNumber } = syncScope(config)
    const batches = await db.query("SELECT id,metadata FROM hz_fop_collected_batches WHERE tenant_id=$1 AND company_id=$2 AND state='active'", [tenantId, companyId])
    if (batches.length !== 1) throw Error('offline_active_batch_ambiguous')
    const deployment = batches[0].metadata?.deploymentScope
    if (production && (deployment?.environment !== 'production' || deployment.orgNumber !== orgNumber || deployment.baseUrl !== confirmedFopOrigin(config)))
      throw Error('offline_production_scope_mismatch')
    const scope = { batchId: batches[0].id, tenantId, companyId, entityCode }
    if (action === 'export') await exportCapture(db, scope, resolve(file), timestampPayloadDigest)
    else await replayCapture(new TimestampPostgresStore(db, progress => log({ status: 'publication_progress', ...progress })), scope, resolve(file), runtime)
  } finally {
    await db.destroy()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => {
  console.error(/^(offline_|timestamp_)[a-z_]+$/.test(error.message) ? error.message : 'offline_command_failed')
  process.exitCode = 1
})
