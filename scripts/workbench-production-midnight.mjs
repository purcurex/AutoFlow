import { setTimeout as sleep } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { confirmedFopOrigin } from './fop-confirmed-origin.mjs'
import { budgetedFetch } from './fop-budgeted-fetch.mjs'
import { runQuery } from './fop-workbench-openapi.mjs'
import { getToken } from './fop-openapi-smoke.mjs'
import { captureCatalog, incrementalCatalogueBillTypes } from './workbench-authorized-catalog-capture.mjs'
import { exportCapture } from './workbench-fulfillment-offline.mjs'
import { importCatalogues } from './workbench-authorized-catalog-import.mjs'
import { scheduledProfile } from './workbench-scheduled-sync.mjs'
import { readSyncConfig, syncDatabaseOptions, syncRuntimeRequire, syncScope } from './workbench-sync-runtime.mjs'
import { prepareTimestampPagedExecution, timestampExecutionConfig, timestampPreflight } from './workbench-timestamp-sync.mjs'

const cutoff = '2026-11-27 00:00:00'
const scheduledAt = Date.parse('2026-11-27T00:00:00+08:00')
const byId = ['rma', 'stock', 'purchase-requisition']
const initialCatalogues = ['inbound', 'outbound-list', 'receipt', 'customer-registrations', 'receipt-notice', 'payment']
const boundedCatalogues = new Set(['receipt', 'inbound', 'outbound-list', 'receipt-notice', 'payment'])
const defaultPageSize = 100
const orderPageSize = 200
const initialEntities = {
  hzkj_orders: 'hzkj_orders',
  allocation: 'hzkj_alloc_bill',
  dispatch: 'hzkj_deliver_bill',
  purchase: 'hzkj_purorderbill',
  hzkj_deliver_order: 'hzkj_deliver_order',
}
const args = process.argv.slice(2)
const log = value => console.log(JSON.stringify(value))

