import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { ENTITIES, runScheduledCycle, scheduledMode, scheduledNext, scheduledDue, scheduledEnabled, scheduledPreflight, scheduledPageQuery, scheduledTokenCache } from './workbench-scheduled-sync.mjs'
const require = createRequire(import.meta.url)
require('ts-node').register({ project: resolve('backend/tsconfig.json'), transpileOnly: true })
const { nextReplicaSync, dueReplicaSync } = require('../backend/src/modules/workbench-replica/replica-schedule')
const now = () => new Date('2026-11-18T02:01:00Z')
const config = { WORKBENCH_READ_MODE: 'local', FOP_QUERIES_PAUSED: 'false', WORKBENCH_COLLECTED_ENABLED: 'true', WORKBENCH_AUTOMATIC_CALLS_ENABLED: 'true', WORKBENCH_SYNC_ENABLED: 'true', WORKBENCH_TIMESTAMP_SYNC_ENABLED: 'true' }
test('shares encrypted tokens across workers until expiry, and refreshes a rejected token once', async () => {
  let clock = Date.parse('2026-11-29T02:00:00Z'), calls = 0, pending = Promise.resolve()
  const table = new Map()
  const db = { transaction(work) {
    const result = pending.then(() => work({ async query(sql, [scope, value, expiry]) {
      if (sql.startsWith('SELECT encrypted_token')) {
        const cached = table.get(scope)
        return cached?.expiry > value ? [cached] : []
      }
      if (sql.startsWith('INSERT')) table.set(scope, { encrypted_token: value, expiry })
      return []
    } }))
    pending = result.catch(() => {})
    return result
  } }
  const credentials = { ...config, ...Object.fromEntries(['IDENTITY', 'CLIENT_ID', 'CLIENT_SECRET', 'USERNAME', 'ACCOUNT_ID']
    .map(name => ['FOP_OPENAPI_' + name, name])) }
  const issue = async (_config, _fetcher, onIssued) => {
    onIssued(7_199_985)
    return `token-${++calls}`
  }
  const first = scheduledTokenCache(db, issue, () => clock)
  const second = scheduledTokenCache(db, issue, () => clock)
  assert.deepEqual(await Promise.all([first(credentials), second(credentials)]), ['token-1', 'token-1'])
  assert.ok(!JSON.stringify([...table]).includes('token-1'))
  clock += 105 * 60_000 - 1
  assert.equal(await second(credentials), 'token-1')
  clock++
  assert.equal(await second(credentials), 'token-2')
  assert.deepEqual(await Promise.all([first(credentials, undefined, 'token-2'), second(credentials, undefined, 'token-2')]), ['token-3', 'token-3'])
  assert.equal(await first({ ...credentials, FOP_OPENAPI_USERNAME: 'other' }), 'token-4')
})
function fixture({ acquired = true, state, deploymentScope, checkpoint = { watermark: '2026-11-18T01:30:00Z', full_at: now().toISOString() }, prepareError, entityError } = {}) {
  const events = [], writes = []
  const query = async (sql, args) => {
    events.push(sql)
    if (sql.includes('pg_try_advisory_lock')) return [{ acquired }]
    if (sql.startsWith('SELECT id,metadata')) return [{ id: 'batch', metadata: { timestampSchedule: state, deploymentScope } }]
    if(sql.startsWith('UPDATE hz_fop_manual_sync_requests'))return []
    if (sql.startsWith('UPDATE')) { writes.push(JSON.parse(args[1])); return [[{ id: 'batch' }], 1] }
    if (sql.startsWith('SELECT watermark')) return [checkpoint]
    return []
  }
  const options = { config, db: { createQueryRunner: () => ({ connect: async () => {}, query, release: async () => events.push('release') }) }, now, nextReplicaSync, dueReplicaSync,
    prepare: async () => { events.push('authenticate'); if (prepareError) throw Error(prepareError); return { token: 'private' } },
    runEntity: async (scope, mode) => { events.push(scope.entityCode); if (entityError === scope.entityCode) throw Error('timestamp_source_rejected'); return { state: 'applied', changed: 3, pages: 1, rows: 4 } } }
  return { options, events, writes }
}
test('flags require explicit permission; default preflight makes no FOP calls', () => {
  assert.equal(scheduledEnabled(config), true)
  for (const key of Object.keys(config)) assert.equal(scheduledEnabled({ ...config, [key]: undefined }), false)
  assert.equal(scheduledPreflight({}).executable, false)
})
test('each entity independently chooses initialization or increment', () => {
  assert.equal(scheduledMode(null, null, now()), 'initialize')
  assert.equal(scheduledMode('w', null, now()), 'incremental')
  assert.equal(scheduledMode('w', '2026-11-17T02:01:00Z', now()), 'incremental')
  assert.equal(scheduledMode('w', now().toISOString(), now()), 'incremental')
})
test('missed slots coalesce; restart waits for durable next attempt; backoff bounded', () => {
  assert.equal(scheduledDue({}, now()), true)
  assert.equal(scheduledDue({ nextAttemptAt: '2026-11-18T02:02:00Z' }, now()), false)
  assert.equal(scheduledNext(now(), 1, nextReplicaSync), '2026-11-18T03:00:00.000Z')
  assert.equal(scheduledNext(now(), 2, nextReplicaSync), '2026-11-18T03:01:00.000Z')
  assert.equal(scheduledNext(now(), 20, nextReplicaSync), '2026-11-18T04:01:00.000Z')
})
test('claim persists before auth; all five run once, sequentially; lock always releases', async () => {
  const f = fixture(), result = await runScheduledCycle(f.options)
  assert.equal(result.status, 'succeeded'); assert.equal(result.entities.length, 5)
  assert.ok(f.events.findIndex(e => e.startsWith('UPDATE')) < f.events.indexOf('authenticate'))
  assert.deepEqual(f.events.filter(e => ENTITIES.includes(e)), ENTITIES)
  assert.equal(f.writes[0].lastStatus, 'running'); assert.ok(Date.parse(f.writes[0].nextAttemptAt) > now().getTime())
  assert.equal(f.events.at(-1), 'release'); assert.ok(f.events.at(-2).includes('pg_advisory_unlock'))
  const resumed = fixture({ state: result }); assert.equal((await runScheduledCycle(resumed.options)).status, 'not_due'); assert.ok(!resumed.events.includes('authenticate'))
})
test('paused or lock held never authenticates', async () => {
  const locked = fixture({ acquired: false }); assert.equal((await runScheduledCycle(locked.options)).status, 'locked'); assert.ok(!locked.events.includes('authenticate'))
  const paused = fixture(); assert.equal((await runScheduledCycle({ ...paused.options, enabled: () => false })).status, 'paused'); assert.equal(paused.events.length, 0)
})
test('auth and entity failure keep durable backoff; later entities continue without resetting others', async () => {
  const f = fixture({ entityError: ENTITIES[1] }), result = await runScheduledCycle(f.options)
  assert.equal(result.status, 'failed'); assert.equal(result.entities[0].status, 'applied'); assert.equal(result.entities[3].status, 'applied')
  assert.equal(result.failureCount, 1); assert.equal(result.nextAttemptAt, '2026-11-18T03:00:00.000Z')
  const auth = fixture({ prepareError: 'secret token' }), failed = await runScheduledCycle(auth.options)
  assert.equal(failed.errorCode, 'timestamp_scheduled_failed'); assert.ok(!JSON.stringify(failed).includes('secret'))
})
test('a pause between entities stops remaining pages and persists safe request counters', async () => {
  const f = fixture(); let enabled = true
  const result = await runScheduledCycle({ ...f.options, enabled: () => enabled,
    runEntity: async () => { enabled = false; return { state: 'applied', pages: 1, rows: 2, changed: 1 } },
    getRequestStats: () => ({ requests: 3, minStartIntervalMs: 501 }),
  })
  assert.equal(result.entities.length, 1); assert.equal(result.status, 'failed')
  assert.deepEqual(f.writes.at(-1).network, { requests: 3, minStartIntervalMs: 501 })
})
const parameters = { operation: 'order-list', pageNo: 230 }
const queryResult = (httpStatus, errorCategory, success = false) => ({ report: { httpStatus, errorCategory, success }, raw: 'PRIVATE_PAYLOAD', rows: [] })
test('transient page failures retry once after two seconds and preserve safe recovery diagnostics', async () => {
  for (const failure of [queryResult(null, 'timeout'), queryResult(null, 'network-error'), queryResult(503, 'http-error')]) {
    let calls = 0; const delays = [], diagnostics = []
    const success = queryResult(200, null, true)
    const result = await scheduledPageQuery({ parameters, enabled: () => true, record: d => diagnostics.push(d), sleep: async ms => delays.push(ms),
      query: async () => ++calls === 1 ? failure : success })
    assert.equal(result, success); assert.equal(calls, 2); assert.deepEqual(delays, [2000])
    assert.equal(diagnostics[0].retryScheduled, true); assert.equal(diagnostics[1].attempt, 2)
    assert.deepEqual(diagnostics[0], { entityCode: 'hzkj_orders', pageNo: 230, attempt: 1, httpStatus: failure.report.httpStatus, errorCategory: failure.report.errorCategory, retryScheduled: true })
    assert.ok(!JSON.stringify(diagnostics).includes('PRIVATE'))
  }
})
test('repeated transient failure stops after one retry, never loops', async () => {
  let calls = 0; const diagnostics = []
  await scheduledPageQuery({ parameters, enabled: () => true, record: d => diagnostics.push(d), sleep: async () => {}, query: async () => { calls++; return queryResult(502, 'http-error') } })
  assert.equal(calls, 2); assert.equal(diagnostics.at(-1).retryScheduled, false)
})
test('519,429,authentication,parameters,malformed data and business failures never immediately retry', async () => {
  for (const failure of [queryResult(519, 'http-error'), queryResult(519, 'api-not-subscribed'), queryResult(429, 'http-error'), queryResult(401, 'http-error'), queryResult(null, 'authentication-error'), queryResult(null, 'invalid-request'), queryResult(200, 'invalid-response'), queryResult(200, 'invalid-json'), queryResult(200, 'business-error')]) {
    let calls = 0
    const execution=()=>scheduledPageQuery({ parameters, enabled: () => true, sleep: async () => assert.fail('must not back off/retry'), query: async () => { calls++; return failure } })
    if([429,401].includes(failure.report.httpStatus)||failure.report.errorCategory==='authentication-error')await assert.rejects(execution,/timestamp_source_(rate_limited|unauthorized)/)
    else assert.equal(await execution(),failure)
    assert.equal(calls, 1)
  }
})
test('pause during retry backoff blocks the second request', async () => {
  let calls = 0, enabled = true
  await assert.rejects(scheduledPageQuery({ parameters, enabled: () => enabled, sleep: async () => { enabled = false }, query: async () => { calls++; return queryResult(null, 'timeout') } }), /fop_queries_paused/)
  assert.equal(calls, 1)
})
test('untrusted error text is excluded and bounded source diagnostics are durably saved', async () => {
  const diagnostics = []
  await scheduledPageQuery({ parameters, enabled: () => true, record: d => diagnostics.push(d), query: async () => queryResult(200, 'SECRET_ACCESS_TOKEN') })
  assert.equal(diagnostics[0].errorCategory, 'query-error'); assert.ok(!JSON.stringify(diagnostics).includes('SECRET'))
  const f = fixture({ entityError: ENTITIES[0] })
  const result = await runScheduledCycle({ ...f.options, getEntityDiagnostics: entity => entity === ENTITIES[0] ? diagnostics : [] })
  assert.deepEqual(result.entities[0].sourceDiagnostics, diagnostics)
  assert.deepEqual(f.writes.at(-1).entities[0].sourceDiagnostics, diagnostics)
  assert.equal(result.entities[3].status, 'applied')
})
test('401 refreshes once for a read; forbidden response never refreshes', async () => {
 let calls=0,refreshes=0
 const result=await scheduledPageQuery({parameters,enabled:()=>true,refreshCredentials:async()=>{refreshes++;return true},
  query:async()=>++calls===1?queryResult(401,'http-error'):queryResult(200,null,true)})
 assert.equal(result.report.success,true);assert.equal(calls,2);assert.equal(refreshes,1)
 await assert.rejects(scheduledPageQuery({parameters,enabled:()=>true,refreshCredentials:async()=>assert.fail('403 must not refresh'),
  query:async()=>queryResult(403,'http-error')}),/timestamp_source_forbidden/)
})
test('429 stops the cycle and persists the server cooldown without another entity request', async () => {
 const f=fixture()
 const result=await runScheduledCycle({...f.options,runEntity:async()=>{
  const e=Error('timestamp_source_rate_limited');e.retryAfterMs=3*60*60*1000;throw e
 }})
 assert.equal(result.entities.length,1);assert.equal(result.nextAttemptAt,'2026-11-18T05:01:00.000Z')
 assert.equal(result.errorCode,'timestamp_source_rate_limited')
})
test('entity backoff does not delay healthy entities and survives the next cycle', async () => {
 const first=await runScheduledCycle(fixture({entityError:ENTITIES[1]}).options)
 assert.equal(first.nextAttemptAt,'2026-11-18T03:00:00.000Z')
 assert.equal(first.entityRetry[ENTITIES[1]].nextAttemptAt,'2026-11-18T03:00:00.000Z')
 // A longer per-entity backoff must still spare healthy entities.
 first.entityRetry[ENTITIES[1]].nextAttemptAt='2026-11-18T03:01:00.000Z'
 const later=fixture({state:first})
 const result=await runScheduledCycle({...later.options,now:()=>new Date('2026-11-18T03:00:00Z')})
 assert.deepEqual(later.events.filter(e=>ENTITIES.includes(e)),ENTITIES.filter((_,index)=>index!==1))
 assert.equal(result.entities[1].status,'backoff')
})
test('rate limit during authentication retains source cooldown despite provider error wrapping',async()=>{
 const f=fixture({prepareError:'wrapped-auth-error'})
 const result=await runScheduledCycle({...f.options,getSourceBlock:()=>({code:'timestamp_source_rate_limited',until:now().getTime()+10800000})})
 assert.equal(result.nextAttemptAt,'2026-11-18T05:01:00.000Z');assert.equal(result.errorCode,'timestamp_source_rate_limited')
 assert.equal(result.entities.length,0)
})
test('second unauthorized response and credential refresh failure stop with no third business query',async()=>{
 let calls=0,refreshes=0
 await assert.rejects(scheduledPageQuery({parameters,enabled:()=>true,refreshCredentials:async()=>{refreshes++;return true},query:async()=>{calls++;return queryResult(401,'http-error')}}),/timestamp_source_unauthorized/)
 assert.equal(calls,2);assert.equal(refreshes,1)
})

