#!/usr/bin/env node
import { runScheduledDirectory } from './workbench-directory-sync.mjs'
import { budgetedFetch } from './fop-budgeted-fetch.mjs'
import { runAutomaticCatalogues, runAutomaticRelations } from './workbench-automatic-catalog.mjs'
import { catalogOperations } from './workbench-authorized-catalog-capture.mjs'
// Persistent collected-mode scheduler. No source business writes or credential output.
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { prepareTimestampPagedExecution, timestampPreflight } from './workbench-timestamp-sync.mjs'
import { confirmedFopOrigin } from './fop-confirmed-origin.mjs'
import { getToken } from './fop-openapi-smoke.mjs'
import { runQuery, retryAfterMs } from './fop-workbench-openapi.mjs'
import { readSyncConfig, syncScope, syncDatabaseOptions, syncRuntimeRequire } from './workbench-sync-runtime.mjs'
const root = dirname(dirname(fileURLToPath(import.meta.url))), require = createRequire(import.meta.url)
export const ENTITIES = ['hzkj_orders', 'hzkj_alloc_bill', 'hzkj_deliver_bill', 'hzkj_deliver_order', 'hzkj_purorderbill']
const automaticCatalogOperations = catalogOperations.filter(operation => operation !== 'purchase')
export const SCHEDULE_LOCK = 'timestamp-scheduled:hyperzone.test:100000'
const MINUTE = 60000
const TOKEN_LIFETIME_MS = 105 * MINUTE
const TOKEN_CREDENTIALS = ['IDENTITY', 'CLIENT_ID', 'CLIENT_SECRET', 'USERNAME', 'ACCOUNT_ID']
export function scheduledTokenCache(db, issue = getToken, now = Date.now) {
  return async (config, fetcher, rejectedToken) => {
    if (!rejectedToken && config.FOP_OPENAPI_ACCESS_TOKEN?.trim()) return config.FOP_OPENAPI_ACCESS_TOKEN.trim()
    const credentials = TOKEN_CREDENTIALS.map(key => config['FOP_OPENAPI_' + key]?.trim())
    if (credentials.some(value => !value)) throw Error('timestamp_credentials_not_configured')
    const scope = createHash('sha256').update(JSON.stringify([confirmedFopOrigin(config),
      ...credentials.filter((_, index) => TOKEN_CREDENTIALS[index] !== 'CLIENT_SECRET')])).digest('hex')
    const key = Buffer.from(hkdfSync('sha256', credentials[2], scope, 'fop-openapi-token-cache/v1', 32))
    return db.transaction(async manager => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['fop-openapi-token:' + scope])
      const [cached] = await manager.query(
        'SELECT encrypted_token FROM hz_fop_openapi_tokens WHERE scope=$1 AND expires_at>$2',
        [scope, new Date(now())],
      )
      if (cached) {
        let token
        try {
          const [iv, tag, data] = cached.encrypted_token.split('.').map(part => Buffer.from(part, 'base64url'))
          const decipher = createDecipheriv('aes-256-gcm', key, iv)
          decipher.setAuthTag(tag)
          token = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
        } catch {
          // A rotated key or corrupt entry requires fresh authentication.
        }
        if (token && token !== rejectedToken) return token
      }
      const issuedAt = now()
      let lifetime = TOKEN_LIFETIME_MS
      const token = await issue({ ...config, FOP_OPENAPI_ACCESS_TOKEN: undefined }, fetcher, expiresIn => {
        const duration = Number(expiresIn)
        if (Number.isSafeInteger(duration) && duration > 0) lifetime = Math.min(lifetime, duration)
      })
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
      const encrypted = [iv, cipher.getAuthTag(), data].map(part => part.toString('base64url')).join('.')
      await manager.query(`INSERT INTO hz_fop_openapi_tokens(scope, encrypted_token, expires_at)
        VALUES ($1,$2,$3) ON CONFLICT (scope) DO UPDATE
        SET encrypted_token=excluded.encrypted_token, expires_at=excluded.expires_at`,
        [scope, encrypted, new Date(issuedAt + lifetime)])
      return token
    })
  }
}
export const readScheduledConfig = readSyncConfig
export function scheduledEnabled(c) {
  return c.FOP_QUERIES_PAUSED === 'false' && c.WORKBENCH_READ_MODE === 'local' && c.WORKBENCH_MOCK_ENABLED !== 'true'
    && ['WORKBENCH_COLLECTED_ENABLED', 'WORKBENCH_AUTOMATIC_CALLS_ENABLED', 'WORKBENCH_SYNC_ENABLED', 'WORKBENCH_TIMESTAMP_SYNC_ENABLED'].every(k => c[k] === 'true')
}
export function scheduledMode(watermark) {
  return watermark ? 'incremental' : 'initialize'
}
export function scheduledDue(state, now) {
  if (!state?.nextAttemptAt) return true
  const time = Date.parse(state.nextAttemptAt)
  if (!Number.isFinite(time)) throw Error('timestamp_schedule_invalid')
  return now.getTime() >= time
}
export function scheduledNext(now, failureCount, nextReplicaSync) {
  return new Date(Math.max(nextReplicaSync(now).getTime(), now.getTime() + (failureCount ? Math.min(120, 30 * 2 ** Math.min(failureCount - 1, 3)) * MINUTE : 0))).toISOString()
}
const safeCode = error => /^(timestamp_|fop_queries_paused)[a-z_]*$/.test(error?.message ?? '') ? error.message : 'timestamp_scheduled_failed'
export function scheduledProfile(entityCode, config = {}) {
  return { version: 2, protocol: 'ordinary_modified_pages', ...syncScope(config), entityCode,
    includeCreated: true, packageVersion: '2026-11-16', readOnly: true, acknowledgeEventualConsistency: true }
}
export function scheduledPreflight(config) {
  let profile
  try {profile=scheduledProfile(ENTITIES[0],config)} catch {return {executable:false,blockedReasons:['timestamp_schedule_scope_invalid'],upstreamCalled:false}}
  const report = timestampPreflight(config, { 'batch-id': 'active-batch-selection', mode: 'scheduled' }, profile)
  if (!scheduledEnabled(config)) report.blockedReasons.push('timestamp_automatic_disabled')
  if (!['BILL','ENTRY'].includes(config.WORKBENCH_RELATION_LEVEL??'ENTRY')) report.blockedReasons.push('relation_level_invalid')
  if (!config.FOP_REPLICA_TENANT_ID || !config.FOP_REPLICA_COMPANY_ID) report.blockedReasons.push('timestamp_schedule_scope_invalid')
  report.executable = report.blockedReasons.length === 0
  return { ...report, automaticCallsEnabled: scheduledEnabled(config), schedule: 'UTC+8; 08:00-20:00 every 60 minutes, otherwise every 4 hours; 15 daily slots; manual starts immediately when idle; concurrent triggers join the running cycle', entities: ENTITIES }
}
const QUERY_ENTITIES = { 'fulfillment-ids': 'hzkj_orders', 'order-list': 'hzkj_orders', allocation: 'hzkj_alloc_bill', dispatch: 'hzkj_deliver_bill', 'delivery-notice': 'hzkj_deliver_order', 'bill-relations': 'bill_relations', 'stock-relations': 'bill_relations' }
const DIRECTORY_ENTITIES = { shipment:'hzkj_deliver_bill', allocation:'hzkj_alloc_bill', purchase:'hzkj_purorderbill',
 afterSale:'hzkj_after_sale_orders', stock:'hzkj_stock_order_new', purchaseApply:'hzkj_purapplybill' }
