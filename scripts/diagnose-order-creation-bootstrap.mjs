#!/usr/bin/env node
import { Client } from 'pg'
import { getToken } from './fop-openapi-smoke.mjs'
import { runQuery } from './fop-workbench-openapi.mjs'
import { scheduledProfile } from './workbench-scheduled-sync.mjs'
import { timestampExecutionConfig, timestampPreflight } from './workbench-timestamp-sync.mjs'
import { readSyncConfig, syncDatabaseOptions, syncRuntimeRequire } from './workbench-sync-runtime.mjs'

const batchId = process.argv[2]
const fields = (id, time) => ({
  id: typeof id === 'string' && /^[1-9]\d{0,30}$/.test(id) ? id : null,
  createtime: typeof time === 'string' && /^[0-9TZ: .+-]{19,40}$/.test(time) ? time : null,
})

async function latestFailure(config, profile) {
  const db = syncDatabaseOptions(config)
  const client = new Client({
    host: db.host, port: db.port, user: db.username, password: db.password,
    database: db.database, ssl: db.ssl, connectionTimeoutMillis: 15000,
  })
  await client.connect()
  try {
    const { rows } = await client.query(`
      SELECT r.id, r.upper_bound, r.page_count,
             p.query->>'mode' AS saved_mode,
             p.documents->(-1)->>'id' AS last_id,
             p.documents->(-1)->>'createdAt' AS last_created
      FROM public.hz_fop_timestamp_runs r
      JOIN public.hz_fop_collected_batches b ON b.id = r.batch_id
      LEFT JOIN public.hz_fop_timestamp_pages p
        ON p.run_id = r.id AND p.page_index = r.page_count - 1
      WHERE r.batch_id = $1 AND b.tenant_id = $2 AND b.company_id = $3
        AND b.state = 'active' AND r.entity_code = 'hzkj_orders'
        AND r.mode = 'initialize' AND r.error_code = 'timestamp_cursor_not_monotonic'
      ORDER BY r.started_at DESC
      LIMIT 1
    `, [batchId, profile.tenantId, profile.companyId])
    const failure = rows[0]
    if (!failure || (failure.page_count > 0 && failure.saved_mode !== 'created')) {
      throw Error('timestamp_creation_failure_not_found')
    }
    return failure
  } finally {
    await client.end()
  }
}

async function main() {
  if (process.argv.length !== 3 || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(batchId)) {
    throw Error('timestamp_invalid_batch_id')
  }
  const options = { execute: true, authorizeOneShot: true, mode: 'initialize',
    initializeByCreation: true, 'batch-id': batchId }
  const config = timestampExecutionConfig(readSyncConfig(), options)
  const profile = scheduledProfile('hzkj_orders', config)
  const preflight = timestampPreflight(config, options, profile)
  if (!preflight.executable) {
    console.log(JSON.stringify({ blockers: preflight.blockedReasons }))
    process.exitCode = 1
    return
  }
  const { sourceTime } = syncRuntimeRequire(config)('workbench-replica/timestamp-sync')
  const failure = await latestFailure(config, profile)
  const page = failure.page_count + 1
  const cutoff = new Date(Number(sourceTime(failure.upper_bound) / 1000000n) + 8 * 3600000)
    .toISOString().slice(0, 19).replace('T', ' ')

  let lastRequestAt = 0
  const throttledFetch = async (...args) => {
    const delay = Math.max(0, 500 - (Date.now() - lastRequestAt))
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    lastRequestAt = Date.now()
    return fetch(...args)
  }
  config.FOP_OPENAPI_ACCESS_TOKEN = await getToken(config, throttledFetch)
  function comparable(row) {
    if (!row?.createtime) return null
    let time = row.createtime.replace(' ', 'T')
    if (!/(Z|[+-]\d\d:\d\d)$/.test(time)) time += '+08:00'
    return sourceTime(time)
  }
  const saved = fields(failure.last_id, failure.last_created)
  const report = { runId: failure.id, rejectedPage: page, creationCutoffCST: cutoff,
    savedPreviousPageLast: page > 1 ? saved : null, pages: [] }
  let previous = null
  for (const pageNo of page > 1 ? [page - 1, page] : [page]) {
    const result = await runQuery(config, {
      operation: 'order-list', orgNumber: profile.orgNumber, creationCutoff: cutoff,
      pageNo, pageSize: 100, saveResponse: true,
    }, throttledFetch)
    let envelope
    try { envelope = JSON.parse(result.raw) } catch {}
    const errorCode = String(envelope?.errorCode ?? '')
    const part = { pageNo, ...result.report, fopErrorCode: /^\d{1,10}$/.test(errorCode) ? errorCode : null }
    report.pages.push(part)
    if (!result.report.success) break
    const rows = result.rows.map(row => fields(row.id, row.createtime))
    const first = rows[0] ?? null
    const firstTime = comparable(first)
    part.totalCount = envelope.data.totalCount
    part.first = first
    part.last = rows.at(-1) ?? null
    part.firstMissingCreationTimeRow = rows.findIndex(row => row.createtime === null) + 1 || null
    part.firstReversalWithinPage = null
    for (let index = 1; index < rows.length; index++) {
      const earlier = comparable(rows[index - 1]), later = comparable(rows[index])
      if (earlier !== null && later !== null && later < earlier) {
        part.firstReversalWithinPage = {
          rowNumber: index + 1, previous: rows[index - 1], current: rows[index],
        }
        break
      }
    }
    if (pageNo === page && page > 1) {
      const boundary = prior => {
        const priorTime = comparable(prior)
        return priorTime === null || firstTime === null ? null : firstTime < priorTime
      }
      part.reversalAgainstSavedPage = boundary(saved)
      part.reversalAgainstCurrentPreviousPage = boundary(previous)
    }
    previous = part.last
  }
  console.log(JSON.stringify(report, null, 2))
}

main().catch(error => {
  const message = String(error?.message ?? '')
  console.error(/^(?:timestamp_[a-z_]+|Token acquisition failed: HTTP \d{3}, code (?:\d+|unknown))$/.test(message)
    ? message : 'timestamp_creation_diagnostic_failed')
  process.exitCode = 1
})