test('production refuses persisted origin or org drift before authentication and without schedule writes',async()=>{
 const deploymentScope={environment:'production',baseUrl:'https://fop.example.invalid',orgNumber:'prod-org'}
 const c={...config,NODE_ENV:'production',WORKBENCH_TIMESTAMP_ENVIRONMENT:'production',FOP_REPLICA_TENANT_ID:'prod',FOP_REPLICA_COMPANY_ID:'200001',FOP_REPLICA_ORG_NUMBER:'prod-org',FOP_OPENAPI_BASE_URL:'https://fop.example.invalid',FOP_OPENAPI_ALLOWED_ORIGIN:'https://fop.example.invalid'}
 for(const scope of [undefined,{...deploymentScope,environment:'test'},{...deploymentScope,orgNumber:'other'},{...deploymentScope,baseUrl:'https://other.example.invalid'}]){
  const f=fixture({deploymentScope:scope});await assert.rejects(runScheduledCycle({...f.options,config:c}),/timestamp_production_batch_scope_mismatch/);assert.ok(!f.events.includes('authenticate'));assert.equal(f.writes.length,0)
 }
 const f=fixture({deploymentScope});assert.equal((await runScheduledCycle({...f.options,config:c})).status,'succeeded')
})
test('catalogues and relation work run after entities under the same scheduler lock',async()=>{
 const f=fixture(),result=await runScheduledCycle({...f.options,
  runSupplemental:async()=>{f.events.push('catalogues');return {catalogues:[{status:'succeeded'}]}},
  publishRead:async()=>({revision:1}),
  runRelations:async({batchId,prepared})=>{
   assert.equal(batchId,'batch')
   assert.ok(prepared)
   assert.ok(!f.events.includes('release'))
   return {published:1}
  }})
 assert.equal(result.status,'succeeded');assert.ok(f.events.indexOf('catalogues')>f.events.indexOf(ENTITIES.at(-1)));assert.equal(result.supplemental.relations.published,1)
})
test('supplemental entity failures remain visible and global auth failure prevents calls',async()=>{
 const f=fixture(),r=await runScheduledCycle({...f.options,runSupplemental:async()=>({catalogues:[{status:'failed'}]})});assert.equal(r.status,'failed');assert.equal(r.errorCode,'timestamp_catalogue_incomplete')
 const g=fixture({prepareError:'timestamp_source_unauthorized'});let called=false;await runScheduledCycle({...g.options,runSupplemental:async()=>{called=true}});assert.equal(called,false)
})