const queryEntity = parameters => (parameters.operation==='bill-ids'
  ? DIRECTORY_ENTITIES[parameters.billType] : QUERY_ENTITIES[parameters.operation]) ?? 'unknown'
const SAFE_QUERY_CATEGORIES = new Set(['rate-limit', 'forbidden', 'timeout', 'network-error', 'http-error', 'api-not-subscribed', 'authentication-error', 'configuration-error', 'invalid-request', 'invalid-origin', 'invalid-response', 'invalid-id', 'invalid-json', 'business-error', 'redirect-error', 'response-too-large', 'fop_queries_paused'])
/** Retry one transient read only. No raw payload, URL, exception text or credential reaches diagnostics. */
export async function scheduledPageQuery({ parameters, query, enabled, refreshCredentials, record = () => {}, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (!enabled()) throw Error('fop_queries_paused')
    let result
    try { result = await query() }
    catch (error) {
      record({ entityCode: queryEntity(parameters), pageNo: Number.isSafeInteger(parameters.pageNo) ? parameters.pageNo : null,
        attempt, httpStatus: null, errorCategory: SAFE_QUERY_CATEGORIES.has(error?.category) ? error.category : 'query-error', retryScheduled: false })
      throw error
    }
    const report = result?.report, httpStatus = Number.isInteger(report?.httpStatus) && report.httpStatus >= 100 && report.httpStatus <= 599 ? report.httpStatus : null
    const errorCategory = report?.success === true ? null : SAFE_QUERY_CATEGORIES.has(report?.errorCategory) ? report.errorCategory : 'query-error'
    const transient = report?.success !== true && ((httpStatus === null && ['timeout', 'network-error'].includes(errorCategory))
      || (errorCategory === 'http-error' && httpStatus >= 500 && httpStatus <= 599 && httpStatus !== 519))
    const cooldown=Number.isFinite(report?.retryAfterMs)?Math.max(0,report.retryAfterMs):0
    const unauthorized=report?.success!==true&&(httpStatus===401||errorCategory==='authentication-error')
    const refresh=unauthorized&&attempt===1&&!!refreshCredentials
    const expensiveRelationRead=['bill-relations','stock-relations'].includes(parameters.operation)
    const retryScheduled = (transient&&!expensiveRelationRead||refresh) && attempt === 1 && cooldown<=60000
    if (report?.success !== true || attempt > 1) record({ entityCode: queryEntity(parameters),
      pageNo: Number.isSafeInteger(parameters.pageNo) ? parameters.pageNo : null, attempt, httpStatus, errorCategory, retryScheduled })
    if(httpStatus===429||httpStatus===403||unauthorized&&!refresh||httpStatus===503&&cooldown>60000){
      const error=Error(httpStatus===429?'timestamp_source_rate_limited':httpStatus===403?'timestamp_source_forbidden':unauthorized?'timestamp_source_unauthorized':'timestamp_source_unavailable')
      error.retryAfterMs=cooldown;throw error
    }
    if(refresh){
      if(!enabled())throw Error('fop_queries_paused')
      if(!await refreshCredentials())throw Error('timestamp_source_unauthorized')
      continue
    }
    if (!retryScheduled) return result
    await sleep(Math.max(2000,cooldown))
    // Config/stop state is checked again after backoff and again in the shared throttled fetch.
  }
}
/** The durable claim is written before prepare() can authenticate. Global session lock spans all entities. */
// Keep the worker lock, but never roll back a successful business publication
// or repeat upstream capture because the optional relation pass failed.
async function publishRelationFollowup({batchId,prepared,runRelations,publishRead,enabled,getSourceBlock,now,nextSlot}){
  const start=now().getTime()
  const deadlineMs=Math.min(start+5*MINUTE,nextSlot-2*MINUTE)
  if(start>=deadlineMs)return {status:'deferred',blockedReason:'relation_time_budget'}
  if(!enabled()||getSourceBlock())return {status:'deferred',blockedReason:getSourceBlock()?.code??'fop_queries_paused'}
  let relations
  try{
    relations=await runRelations({batchId,prepared,deadlineMs,now})
  }catch(error){
    const block=getSourceBlock()
    relations={...error?.relationReport,status:'deferred',blockedReason:block?.code??safeCode(error)}
    const current=now().getTime()
    const until=Math.max(block?.until??0,current+(Number.isFinite(error?.retryAfterMs)?error.retryAfterMs:0))
    if(until>current)relations.sourceRetryAt=new Date(until).toISOString()
  }
  if(relations.published>0){
    // A failed second commit leaves dirty keys for the next regular publication.
    try{relations.readPublication=await publishRead(batchId)}
    catch{relations.status='deferred';relations.blockedReason='relation_publication_pending'}
  }
  return relations
}

