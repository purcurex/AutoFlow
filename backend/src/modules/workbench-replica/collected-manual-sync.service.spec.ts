import { CollectedManualSyncService } from './collected-manual-sync.service'
const cfg={get:(k:string)=>({WORKBENCH_READ_MODE:'local',FOP_QUERIES_PAUSED:'false',WORKBENCH_COLLECTED_ENABLED:'true',WORKBENCH_AUTOMATIC_CALLS_ENABLED:'true',WORKBENCH_SYNC_ENABLED:'true',WORKBENCH_TIMESTAMP_SYNC_ENABLED:'true'}[k])}
function setup({allowed=true,schedule={},active=false,existing,prior}:any={}){
 const queries:Array<[string,any[]]>=[],wake=jest.fn()
 const query=jest.fn(async(sql:string,args:any[]=[])=>{
  queries.push([sql,args])
  if(sql.includes('FROM hz_fop_collected_batches'))return[{id:'batch',tenant_id:'tenant',company_id:'company',metadata:{timestampSchedule:schedule}}]
  if(sql.includes('FROM pg_locks'))return[{active}]
  if(sql.startsWith('SELECT j.* FROM hz_fop_manual_sync_subscriptions'))return prior?[prior]:[]
  if(sql.startsWith('SELECT * FROM hz_fop_manual_sync_requests'))return existing?[existing]:[]
  if(sql.startsWith('INSERT INTO hz_fop_manual_sync_requests')&&sql.includes('RETURNING'))return[{id:args[0],batch_id:'batch',state:'pending',not_before:args[4],result:{}}]
  return[]
 })
 const db={query,transaction:async(fn:any)=>fn({query})}
 const access={syncAccess:jest.fn(async()=>{if(!allowed)throw Error('forbidden');return{batchId:'batch',admin:false}})}
 return{service:new CollectedManualSyncService(db as any,cfg as any,access as any,{wake} as any),queries,wake}
}
it('rejects unauthorized work before any database or worker action',async()=>{
 const {service,queries,wake}=setup({allowed:false});await expect(service.request('user','key')).rejects.toThrow();expect(queries).toHaveLength(0);expect(wake).not.toHaveBeenCalled()
})
it('starts immediately after a failed run instead of inheriting its retry deadline',async()=>{
 const {service,queries,wake}=setup({schedule:{lastStatus:'failed',nextAttemptAt:'2099-01-01T00:00:00Z'}})
 const before=Date.now(),result=await service.request('user','key')
 expect(result.state).toBe('pending');expect(+new Date(result.scheduledAt)).toBeGreaterThanOrEqual(before);expect(+new Date(result.scheduledAt)).toBeLessThanOrEqual(Date.now())
 expect(wake).toHaveBeenCalledTimes(1);expect(queries.some(([s])=>s.includes('pg_advisory_xact_lock'))).toBe(true)
})
it.each(['manual','automatic'])('joins a live %s run even after ten minutes, with no successor',async trigger=>{
 const {service,queries,wake}=setup({active:true,schedule:{trigger,activeJobId:'shared',lastStatus:'running',lastAttemptAt:new Date(Date.now()-25*60000).toISOString()}})
 expect(await service.request('user','key')).toMatchObject({id:'shared',state:'running',entities:[]})
 expect(queries.some(([s])=>s.includes('INSERT INTO hz_fop_manual_sync_requests')&&s.includes("'running'"))).toBe(true)
 expect(queries.some(([s])=>s.includes('INSERT INTO hz_fop_manual_sync_requests')&&s.includes('not_before'))).toBe(false)
 expect(wake).not.toHaveBeenCalled()
})
it('does not mistake an orphaned running flag for a live execution',async()=>{
 const {service,queries,wake}=setup({active:false,schedule:{lastStatus:'running',activeJobId:'dead',lastAttemptAt:new Date().toISOString()}})
 expect(await service.request('user','key')).toMatchObject({state:'pending'})
 expect(queries.some(([s])=>s.includes('timestamp_worker_interrupted'))).toBe(true);expect(wake).toHaveBeenCalled()
})
it('shares an existing start intent and accelerates old scheduled requests',async()=>{
 const {service,queries}=setup({existing:{id:'start',state:'pending',not_before:'2099-01-01',result:{}}})
 expect(await service.request('other-user','key')).toMatchObject({id:'start',state:'pending'})
 expect(queries.some(([s])=>s.includes('INSERT INTO hz_fop_manual_sync_requests'))).toBe(false)
 expect(queries.some(([s])=>s.includes('SET not_before=now()'))).toBe(true)
})
it('an idempotency receipt is not executed a second time',async()=>{
 const {service,queries,wake}=setup({prior:{id:'done',state:'succeeded',result:{}}})
 expect(await service.request('user','same')).toMatchObject({id:'done',state:'succeeded'})
 expect(queries.some(([s])=>s.startsWith('INSERT'))).toBe(false);expect(wake).not.toHaveBeenCalled()
})
it('all authorized users see the shared running state without aggregate data or credentials',async()=>{
 const {service}=setup({active:true,schedule:{activeJobId:'shared',lastStatus:'running',lastAttemptAt:new Date().toISOString(),entities:[{rows:999}],network:{requests:888},secret:'private'}})
 const result=await service.status('other-user')
 expect(result.job).toMatchObject({id:'shared',state:'running',entities:[]});expect(JSON.stringify(result)).not.toMatch(/999|888|private/)
})
it('a joined automatic receipt resolves from the same completed global cycle',async()=>{
 const {service}=setup({schedule:{activeJobId:'shared',lastStatus:'failed',lastAttemptAt:new Date().toISOString(),lastFinishedAt:new Date().toISOString(),errorCode:'timestamp_source_rate_limited'}})
 expect(await service.job('user','shared')).toMatchObject({id:'shared',state:'failed'})
})