test('publishes the staged timestamp entities once before supplemental catalogues',async()=>{
 const f=fixture()
 const calls=[]
 await runScheduledCycle({...f.options,
  runEntity:async scope=>{calls.push(scope.entityCode);return {state:'projection_pending'}},
  publish:async()=>{calls.push('publish');return {applied:1,remaining:0}},
  runSupplemental:async()=>{calls.push('catalogues');return {catalogues:[]}},
 })
 assert.deepEqual(calls,[...ENTITIES,'publish','catalogues'])
})

test('retries a failed publication locally before starting another source cycle',async()=>{
 const first=fixture()
 const failed=await runScheduledCycle({...first.options,publish:async()=>{throw Error('timestamp_test_publication_failure')}})
 assert.equal(failed.status,'failed')
 assert.equal(failed.publicationPending,true)
 const recovery=fixture({state:{...failed,lastAttemptAt:new Date(now().getTime()-11*60000).toISOString(),nextAttemptAt:now().toISOString()}})
 const resumed=await runScheduledCycle({...recovery.options,
  publish:async()=>({applied:2,remaining:0}),
  runSupplemental:async()=>assert.fail('local recovery should not call supplemental source interfaces'),
 })
 assert.equal(resumed.status,'succeeded')
 assert.equal(resumed.publicationResumed,true)
 assert.equal(resumed.publicationPending,false)
 assert.equal(resumed.publication.applied,2)
 assert.equal(resumed.upstreamCalled,false)
 assert.equal(resumed.lastSuccessfulCycleAt,null)
 assert.ok(!recovery.events.includes('authenticate'))
 assert.ok(ENTITIES.every(entity=>!recovery.events.includes(entity)))
})
test('manual requests bypass both ordinary slots and automatic failure backoff',async()=>{
 for(const failed of [false,true]){
  const {options,events}=fixture({state:{lastStatus:failed?'failed':'succeeded',failureCount:failed?1:0,nextAttemptAt:'2026-11-18T04:00:00Z'}})
  const make=options.db.createQueryRunner;options.db.createQueryRunner=()=>{const q=make(),query=q.query;q.query=async(sql,args)=>sql.startsWith('SELECT id,state,not_before FROM hz_fop_manual_sync_requests')?[{id:'manual',state:'pending'}]:sql.includes('hz_fop_manual_sync_requests')?[]:query(sql,args);return q}
  const result=await runScheduledCycle(options)
  assert.equal(result.status,'succeeded');assert.equal(events.includes('authenticate'),true)
 }
})
test('manual receipt persists progress and ends failed when source preparation fails',async()=>{
 const {options}=fixture({prepareError:'timestamp_source_unauthorized'}),updates=[]
 const make=options.db.createQueryRunner;options.db.createQueryRunner=()=>{const q=make(),query=q.query;q.query=async(sql,args)=>{
  if(sql.startsWith('SELECT id,state,not_before FROM hz_fop_manual_sync_requests'))return[{id:'manual',state:'pending'}]
  if(sql.includes('hz_fop_manual_sync_requests')){updates.push([sql,args]);return[]}
  return query(sql,args)
 };return q}
 assert.equal((await runScheduledCycle(options)).status,'failed')
 assert.ok(updates.some(([sql,args])=>sql.includes('SET result=')&&JSON.parse(args[1]).errorCode==='timestamp_source_unauthorized'))
 assert.ok(updates.some(([sql,args])=>sql.includes('finished_at=')&&args[1]==='failed'))
})
test('old delayed manual intents become immediately eligible',async()=>{
 const f=fixture({state:{lastStatus:'succeeded',lastAttemptAt:'2026-11-18T01:55:00Z',nextAttemptAt:'2026-11-18T02:30:00Z'}})
 const make=f.options.db.createQueryRunner;f.options.db.createQueryRunner=()=>{const q=make(),query=q.query;q.query=async(sql,args)=>sql.startsWith('SELECT id,state')?[{id:'merged',state:'pending',not_before:'2026-11-18T02:05:00Z'}]:sql.includes('hz_fop_manual_sync_requests')?[]:query(sql,args);return q}
 const result=await runScheduledCycle(f.options);assert.equal(result.status,'succeeded');assert.ok(f.events.includes('authenticate'))
})
test('automatic work starts when due and idle without a ten minute gap',async()=>{
 const f=fixture({state:{lastStatus:'succeeded',lastAttemptAt:'2026-11-18T01:55:00Z',nextAttemptAt:'2026-11-18T02:00:00Z'}})
 const result=await runScheduledCycle(f.options);assert.equal(result.status,'succeeded');assert.ok(f.events.includes('authenticate'))
})
test('skips an expired automatic slot after downtime without calling FOP',async()=>{
 const f=fixture({state:{lastStatus:'succeeded',lastAttemptAt:'2026-11-18T00:00:00Z',lastFinishedAt:'2026-11-18T00:05:00Z',nextAttemptAt:'2026-11-18T00:30:00Z'}})
 const result=await runScheduledCycle(f.options);assert.equal(result.status,'not_due');assert.ok(!f.events.includes('authenticate'));assert.equal(result.nextAttemptAt,'2026-11-18T03:00:00.000Z')
})
test('a long live cycle has one shared ID and does not create or cancel successors',async()=>{
 const f=fixture();let reads=0
 const result=await runScheduledCycle({...f.options,now:()=>new Date(now().getTime()+(reads++?20*60000:0))})
 assert.equal(result.status,'succeeded');assert.ok(result.activeJobId)
 assert.ok(!f.events.some(sql=>sql.includes("state='cancelled'")))
 assert.ok(f.writes.every(state=>state.activeJobId===result.activeJobId))
})
test('manual run spanning 16:00 consumes that automatic slot without a successor',async()=>{
 const f=fixture();let time=new Date('2026-12-10T07:55:00Z')
 const result=await runScheduledCycle({...f.options,now:()=>time,runEntity:async()=>{time=new Date('2026-12-10T08:08:00Z');return{state:'applied'}}})
 assert.equal(result.nextAttemptAt,'2026-12-10T09:00:00.000Z')
 const next=fixture({state:result});const again=await runScheduledCycle({...next.options,now:()=>time})
 assert.equal(again.status,'not_due');assert.ok(!next.events.includes('authenticate'))
})