export async function runScheduledCycle({ config, db, prepare, runEntity, nextReplicaSync, dueReplicaSync, now = () => new Date(), enabled = () => scheduledEnabled(config), getRequestStats = () => ({ requests: 0, minStartIntervalMs: null }), getEntityDiagnostics = () => [], getSourceBlock = () => null, maintain, runSupplemental, runRelations, publish, publishRead }) {
  if (!enabled()) return { status: 'paused', upstreamCalled: false }
  const q = db.createQueryRunner(); let locked = false, claimLock
  const scope=syncScope(config),lockKey=`timestamp-scheduled:${scope.tenantId}:${scope.companyId}`
  await q.connect()
  try {
    const [lock] = await q.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired', [lockKey])
    if (!lock?.acquired) return { status: 'locked', upstreamCalled: false }
    locked = true
    const batches = await q.query("SELECT id,metadata FROM hz_fop_collected_batches WHERE tenant_id=$1 AND company_id=$2 AND state='active'", [scope.tenantId, scope.companyId])
    if (batches.length !== 1) throw Error('timestamp_schedule_batch_ambiguous')
    const batch = batches[0], previous = batch.metadata?.timestampSchedule ?? {}, started = now()
    // Serialize the short claim with incoming clicks, not with the entire network cycle.
    claimLock=`manual-sync:${batch.id}`
    await q.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[claimLock])
    if(config.NODE_ENV==='production'||config.WORKBENCH_TIMESTAMP_ENVIRONMENT==='production'){
      const persisted=batch.metadata?.deploymentScope
      if(persisted?.environment!=='production'||persisted.orgNumber!==scope.orgNumber||persisted.baseUrl!==confirmedFopOrigin(config))throw Error('timestamp_production_batch_scope_mismatch')
    }
    const syncPolicy=syncRuntimeRequire(config)('workbench-replica/manual-sync-policy')
    await syncPolicy.expireSyncStarts(q,batch.id,started)
    if(previous.lastStatus==='running'){
      Object.assign(previous,{lastStatus:'failed',lastFinishedAt:started.toISOString(),errorCode:'timestamp_worker_interrupted'})
      await q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{timestampSchedule}',$2::jsonb) WHERE id=$1",[batch.id,JSON.stringify(previous)])
    }
    // Acquiring the execution lock proves that any old running receipt was interrupted.
    await q.query("UPDATE hz_fop_manual_sync_requests SET state='failed',finished_at=now(),result=result||'{\"errorCode\":\"timestamp_worker_interrupted\"}'::jsonb WHERE batch_id=$1 AND state='running'",[batch.id])
    const [candidate] = await q.query("SELECT id,state,not_before FROM hz_fop_manual_sync_requests WHERE batch_id=$1 AND state='pending' ORDER BY created_at LIMIT 1", [batch.id])
    const retrying=['failed','running'].includes(previous.lastStatus)
    let nextAutomatic=!retrying&&previous.lastFinishedAt?nextReplicaSync(new Date(Math.max(Date.parse(previous.lastFinishedAt),Date.parse(previous.automaticSkippedAt)||0))).toISOString():previous.nextAttemptAt
    if(Date.parse(previous.sourceRetryAt)>Date.parse(nextAutomatic))nextAutomatic=previous.sourceRetryAt
    if(syncPolicy.automaticSlotExpired({...previous,nextAttemptAt:nextAutomatic},started)){
      nextAutomatic=nextReplicaSync(started).toISOString()
      Object.assign(previous,{nextAttemptAt:nextAutomatic,automaticSkippedAt:started.toISOString()})
      await q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{timestampSchedule}',$2::jsonb) WHERE id=$1",[batch.id,JSON.stringify(previous)])
    }
    const automaticDue=scheduledDue({...previous,nextAttemptAt:nextAutomatic},started)
    // A pending row is a durable start intent, never a successor to an active cycle.
    // Manual clicks bypass our automatic backoff; upstream admission/Retry-After remains enforced.
    const manualJob=candidate
    if(!manualJob&&!automaticDue)return {status:'not_due',nextAttemptAt:nextAutomatic,upstreamCalled:false}
    if (!enabled()) return { status: 'paused', upstreamCalled: false }
    const activeJobId=manualJob?.id??randomUUID()
    if (manualJob) await q.query("UPDATE hz_fop_manual_sync_requests SET state='running',started_at=$2 WHERE id=$1", [manualJob.id,started])
    const write = async state => {
      const result = await q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(coalesce(metadata,'{}'::jsonb),'{timestampSchedule}',$2::jsonb) WHERE id=$1 AND state='active' RETURNING id", [batch.id, JSON.stringify(state)])
      const rows = Array.isArray(result[0]) ? result[0] : result
      if (rows.length !== 1) throw Error('timestamp_batch_scope_changed')
      await q.query('UPDATE hz_fop_manual_sync_requests SET result=$2::jsonb WHERE id=$1', [activeJobId, JSON.stringify(state)])
    }
    const entityRetry=manualJob?{}:{...previous.entityRetry}
    const resumeRead=Boolean(publishRead&&previous.readPublicationReady===true)
    const resumePublication=Boolean(!publishRead&&publish&&previous.publicationPending===true)
    if(!resumeRead&&!resumePublication&&!runSupplemental&&ENTITIES.every(entity=>Date.parse(entityRetry[entity]?.nextAttemptAt)>started.getTime())){
      const nextAttemptAt=new Date(Math.min(...ENTITIES.map(entity=>Date.parse(entityRetry[entity].nextAttemptAt)))).toISOString()
      await write({...previous,nextAttemptAt})
      return {status:'not_due',nextAttemptAt,upstreamCalled:false}
    }
    const failureCount = Math.min(4, Math.max(0, Number(previous.failureCount) || 0) + 1)
    const state = { version: 2, activeJobId, trigger:manualJob?'manual':'automatic', lastAttemptAt: started.toISOString(), scheduledFor: (dueReplicaSync(started, new Date(started.getTime() - 86400000)) ?? started).toISOString(),
      nextAttemptAt: scheduledNext(started, failureCount, nextReplicaSync), failureCount, entityRetry, lastSuccessfulCycleAt:previous.lastSuccessfulCycleAt??(previous.lastStatus==='succeeded'&&!previous.publicationResumed?previous.lastFinishedAt:null), lastStatus: 'running', entities: [], network: { requests: 0, minStartIntervalMs: null } }
    if(resumePublication)state.publicationPending=true
    if(resumeRead)state.readPublicationReady=true
    await write(state)
    await q.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[claimLock]);claimLock=undefined
    let prepared, errorCode,globalFailure=false,cooldownUntil=0
    const publishLocally=async()=>{
      state.publication=await publish({batchId:batch.id,...scope,entityCode:ENTITIES[0]})
      state.publicationPending=false
      await write(state)
    }
    try {
      if (!enabled()) throw Error('fop_queries_paused')
      if(resumeRead){
        state.readPublication=await publishRead(batch.id)
        state.readPublicationReady=false
      }else if(resumePublication){
        state.publicationResumed=true
        await publishLocally()
      }else{
        prepared = await prepare()
        if(publish){state.publicationPending=true;await write(state)}
        for (const entityCode of ENTITIES) {
          if (!enabled()) { errorCode = 'fop_queries_paused'; break }
          if(Date.parse(entityRetry[entityCode]?.nextAttemptAt)>now().getTime()){
            state.entities.push({entityCode,status:'backoff',...entityRetry[entityCode]});errorCode??=entityRetry[entityCode].errorCode;continue
          }
          const [checkpoint] = await q.query('SELECT watermark FROM hz_fop_timestamp_state WHERE batch_id=$1 AND entity_code=$2', [batch.id, entityCode])
          const mode = scheduledMode(checkpoint?.watermark)
          try {
            const result = await runEntity({ batchId: batch.id, tenantId: scope.tenantId, companyId: scope.companyId, entityCode }, mode, prepared, started)
            state.entities.push({ entityCode, mode, status: result.state, pages: result.pages ?? 0, rows: result.rows ?? 0, changed: result.changed ?? 0, inserted: result.inserted ?? 0, updated: result.updated ?? 0, unchanged: result.unchanged ?? 0, sameTimeChanged: result.sameTimeChanged ?? 0, replayed: result.replayed === true, pendingProjection: result.pendingProjection ?? 0 })
            if(publishRead&&result.captureIncomplete)errorCode??='timestamp_capture_incomplete'
            if(result.captureIncomplete)Object.assign(state.entities.at(-1),{captureIncomplete:true,deferredPurchaseCount:result.deferredPurchaseCount,skippedOversizedCount:result.skippedOversizedCount??0})
            delete entityRetry[entityCode]
          } catch (error) {
            errorCode = getSourceBlock()?.code??safeCode(error)
            state.entities.push({ entityCode, mode, status: 'failed', errorCode })
            const count=Math.min(4,Math.max(0,Number(entityRetry[entityCode]?.count)||0)+1)
            entityRetry[entityCode]={count,errorCode,nextAttemptAt:scheduledNext(now(),count,nextReplicaSync)}
            globalFailure=['timestamp_source_rate_limited','timestamp_source_unauthorized','timestamp_source_forbidden','timestamp_source_unavailable'].includes(errorCode)
            if(globalFailure)cooldownUntil=Math.max(getSourceBlock()?.until??0,now().getTime()+(Number.isFinite(error?.retryAfterMs)?Math.max(0,error.retryAfterMs):0))
          }
          const diagnostics = getEntityDiagnostics(entityCode)
          if (diagnostics.length) state.entities.at(-1).sourceDiagnostics = diagnostics
          // Preserve per-entity evidence even if the process dies before the next entity.
          state.network = getRequestStats()
          await write(state)
          if(globalFailure)break
        }
        if(publish)await publishLocally()
        if(runSupplemental&&!globalFailure&&enabled()){state.supplemental=await runSupplemental({batchId:batch.id,prepared,manual:!!manualJob});if(state.supplemental.catalogues?.some(r=>['failed','backoff','partial'].includes(r.status)))errorCode??='timestamp_catalogue_incomplete';await write(state)}
        if(publishRead&&!errorCode){
          if(!enabled()||getSourceBlock())throw Error(getSourceBlock()?.code??'fop_queries_paused')
          state.readPublicationReady=true;await write(state)
          state.readPublication=await publishRead(batch.id)
          state.readPublicationReady=false
          if(runRelations){
            await write(state)
            const relations=await publishRelationFollowup({
              batchId:batch.id,prepared,runRelations,publishRead,enabled,getSourceBlock,now,
              nextSlot:nextReplicaSync(started).getTime(),
            })
            if(relations.sourceRetryAt){
              state.sourceRetryAt=relations.sourceRetryAt
              cooldownUntil=Date.parse(relations.sourceRetryAt)
            }
            state.supplemental??={}
            state.supplemental.relations=relations
          }
        }
      }
    } catch (error) {
      if(error.message==='read_publication_projection_pending')state.readPublicationReady=false
      errorCode = getSourceBlock()?.code??safeCode(error);cooldownUntil=getSourceBlock()?.until??0;globalFailure=true
    }
    if(maintain){try{state.maintenance={status:'succeeded',...await maintain(q,batch.id)}}catch{state.maintenance={status:'failed',errorCode:'timestamp_retention_failed'}}}
    const finished = now()
    claimLock=`manual-sync:${batch.id}`
    await q.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[claimLock])
    const nextAttemptAt=new Date(Math.max(cooldownUntil,Date.parse(scheduledNext(finished,globalFailure?failureCount:0,nextReplicaSync)))).toISOString()
    Object.assign(state, { lastFinishedAt: finished.toISOString(), network: getRequestStats(), lastStatus: errorCode ? 'failed' : 'succeeded', failureCount: errorCode ? failureCount : 0,
      nextAttemptAt, ...(!errorCode&&!resumePublication?{lastSuccessfulCycleAt:finished.toISOString()}:{}), ...(errorCode ? { errorCode } : {}) })
    await write(state)
    await q.query("UPDATE hz_fop_manual_sync_requests SET state=$2,finished_at=now() WHERE id=$1", [activeJobId, state.lastStatus])
    return { status: state.lastStatus, ...state, ...(resumePublication?{upstreamCalled:false}:{}) }
  } finally {
    try { if(claimLock)await q.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[claimLock]); if (locked) await q.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [lockKey]) } finally { await q.release() }
  }
}
async function main() {
  let wake, wakeRequested=false
  process.on('message', message=>{if(message?.type==='sync-now'){wakeRequested=true;wake?.()}})
  const args = process.argv.slice(2)
  if (args.length > 1 || args.some(a => !['--watch', '--execute'].includes(a))) throw Error('timestamp_invalid_arguments')
  if (!args.length) {
    const config=readScheduledConfig(),report=scheduledPreflight(config)
    if(config.NODE_ENV==='production')try{
      const load=syncRuntimeRequire(config)
      for(const name of ['workbench-replica/replica-schedule','workbench-replica/manual-sync-policy','workbench-replica/timestamp-postgres','workbench-replica/timestamp-paged-sync','workbench-replica/timestamp-paged-source','workbench-replica/timestamp-maintenance','fop-data/fop-kingdee.provider'])load(name)
    }catch{report.executable=false;report.blockedReasons.push('timestamp_compiled_runtime_required')}
    console.log(JSON.stringify(report)); return
  }
  const runtime=syncRuntimeRequire(readScheduledConfig())
  const { nextReplicaSync, dueReplicaSync } = runtime('workbench-replica/replica-schedule')
  const { TimestampPostgresStore, flushTimestampProjections } = runtime('workbench-replica/timestamp-postgres')
  const { publishReadSnapshot } = runtime('workbench-replica/published-read-store')
  const { notifyTimestampSyncFailure } = runtime('workbench-replica/timestamp-sync-notification')
  const { TimestampPagedSync } = runtime('workbench-replica/timestamp-paged-sync')
  const { TimestampPagedSource } = runtime('workbench-replica/timestamp-paged-source')
  const { pruneTimestampPages } = runtime('workbench-replica/timestamp-maintenance')
  const { KingdeeFopDataProvider } = runtime('fop-data/fop-kingdee.provider')
  const { DataSource } = require('typeorm')
  let stopped = false,lastBlockedReport,lastUnexpectedAlertAt = 0
  const stop = () => { stopped = true; wake?.() }
  process.once('SIGTERM', stop); process.once('SIGINT', stop)
  const parentPid = process.env.WORKBENCH_SCHEDULE_PARENT_PID
  const parentAlive = () => !parentPid || process.ppid === Number(parentPid)
  do {
    let db
    try {
      const config = readScheduledConfig(), preflight = scheduledPreflight(config)
      if (!parentAlive()) break
      if (!preflight.executable) {
        if (args[0] === '--execute') {console.log(JSON.stringify(preflight));process.exitCode=1}
        else{const message=JSON.stringify({status:'configuration_blocked',blockedReasons:preflight.blockedReasons,upstreamCalled:false});if(message!==lastBlockedReport)console.error(message);lastBlockedReport=message}
      } else {
        lastBlockedReport=undefined
        const enabled = () => !stopped && parentAlive() && scheduledPreflight(readScheduledConfig()).executable
        db = await new DataSource(syncDatabaseOptions(config)).initialize()
        const cachedToken = scheduledTokenCache(db)
        const sharedFetch = budgetedFetch(config)
        let lastRequestAt = 0, requests = 0, minStartIntervalMs = null,sourceBlock=null
        const diagnostics = new Map()
        const record = detail => { const rows = diagnostics.get(detail.entityCode) ?? []; rows.push(detail); diagnostics.set(detail.entityCode, rows.slice(-8)) }
        const guardedFetch = async (...parameters) => {
          if (!enabled()) throw Error('fop_queries_paused')
          if(sourceBlock)throw Error(sourceBlock.code)
          while (lastRequestAt && Date.now() - lastRequestAt < 500) await new Promise(r => setTimeout(r, 500 - (Date.now() - lastRequestAt)))
          if (!enabled()) throw Error('fop_queries_paused')
          const startedAt = Date.now()
          if (lastRequestAt) minStartIntervalMs = Math.min(minStartIntervalMs ?? Infinity, startedAt - lastRequestAt)
          lastRequestAt = startedAt; requests++
          const response=await sharedFetch(...parameters)
          const cooldown=retryAfterMs(response.headers.get('retry-after'))??0
          if(response.status===429||response.headers.get('x-fop-admission')||response.status===503&&cooldown>60000)sourceBlock={code:response.status===429?'timestamp_source_rate_limited':response.status===403?'timestamp_source_forbidden':'timestamp_source_unavailable',until:Date.now()+cooldown}
          return response
        }
        let refreshed=false
        const refreshCredentials=async()=>{
          if(refreshed||['FOP_OPENAPI_CLIENT_ID','FOP_OPENAPI_CLIENT_SECRET','FOP_OPENAPI_USERNAME','FOP_OPENAPI_ACCOUNT_ID'].some(k=>!config[k]))return false
          refreshed=true
          const rejectedToken=config.FOP_OPENAPI_ACCESS_TOKEN
          try{config.FOP_OPENAPI_ACCESS_TOKEN=await cachedToken(config,guardedFetch,rejectedToken);return true}catch{throw Error('timestamp_source_unauthorized')}
        }
        const report = await runScheduledCycle({ config, db, enabled, nextReplicaSync, dueReplicaSync, maintain:pruneTimestampPages,getSourceBlock:()=>sourceBlock,getRequestStats: () => ({ requests, minStartIntervalMs }), getEntityDiagnostics: entity => diagnostics.get(entity) ?? [],
          prepare: async () => {
            const provider = new KingdeeFopDataProvider({ get: key => config[key] }, guardedFetch, undefined, rejected => cachedToken({...config,FOP_OPENAPI_ACCESS_TOKEN:undefined},guardedFetch,rejected))
            return prepareTimestampPagedExecution(config, scheduledProfile(ENTITIES[0],config), {
              getConnection: () => provider.getConnectionContext(), acquireToken: c => cachedToken(c, guardedFetch), query: (c, p) => scheduledPageQuery({ parameters: p, enabled, record, refreshCredentials, query: () => runQuery(c, p, guardedFetch) }),
            })
          },
          publishRead: batchId => publishReadSnapshot(db,batchId),
          publish: async scope => {
            const started = Date.now()
            const result = await flushTimestampProjections(db, scope, progress => console.log(JSON.stringify({status:'publication_progress',...progress})))
            if(!result.available)throw Error('timestamp_publication_unavailable')
            return {applied:result.applied,remaining:result.remaining,elapsedMs:Date.now()-started}
          },
          runRelations: args=>runAutomaticRelations({...args,config,db,enabled:()=>enabled()&&!sourceBlock}),
          runSupplemental: async ({batchId,prepared,manual})=>{
            let directory
            if(config.FOP_KINGDEE_SHARED_PROXY==='true') {
              const provider=new KingdeeFopDataProvider({get:key=>config[key]},guardedFetch,undefined,rejected=>cachedToken({...config,FOP_OPENAPI_ACCESS_TOKEN:undefined},guardedFetch,rejected))
              directory=await runScheduledDirectory({config,db,batchId,provider,getSourceBlock:()=>sourceBlock})
            }
            const result=await runAutomaticCatalogues({config,db,batchId,prepared,enabled,getSourceBlock:()=>sourceBlock,operations:automaticCatalogOperations,manual})
            if(directory)result.catalogues.push(directory)
            return result
          },
          runEntity: async (scope, mode, prepared, started) => {
            const source = new TimestampPagedSource(scheduledProfile(scope.entityCode,config), () => !enabled(), prepared.query, prepared.identityBasis)
            const logProgress = (status, progress) => console.log(JSON.stringify({ status, entityCode: scope.entityCode, ...progress }))
            const deferredPurchases=scope.entityCode==='hzkj_purorderbill'?(config.WORKBENCH_DEFERRED_PURCHASE_IDS??'').split(',').map(id=>id.trim()).filter(Boolean):[]
            if(deferredPurchases.some(id=>!/^[1-9]\d{0,30}$/.test(id)))throw Error('timestamp_invalid_skipped_purchase_id')
            const store = new TimestampPostgresStore(db, progress => logProgress('publication_progress', progress), true, deferredPurchases)
            return new TimestampPagedSync(store, source, () => started.toISOString(), undefined, true)
              .run(scope, mode, mode === 'initialize', progress => logProgress('capture_progress', progress))
          },
        })
        if (!['not_due', 'paused', 'locked'].includes(report.status) || args[0] === '--execute') console.log(JSON.stringify(report))
        if (args[0] === '--watch' && config.NODE_ENV === 'production' && report.status === 'failed') {
          const notified = await notifyTimestampSyncFailure(config.WORKBENCH_SYNC_WECOM_WEBHOOK, report.errorCode)
          if (notified === 'failed') console.warn('timestamp_sync_wecom_notification_failed')
        }
        if(args[0]==='--execute'&&report.status==='failed')process.exitCode=1
      }
    } catch (error) {
      const code = safeCode(error)
      console.error(code)
      if (args[0] === '--execute') process.exitCode = 1
      if (args[0] === '--watch' && !stopped && parentAlive() && Date.now() - lastUnexpectedAlertAt >= 30 * MINUTE) {
        const config = readScheduledConfig()
        if (config.NODE_ENV === 'production') {
          lastUnexpectedAlertAt = Date.now()
          const notified = await notifyTimestampSyncFailure(config.WORKBENCH_SYNC_WECOM_WEBHOOK, code)
          if (notified === 'failed') console.warn('timestamp_sync_wecom_notification_failed')
        }
      }
    }
    finally { if (db?.isInitialized) await db.destroy() }
    if (args[0] !== '--watch' || stopped || !parentAlive()) break
    if(wakeRequested){wakeRequested=false;continue}
    await new Promise(r => { const timer = setTimeout(() => { wake = undefined; r() }, 15000); wake = () => { clearTimeout(timer); wake = undefined; wakeRequested=false; r() } })
  } while (!stopped)
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(safeCode(error)); process.exitCode = 1 })
