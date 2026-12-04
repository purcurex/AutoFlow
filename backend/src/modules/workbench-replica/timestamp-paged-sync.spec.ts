import { TimestampPagedSync } from './timestamp-paged-sync'
const scope={batchId:'b',tenantId:'t',companyId:'100000',entityCode:'hzkj_orders'}
const old='2026-11-16T00:00:00Z',now='2026-11-16T00:20:00Z'
const row=(id:string)=>({id,companyId:'100000',createdAt:old,modifiedAt:old,raw:{id}})
function fixture(){
 const state:any={watermark:old,fullAt:old,staged:[],failed:false,committed:false,calls:[]}
 const session={checkpoint:async()=>state.watermark,lastFullCapture:async()=>state.fullAt,start:async()=> 'r',ids:async()=>['99'],stage:async(...args:any[])=>state.staged.push(args),fail:async()=>{state.failed=true},commit:async(...args:any[])=>{state.committed=true;state.watermark=args[1];state.deleted=args[2];state.meta=args[4];return {state:'projection_pending',...args[4]}}}
 const source={assertReady:jest.fn(),page:jest.fn(async(_s:any,q:any):Promise<any>=>{state.calls.push(q);return {scope,rows:[],totalCount:0,lastPage:true}})}
 const store:any={exclusive:async(_s:any,fn:any)=>fn(session)}
 return {state,source,session,engine:new TimestampPagedSync(store,source,()=>now,{overlapSeconds:600,safetyLagSeconds:120,pageSize:2,maxPages:1000,fullCompensationSeconds:86400})}
}
describe('ordinary timestamp pages',()=>{
 it('counts skipped purchases in directory coverage while staging only captured rows',async()=>{
  const f=fixture(),purchase={...scope,entityCode:'hzkj_purorderbill'},onPage=jest.fn()
  f.state.watermark=null
  f.source.page.mockResolvedValueOnce({scope:purchase,rows:[row('1')],skippedOversizedIds:['2'],totalCount:3,lastPage:false})
  f.source.page.mockResolvedValueOnce({scope:purchase,rows:[row('3')],totalCount:3,lastPage:true})
  const engine=new TimestampPagedSync({exclusive:async(_s,work)=>work(f.session)},{...f.source,selectsById:true},()=>now,{overlapSeconds:600,safetyLagSeconds:120,pageSize:2,maxPages:1000,fullCompensationSeconds:86400},true)
  await expect(engine.run(purchase,'initialize',true,onPage)).resolves.toMatchObject({rows:2,captureIncomplete:true,skippedOversizedCount:1,deferredPurchaseCount:1})
  expect(f.state.staged[0][2]).toMatchObject({skippedOversizedIds:['2']})
  expect(f.state.staged[1][2]).toMatchObject({verifiedTotal:2})
  expect(onPage.mock.calls[0][0]).toMatchObject({stagedRows:1,skippedOversizedIds:['2']})
 })
 it('initializes orders by fixed creation cutoff independently of modification time',async()=>{
  const f=fixture()
  f.state.watermark=null
  f.source.page.mockResolvedValue({scope,rows:[{...row('1'),createdAt:'2026-11-16T00:01:00Z',modifiedAt:now},{...row('2'),modifiedAt:null}],totalCount:2,lastPage:true})
  const onPage=jest.fn()
  await f.engine.run(scope,'initialize',true,onPage)
  const query=f.source.page.mock.calls[0][1]
  expect(query).toMatchObject({byCreation:true,to:'2026-11-16T00:18:00.000000000Z'})
  expect(f.state.staged[0][2].mode).toBe('created')
  expect(f.state.watermark).toBe(query.to)
  expect(onPage).toHaveBeenCalledWith({pageNo:1,pageRows:2,stagedRows:2,totalCount:2,fetchMs:expect.any(Number),stageMs:expect.any(Number)})
 })
 it.each(['timestamp_total_changed','timestamp_duplicate_source'])('preserves the creation watermark on %s',async code=>{
  const f=fixture()
  f.state.watermark=null
  f.source.page.mockResolvedValueOnce({scope,rows:[row('1'),row('2')],totalCount:3,lastPage:false})
  f.source.page.mockResolvedValueOnce({scope,rows:[row('2')],totalCount:code==='timestamp_total_changed'?4:3,lastPage:true})
  await expect(f.engine.run(scope,'initialize',true)).rejects.toThrow(code)
  expect(f.state.watermark).toBeNull()
  expect(f.state.committed).toBe(false)
 })
 it('uses one fixed local cutoff, marks eventual publication pending and never deletes missing IDs',async()=>{
  const f=fixture();const result=await f.engine.run(scope,'incremental')
  expect(f.state.watermark).toBe('2026-11-16T00:18:00.000000000Z')
  expect(f.state.calls[0].from).toBe('2026-11-15T23:50:00.000000000Z')
  expect(f.state.deleted).toEqual([]);expect(result.clockBasis).toBe('local_capture_time');expect(result.publicationPending).toBe(true)
 })
 it('persists verified connection identity basis without converting it into a source scope proof',async()=>{
  const f=fixture(),identityBasis={tenantId:'t',userId:'original-user',companyId:'100000',basis:'kingdee_get_connection_context',scopeProof:false}
  Object.assign(f.source,{captureIdentityBasis:()=>identityBasis})
  await f.engine.run(scope,'incremental')
  expect(f.state.meta.identityBasis).toEqual(identityBasis);expect(f.state.meta.sourceScopeProof).toBe(false)
 })
 it('persists page numbers and keeps cutoff across same-time bigint IDs',async()=>{
  const f=fixture();f.source.page.mockImplementation(async(_s,q)=>({scope,rows:q.pageNo===1?[row('9007199254740993'),row('9007199254740994')]:[row('9007199254740995')],totalCount:3,lastPage:q.pageNo===2}))
  await f.engine.run(scope,'incremental');expect(f.state.staged.map((x:any)=>x[2].pageNo)).toEqual([1,2])
  expect(f.state.staged[0][2].to).toBe(f.state.staged[1][2].to)
 })
 it.each(['duplicate','count_change','short_page','out_of_window','transport','commit'])('does not advance W after %s',async kind=>{
  const f=fixture()
  f.source.page.mockImplementation(async(_s,q)=>{
   if(kind==='transport')throw Error('network')
   return {scope,rows:kind==='short_page'?[row('1')]:kind==='out_of_window'?[{...row('1'),modifiedAt:now}]:q.pageNo===1?[row('1'),row('2')]:[row('2')],totalCount:kind==='count_change'&&q.pageNo===2?4:3,lastPage:q.pageNo===2}
  })
  if(kind==='commit'){f.source.page.mockImplementation(async()=>({scope,rows:[],totalCount:0,lastPage:true}));f.session.commit=async()=>{throw Error('transaction rollback')}}
  await expect(f.engine.run(scope,'incremental')).rejects.toThrow();expect(f.state.watermark).toBe(old);expect(f.state.failed).toBe(true);expect(f.state.committed).toBe(false)
 })
 it('requires periodic full compensation but never schedules it automatically',async()=>{
  const f=fixture();f.state.fullAt='2026-11-14T00:00:00Z'
  await expect(f.engine.run(scope,'incremental')).rejects.toThrow('timestamp_full_compensation_required');expect(f.source.page).not.toHaveBeenCalled()
  await f.engine.run(scope,'reconcile');expect(f.state.calls[0].from).toBe('1970-01-01T00:00:00Z');expect(f.state.deleted).toEqual([])
 })
 it.each(['unordered','empty_with_total','last_page_early','last_page_late','total_smaller_than_rows'])('rejects %s without advancing W',async kind=>{
  const f=fixture()
  f.source.page.mockImplementation(async()=>({scope,rows:kind==='empty_with_total'?[]:kind==='last_page_late'?[row('1')]:kind==='unordered'?[{...row('2'),modifiedAt:'2026-11-16T00:00:01Z'},row('1')]:[row('1'),row('2')],totalCount:kind==='last_page_early'||kind==='empty_with_total'?3:kind==='total_smaller_than_rows'||kind==='last_page_late'?1:2,lastPage:kind!=='last_page_late'}))
  await expect(f.engine.run(scope,'incremental')).rejects.toThrow(kind==='unordered'?'timestamp_cursor_not_monotonic':'timestamp_page_incomplete');expect(f.state.watermark).toBe(old);expect(f.state.committed).toBe(false)
 })
 it('initializes from epoch and requires initialization before incremental',async()=>{
  const f=fixture();f.state.watermark=null
  await expect(f.engine.run(scope,'incremental')).rejects.toThrow('timestamp_initialization_required')
  await f.engine.run(scope,'initialize');expect(f.state.calls[0].from).toBe('1970-01-01T00:00:00Z')
 })
})
it('accepts IDs in any order inside a second because the native API truncates source modification precision',async()=>{
 const f=fixture();f.source.page.mockResolvedValue({scope,rows:[row('2'),row('1')],totalCount:2,lastPage:true})
 const result=await f.engine.run(scope,'incremental')
 expect(result).toMatchObject({consistency:'eventual',sameTimestampIdOrderVerified:false})
})