test('publishes frontend data only after all entities and catalogues finish', async () => {
 const f=fixture(); let visible='old'; const sequence=[]
 const result=await runScheduledCycle({...f.options,
  publish:async()=>{sequence.push('projection');assert.equal(visible,'old');return {available:true}},
  runSupplemental:async()=>{sequence.push('catalogues');assert.equal(visible,'old');return {catalogues:[{status:'succeeded'}]}},
  publishRead:async()=>{sequence.push('read');visible='new';return {revision:2}}
 })
 assert.equal(result.status,'succeeded');assert.equal(visible,'new');assert.deepEqual(sequence,['projection','catalogues','read'])
})
test('source failure and catalogue backoff retain the published frontend version', async () => {
 for(const failure of ['source','catalogue']){
  const f=fixture(failure==='source'?{entityError:ENTITIES[0]}:{});let published=0
  const result=await runScheduledCycle({...f.options,publish:async()=>({available:true}),
   runSupplemental:async()=>({catalogues:[{status:failure==='catalogue'?'backoff':'succeeded'}]}),
   publishRead:async()=>{published++}
  })
  assert.equal(published,0);assert.equal(result.status,'failed')
 }
})
test('interrupted collection resumes capture instead of exposing partially projected facts',async()=>{
 const f=fixture({state:{lastStatus:'running',publicationPending:true,lastAttemptAt:'2026-11-18T00:00:00Z'}})
 await runScheduledCycle({...f.options,publish:async()=>({available:true}),publishRead:async()=>({revision:2})})
 assert.ok(f.events.includes('authenticate'));for(const entity of ENTITIES)assert.ok(f.events.includes(entity))
})
test('failed final read publication retries locally with no new FOP calls',async()=>{
 const f=fixture({state:{lastStatus:'failed',readPublicationReady:true,lastAttemptAt:'2026-11-18T00:00:00Z'}});let calls=0
 const result=await runScheduledCycle({...f.options,publish:async()=>{throw Error('unexpected projection')},publishRead:async()=>{calls++;return {revision:2}}})
 assert.equal(result.status,'succeeded');assert.equal(calls,1);assert.ok(!f.events.includes('authenticate'));assert.equal(result.readPublicationReady,false)
})

