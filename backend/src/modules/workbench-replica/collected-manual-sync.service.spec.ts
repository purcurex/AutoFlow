import { CollectedManualSyncService } from './collected-manual-sync.service'
const cfg={get:(k:string)=>({WORKBENCH_READ_MODE:'local',FOP_QUERIES_PAUSED:'false',WORKBENCH_COLLECTED_ENABLED:'true',WORKBENCH_AUTOMATIC_CALLS_ENABLED:'true',WORKBENCH_SYNC_ENABLED:'true',WORKBENCH_TIMESTAMP_SYNC_ENABLED:'true'}[k])}
function setup(allowed=true,job?:any){const queries:string[]=[];const query=jest.fn(async(sql:string,args:any[])=>{queries.push(sql);if(sql.includes('FROM hz_fop_collected_batches'))return[{id:'batch',metadata:{}}];if(sql.includes('FROM hz_fop_manual_sync_requests')||sql.includes('FROM hz_fop_manual_sync_subscriptions'))return job?[job]:[];if(sql.includes('INSERT INTO hz_fop_manual_sync_requests'))return[{id:args[0],state:'pending',not_before:args[4],result:{}}];return[]});const db={query,transaction:async(fn:any)=>fn({query})};const access={syncAccess:jest.fn(async()=>{if(!allowed)throw Error('forbidden');return{batchId:'batch',admin:false}})};return{service:new CollectedManualSyncService(db as any,cfg as any,access as any),queries}}
it('rejects invalid workbench scope before enqueuing work',async()=>{const {service,queries}=setup(false);await expect(service.request('user','key')).rejects.toThrow();expect(queries).toHaveLength(0)})
it('allows an ordinary authorized employee and durably queues work with a merge deadline',async()=>{const {service,queries}=setup();expect(await service.request('user','key')).toMatchObject({state:'pending'});expect(queries.some(s=>s.includes('pg_advisory_xact_lock'))).toBe(true);expect(queries.some(s=>s.includes('INSERT INTO hz_fop_manual_sync_subscriptions'))).toBe(true)})
it('shares pending work and exposes no company counts to employees',async()=>{const {service,queries}=setup(true,{id:'job',state:'pending',result:{entities:[{rows:99}],network:{requests:42},privateCredential:'secret'}});const result=await service.request('user','key');expect(result).toMatchObject({id:'job',state:'pending',entities:[]});expect(JSON.stringify(result)).not.toMatch(/secret|99|42/);expect(queries.some(s=>s.includes('INSERT INTO hz_fop_manual_sync_requests'))).toBe(false)})
it('returns a cancelled receipt rather than queuing during an overlong running cycle',async()=>{
 const queries:string[]=[]
 const query=jest.fn(async(sql:string,args:any[])=>{
  queries.push(sql)
  if(sql.includes('FROM hz_fop_collected_batches'))return[{id:'batch',metadata:{timestampSchedule:{lastStatus:'running',lastAttemptAt:new Date(Date.now()-11*60000).toISOString()}}}]
  if(sql.startsWith('INSERT INTO hz_fop_manual_sync_requests'))return[{id:args[0],state:'cancelled',result:JSON.parse(args[5])}]
  return[]
 })
 const service=new CollectedManualSyncService({query,transaction:async(fn:any)=>fn({query})} as any,cfg as any,{syncAccess:async()=>({batchId:'batch',admin:false})} as any)
 expect(await service.request('user','new')).toMatchObject({state:'cancelled',cancellationReason:'sync_overrun'})
 expect(queries.filter(s=>s.startsWith('INSERT INTO hz_fop_manual_sync_requests')).every(s=>s.includes("'cancelled'"))).toBe(true)
})

it.each([
 [{lastStatus:'running'},'running'],
 [{lastStatus:'succeeded',lastFinishedAt:'2026-12-04T03:30:00Z'},'completed'],
 [{lastStatus:'succeeded',lastFinishedAt:'2026-12-04T03:00:00Z'},'waiting'],
 [{lastStatus:'failed'},'failed']
])('presents actual shared task progress for superseded requests: %s',async(schedule,expected)=>{
 const row={id:'job',batch_id:'batch',state:'cancelled',finished_at:'2026-12-04T03:10:00Z',result:{cancellationReason:'sync_overrun'}}
 const db={query:async(sql:string)=>sql.includes('FROM hz_fop_collected_batches')?[{metadata:{timestampSchedule:schedule}}]:[row]}
 const service=new CollectedManualSyncService(db as any,cfg as any,{syncAccess:async()=>({batchId:'batch',admin:false})} as any)
 expect(await service.job('user','job')).toMatchObject({state:'cancelled',sharedState:expected,entities:[]})
})