it('keeps committed segments and accepts a selected ID modified after the cutoff',async()=>{
 const f=fixture()
 const source={...f.source,selectsById:true,ordering:'id' as const}
 const engine=new TimestampPagedSync({exclusive:async(_scope:any,run:any)=>run(f.session)} as any,source,()=> '2026-11-16T04:30:00Z',undefined,true)
 f.source.page.mockResolvedValueOnce({scope,rows:[{...row('1'),modifiedAt:'2026-11-16T04:40:00Z'}],totalCount:1,lastPage:true})
 f.source.page.mockRejectedValueOnce(Error('timestamp_directory_response_too_large'))
 f.source.page.mockResolvedValueOnce({scope,rows:[],totalCount:0,lastPage:true})
 f.source.page.mockRejectedValueOnce(Error('timestamp_source_rejected'))
 await expect(engine.run(scope,'incremental')).rejects.toThrow('timestamp_source_rejected')
 expect(f.source.page.mock.calls.map(([,query])=>query.to)).toEqual(
  ['02:00','04:00','03:00','04:28'].map(time=>'2026-11-16T'+time+':00.000000000Z'))
 expect(f.state.watermark).toBe('2026-11-16T03:00:00.000000000Z')
})

it('hands an initialized creation cutoff to scheduled modification sync with overlap',async()=>{
 const f=fixture()
 f.state.watermark=null
 const engine=new TimestampPagedSync({exclusive:async(_scope:any,run:any)=>run(f.session)} as any,
  {...f.source,selectsById:true},()=>clock,undefined,true)
 let clock=now
 await engine.run(scope,'initialize',true)
 expect(f.state.watermark).toBe('2026-11-16T00:18:00.000000000Z')
 clock='2026-11-16T00:50:00Z'
 f.state.fullAt=null
 await engine.run(scope,'incremental')
 expect(f.state.calls[1]).toMatchObject({from:'2026-11-16T00:08:00.000000000Z',to:'2026-11-16T00:48:00.000000000Z'})
 expect(f.state.calls[1]).not.toHaveProperty('byCreation')
})