test('a projection gap requires the next capture/rebuild instead of endlessly retrying final publication',async()=>{
 const f=fixture();const result=await runScheduledCycle({...f.options,publish:async()=>({available:true}),publishRead:async()=>{throw Error('read_publication_projection_pending')}})
 assert.equal(result.status,'failed');assert.equal(result.readPublicationReady,false)
})

test('expensive relation timeouts defer to the durable queue without immediate duplicate transport',async()=>{
 let calls=0,sleeps=0
 const result=await scheduledPageQuery({parameters:{operation:'bill-relations',orderNo:'TO1'},query:async()=>{calls++;return {report:{success:false,errorCategory:'timeout',httpStatus:null}}},enabled:()=>true,sleep:async()=>{sleeps++}})
 assert.equal(calls,1);assert.equal(sleeps,0);assert.equal(result.report.errorCategory,'timeout')
})

test('normal read publication precedes optional relation work, only new snapshots need a second commit',async()=>{
 for(const published of [0,20]){
  const sequence=[]
  const result=await runScheduledCycle({...fixture().options,
   runSupplemental:async()=>{sequence.push('catalogues');return {catalogues:[]}},
   publishRead:async()=>{sequence.push('publish');return {revision:sequence.length}},
   runRelations:async({deadlineMs,prepared})=>{
    assert.ok(prepared)
    assert.equal(deadlineMs,now().getTime()+300000)
    sequence.push('relations')
    return {published}
   }})
  assert.equal(result.status,'succeeded')
  assert.deepEqual(sequence,['catalogues','publish','relations',...(published?['publish']:[])])
  assert.equal(result.readPublication.revision,2)
  assert.equal(result.supplemental.relations.readPublication?.revision,published?4:undefined)
 }
})