async function main() {
  if (args.length === 0) {
    log({ cutoff, timezone: 'Asia/Shanghai', byId, initialEntities, initialCatalogues, pageSizes: { default: defaultPageSize, fulfillment: orderPageSize, stock: 1, purchase: 20 }, blocked: ['receipt-adjustment'] })
    return
  }
  const supported = [...Object.keys(initialEntities), ...byId, ...initialCatalogues, 'receipt-adjustment']
  const only = args[1] === '--only' && args.length === 3 ? args[2].split(',') : null
  if (args[0] !== '--execute' || (args.length !== 1 && !only) ||
      only?.some(operation => !supported.includes(operation))) throw Error('midnight_invalid_arguments')
  const selected = operation => !only || only.includes(operation)
  const config = timestampExecutionConfig(readSyncConfig(), { execute: true, authorizeOneShot: true })
  if (config.NODE_ENV !== 'production' || config.WORKBENCH_TIMESTAMP_ENVIRONMENT !== 'production')
    throw Error('midnight_production_required')
  const scope = syncScope(config)
  const origin = confirmedFopOrigin(config)
  if (new URL(origin).hostname.includes('.test.') || /(^|[.-])test([.-]|$)/i.test(scope.tenantId))
    throw Error('midnight_sandbox_forbidden')
  if (!config.FOP_REPLICA_ORG_NAME?.trim()) throw Error('midnight_org_name_required')

  const profile = scheduledProfile(initialEntities.hzkj_orders, config)
  const preflight = timestampPreflight(config, { 'batch-id': 'active-batch-selection', mode: 'initialize' }, profile)
  if (!preflight.executable) {
    log(preflight)
    throw Error('midnight_preflight_failed')
  }
  const runtime = syncRuntimeRequire(config)
  const { KingdeeFopDataProvider } = runtime('fop-data/fop-kingdee.provider')
  const { TimestampPostgresStore, flushTimestampProjections, timestampPayloadDigest } = runtime('workbench-replica/timestamp-postgres')
  const { TimestampPagedSource } = runtime('workbench-replica/timestamp-paged-source')
  const { TimestampPagedSync } = runtime('workbench-replica/timestamp-paged-sync')
  const { rebuildCollectedChain } = runtime('workbench-replica/collected-chain-storage')
  const { DataSource } = createRequire(new URL('../backend/package.json', import.meta.url))('typeorm')
  if (Date.now() < scheduledAt) {
    log({ status: 'waiting', cutoff, timezone: 'Asia/Shanghai' })
    while (Date.now() < scheduledAt) await sleep(Math.min(60000, scheduledAt - Date.now()))
  }

  const db = await new DataSource(syncDatabaseOptions(config)).initialize()
  const lock = db.createQueryRunner()
  const lockKey = 'timestamp-scheduled:' + scope.tenantId + ':' + scope.companyId
  let acquired = false
  try {
    await lock.connect()
    ;[{ acquired }] = await lock.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired', [lockKey])
    if (!acquired) throw Error('midnight_sync_already_running')
    const batches = await lock.query("SELECT id,metadata FROM hz_fop_collected_batches WHERE tenant_id=$1 AND company_id=$2 AND state='active'", [scope.tenantId, scope.companyId])
    const batch = batches[0]
    const deployment = batch?.metadata?.deploymentScope
    if (batches.length !== 1 || deployment?.environment !== 'production' || deployment.orgNumber !== scope.orgNumber || deployment.baseUrl !== origin)
      throw Error('timestamp_production_batch_scope_mismatch')

    const transport = budgetedFetch(config)
    let lastRequest = 0
    let blocked = false
    const pacedFetch = async (...parameters) => {
      if (blocked) throw Error('timestamp_source_cooldown')
      await sleep(Math.max(0, 500 - (Date.now() - lastRequest)))
      lastRequest = Date.now()
      const response = await transport(...parameters)
      blocked = response.status === 429 || response.headers.has('x-fop-admission') ||
        (response.status === 503 && response.headers.has('retry-after'))
      return response
    }
    const provider = new KingdeeFopDataProvider({ get: key => config[key] }, pacedFetch)
    const prepared = await prepareTimestampPagedExecution(config, profile, {
      getConnection: () => provider.getConnectionContext(),
      acquireToken: settings => getToken(settings, pacedFetch),
      query: (settings, parameters) => {
        const orderCreationBounds = parameters.operation === 'order-list' && parameters.createtime
          ? { startTime: '1970-01-01 00:00:00', endTime: parameters.createtime }
          : {}
        return runQuery(settings, { ...parameters, ...orderCreationBounds }, pacedFetch)
      },
    })
    const pending = []
    const run = async (operation, execute) => {
      try {
        if (blocked) throw Error('timestamp_source_cooldown')
        await execute()
      } catch (error) {
        const reason = /^[a-z][a-z_-]{1,100}$/.test(error.message) ? error.message : 'sync_failed'
        pending.push(operation)
        log({ operation, status: 'failed', reason })
      }
    }

    for (const [operation, entityCode] of Object.entries(initialEntities).filter(([operation])=>selected(operation))) {
      await run(entityCode, async () => {
        const checkpoint = await db.query('SELECT watermark FROM hz_fop_timestamp_state WHERE batch_id=$1 AND entity_code=$2', [batch.id, entityCode])
        if (checkpoint[0]?.watermark) {
          log({ operation: entityCode, status: 'already_initialized' })
          return
        }
        const source = new TimestampPagedSource(scheduledProfile(entityCode, config), () => blocked, prepared.query, prepared.identityBasis)
        const entityScope = { ...scope, batchId: batch.id, entityCode }
        const archiveCapture = entityCode === 'hzkj_orders' ? async runId => {
          const archiveDir = resolve(config.WORKBENCH_CAPTURE_DIRECTORY || '.runtime/workbench-midnight', batch.id)
          await mkdir(archiveDir, { recursive: true, mode: 0o700 })
          await exportCapture(db, entityScope, resolve(archiveDir, `fulfillment-${runId}.jsonl`), timestampPayloadDigest, runId)
        } : undefined
        const result = await new TimestampPagedSync(new TimestampPostgresStore(db, progress => log({ operation: entityCode, status: 'publication_progress', ...progress }), true), source, undefined,
          entityCode === 'hzkj_orders' ? {
            overlapSeconds: 600, safetyLagSeconds: 120, pageSize: orderPageSize,
            maxPages: 1000, fullCompensationSeconds: 86400,
          } : undefined, true)
          .run(entityScope, 'initialize', true, undefined, archiveCapture)
        log({ operation: entityCode, status: result.state, pendingProjection: result.pendingProjection })

      })
    }

    if(Object.keys(initialEntities).some(selected))await run('timestamp_publication',async()=>{
      const result=await flushTimestampProjections(db,{...scope,batchId,entityCode:initialEntities.hzkj_orders},progress=>log({operation:'timestamp_publication',...progress}))
      log({operation:'timestamp_publication',status:result.available?'published':'failed',applied:result.applied,remaining:result.remaining})
      if(!result.available||result.remaining)pending.push('timestamp_publication')
    })

    const directory = resolve(config.WORKBENCH_CAPTURE_DIRECTORY || '.runtime/workbench-midnight', batch.id, randomUUID())
    const captureScope = { ...scope, userId: config.FOP_KINGDEE_USER_ID, orgName: config.FOP_REPLICA_ORG_NAME }
    for (const operation of [...byId, ...initialCatalogues].filter(selected)) {
      await run(operation, async () => {
        const window = byId.includes(operation) ? {
          toExclusive: cutoff,
          modifiedThrough: new Date(Date.now() + 28800000).toISOString().slice(0, 19).replace('T', ' '),
        } : undefined
        const listBounds = boundedCatalogues.has(operation) ? { startTime: '1970-01-01 00:00:00', endTime: cutoff } : undefined
        const scheduledWindow=incrementalCatalogueBillTypes[operation]?{selection:'created',toExclusive:cutoff}:undefined
        const onBatch=scheduledWindow?async page=>{
          const [result]=await importCatalogues({config,db,directory,only:[operation],page})
          if(!result?.imported)throw Error(result?.error||'catalog_batch_import_failed')
          log({operation,status:'batch_published',rows:result.rows})
        }:undefined
        const manifest = await captureCatalog(prepared.query, operation, resolve(directory, operation), captureScope, window, { defaultPageSize, listBounds, scheduledWindow, onBatch })
        if (manifest.sourceError) log({ operation, status: 'source_error', ...manifest.sourceError })
        if (!manifest.complete) throw Error(manifest.error || 'catalog_incomplete')
        const [result] = await importCatalogues({ config, db, directory, only: [operation], initialize: true })
        if (!result?.imported) throw Error(result?.error || 'catalog_import_failed')
        log({ operation, status: result.state || 'imported', rows: result.rows, unresolved: result.unresolved, pendingProjection: result.pendingProjection })
        if (result.consumptionIssue || result.pendingProjection || result.state === 'projection_pending') pending.push(operation)
      })
    }
    if (supported.some(operation => operation !== 'receipt-adjustment' && selected(operation)))
      await run('relation_rebuild', () => db.transaction('REPEATABLE READ', async query => {
        await query.query("UPDATE hz_fop_collected_batches SET metadata=metadata-'catalogPartialPublication' WHERE id=$1",[batch.id])
        await rebuildCollectedChain(query,batch.id)
      }))
    if (selected('receipt-adjustment')) {
      pending.push('receipt-adjustment')
      log({ operation: 'receipt-adjustment', status: 'blocked', reason: 'retired_interface_without_catalogue_import' })
    }
    log({ status: pending.length ? 'partial' : 'complete', pending })
    if (pending.length) process.exitCode = 1
  } finally {
    try {
      if (acquired) await lock.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [lockKey])
    } finally {
      await lock.release()
      await db.destroy()
    }
  }
}

main().catch(error => {
  log({ status: 'failed', reason: /^(midnight_|timestamp_)[a-z_]+$/.test(error.message) ? error.message : 'midnight_sync_failed' })
  process.exitCode = 1
})