it('replays completed staging before making another source request',async()=>{
 const f=fixture()
 const replayComplete=jest.fn(async()=>({state:'applied',rows:2,replayed:true}))
 const session={...f.session,replayComplete}
 const engine=new TimestampPagedSync({exclusive:async(_scope:any,run:any)=>run(session)} as any,f.source,()=>now,undefined,true)
 await expect(engine.run(scope,'incremental')).resolves.toMatchObject({rows:2,replayed:true})
 expect(replayComplete).toHaveBeenCalledWith('incremental',old)
 expect(f.source.page).not.toHaveBeenCalled()
})

it('starts at most the next request while committing the current staging page',async()=>{
 const f=fixture()
 const stage=jest.fn(async()=>{expect(f.source.page).toHaveBeenCalledTimes(2)})
 f.source.page.mockResolvedValueOnce({scope,rows:[row('1'),row('2')],totalCount:3,lastPage:false})
 f.source.page.mockResolvedValueOnce({scope,rows:[row('3')],totalCount:3,lastPage:true})
 const engine=new TimestampPagedSync({exclusive:async(_scope:any,run:any)=>run({...f.session,stage})} as any,
  f.source,()=>now,{overlapSeconds:600,safetyLagSeconds:120,pageSize:2,maxPages:1000,fullCompensationSeconds:86400},true)
 await expect(engine.run(scope,'incremental')).resolves.toMatchObject({rows:3,pages:2})
 expect(stage).toHaveBeenCalledTimes(2)
})
it('commits a newly created record with no modification timestamp under dual directory selection',async()=>{
 const f=fixture();Object.assign(f.source,{selectsById:true,selectsCreationAndModification:true,ordering:'id'})
 f.source.page.mockResolvedValue({scope,rows:[{...row('1'),createdAt:'2026-11-16T00:02:00Z',modifiedAt:null}],totalCount:1,lastPage:true})
 await f.engine.run(scope,'incremental')
 expect(f.state.committed).toBe(true)
 expect(f.state.meta.selectionTime).toBe('created_or_modified')
})