test('optional relation errors and publication failures do not invalidate the main snapshot',async()=>{
 for(const failure of ['source','commit']){
  let publications=0
  const result=await runScheduledCycle({...fixture().options,
   publishRead:async()=>{if(++publications===2)throw Error('commit failed');return {revision:1}},
   runRelations:async()=>{
    if(failure==='source')throw Object.assign(Error('timestamp_source_rate_limited'),{retryAfterMs:7200000})
    return {published:1}
   }})
  assert.equal(result.status,'succeeded')
  assert.equal(result.failureCount,0)
  assert.equal(result.readPublication.revision,1)
  assert.equal(result.supplemental.relations.status,'deferred')
  assert.equal(result.supplemental.relations.blockedReason,failure==='source'?'timestamp_source_rate_limited':'relation_publication_pending')
  if(failure==='source'){
    assert.equal(result.nextAttemptAt,new Date(now().getTime()+7200000).toISOString())
    const retry=fixture({state:result})
    const skipped=await runScheduledCycle({...retry.options,now:()=>new Date(now().getTime()+3600000)})
    assert.equal(skipped.status,'not_due')
    assert.equal(skipped.nextAttemptAt,result.nextAttemptAt)
  }
 }
})

test('incomplete sync or insufficient time before the next slot skips relation work',async()=>{
 for(const failed of [true,false]){
  let count=0
  const result=await runScheduledCycle({...fixture().options,now:()=>new Date('2026-11-18T02:59:00Z'),
   runSupplemental:async()=>({catalogues:failed?[{status:'partial'}]:[]}),
   publishRead:async()=>({revision:1}),runRelations:async()=>{count++}})
  assert.equal(count,0)
  assert.equal(result.status,failed?'failed':'succeeded')
  if(!failed)assert.equal(result.supplemental.relations.blockedReason,'relation_time_budget')
 }
})
