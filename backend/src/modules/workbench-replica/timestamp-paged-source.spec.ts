import { TimestampPagedSource, type TimestampPagedProfile } from './timestamp-paged-source'
import { TimestampPagedSync } from './timestamp-paged-sync'
const scope={batchId:'b',tenantId:'t',companyId:'100000',entityCode:'hzkj_alloc_bill'}
const profile:TimestampPagedProfile={version:2,protocol:'ordinary_modified_pages',packageVersion:'2026-11-16',tenantId:'t',companyId:'100000',orgNumber:'hyperzone.test',entityCode:'hzkj_alloc_bill',useBillIds:false,readOnly:true,acknowledgeEventualConsistency:true}
const q={from:'2026-11-16T00:00:00Z',to:'2026-11-16T00:10:00Z',pageNo:1,pageSize:100}
function fixture(){
 const body:any={status:true,errorCode:'0',data:{pageNo:1,pageSize:100,totalCount:1,lastPage:true,filter:'org in (100000) and modifytime >= 1',rows:[{id:'9007199254740993',createtime:'2026-11-16 08:00:00',modifytime:'2026-11-16 08:01:00',hzkj_alloc_entry:[]}]}}
 const transport=jest.fn(async()=>({report:{success:true},rows:body.data.rows,raw:JSON.stringify(body)}))
 return {body,transport,source:new TimestampPagedSource(profile,()=>false,transport)}
}
describe('2026-11-16 ordinary query source',()=>{
 it('binds an explicitly configured production company and rejects a test-company response',async()=>{
  const f=fixture(),p={...profile,tenantId:'production',companyId:'200001',orgNumber:'prod-org'},s={...scope,tenantId:p.tenantId,companyId:p.companyId}
  const source=new TimestampPagedSource(p,()=>false,f.transport)
  await expect(source.page(s,q)).rejects.toThrow('timestamp_response_scope_invalid')
  f.body.data.filter="org in (200001) AND org.number = 'prod-org'"
  await expect(source.page(s,q)).resolves.toMatchObject({totalCount:1})
  expect(f.transport).toHaveBeenLastCalledWith(expect.objectContaining({orgNumber:'prod-org'}))
 })
 it.each(['hzkj_alloc_bill','hzkj_deliver_bill','hzkj_deliver_order'])('accepts the observed native filter grammar for %s',async entityCode=>{
  const f=fixture(),entries={hzkj_orders:'hzkj_alloc_entry',hzkj_alloc_bill:'hzkj_alloc_entry',hzkj_deliver_bill:'hzkj_logisticstrackentry',hzkj_deliver_order:'entryentity'}
  f.body.data.rows[0][entries[entityCode as keyof typeof entries]]=[]
  f.body.data.filter=`[org in (100000) AND 1 = 1 AND org.number = 'hyperzone.test'${entityCode==='hzkj_orders'?" AND hzkj_billtype.number = 'hzkj_orders_BT'":''} AND modifytime >= '2026-11-01 00:00:00' AND modifytime < '2026-11-18 00:00:00']`
  await expect(new TimestampPagedSource({...profile,entityCode},()=>false,f.transport).page({...scope,entityCode},q)).resolves.toMatchObject({totalCount:1})
 })
 it.each([
  'NOT org in (100000)', 'not (org in (100000))', 'org NOT in (100000)',
  'org in (100000) OR org in (200000)', 'org in (200000)', 'org in (100000, 200000)',
  "hzkj_billtype.number = 'org in (100000)'", "'org in (100000)' = 'org in (100000)'",
  "hzkj_billtype.number = 'x'' AND org in (100000)'", 'org in (100000) AND org = 200000',
  'org <> 100000', 'org in (100000) AND NOT modifytime >= 1',
  "org in (100000) AND org.number = 'another-company'", 'org in (100000) /* comment */',
 ])('rejects unproven company scope even on zero rows without moving W: %s',async filter=>{
  const f=fixture();Object.assign(f.body.data,{filter,rows:[],totalCount:0})
  const old=q.from,state={watermark:old}
  const session={checkpoint:async()=>state.watermark,lastFullCapture:async()=>old,start:async()=> 'r',stage:jest.fn(),fail:jest.fn(),commit:jest.fn(async(_r,to)=>{state.watermark=to})}
  const engine=new TimestampPagedSync({exclusive:async(_s:any,fn:any)=>fn(session)} as any,f.source,()=> '2026-11-16T00:20:00Z')
  await expect(engine.run(scope,'incremental')).rejects.toThrow('timestamp_response_scope_invalid')
  expect(state.watermark).toBe(old);expect(session.stage).not.toHaveBeenCalled();expect(session.commit).not.toHaveBeenCalled();expect(session.fail).toHaveBeenCalledWith('r','timestamp_response_scope_invalid')
 })
 it.each(['((org = 100000) AND (modifytime >= 1))', "[org.id in ('100000') AND modifytime < '2026-11-18 00:00:00']"])('accepts explicit positive company conjunctions: %s',async filter=>{
  const f=fixture();f.body.data.filter=filter
  await expect(f.source.page(scope,q)).resolves.toMatchObject({totalCount:1})
 })
 it.each([['hzkj_alloc_bill','allocation','hzkj_alloc_entry'],['hzkj_deliver_bill','dispatch','hzkj_logisticstrackentry'],['hzkj_deliver_order','delivery-notice','entryentity']])('maps %s to its documented route and own entries',async(entityCode,operation,entries)=>{
  const f=fixture();f.body.data.rows[0][entries]=[];f.body.data.rows[0].org_id='100000'
  const source=new TimestampPagedSource({...profile,entityCode},()=>false,f.transport)
  await source.page({...scope,entityCode},q)
  expect(f.transport).toHaveBeenCalledWith(expect.objectContaining({operation,startModifytime:'2026-11-16 08:00:00',endModifytime:'2026-11-16 08:10:00'}))
 })
 it('sends explicit published parameter names with UTC+8 seconds and preserves source values',async()=>{
  const f=fixture(),result=await f.source.page(scope,q)
  expect(f.transport).toHaveBeenCalledWith({operation:'allocation',orgNumber:'hyperzone.test',startModifytime:'2026-11-16 08:00:00',endModifytime:'2026-11-16 08:10:00',pageNo:1,pageSize:100,saveResponse:true})
  expect(result.rows[0].modifiedAt).toBe('2026-11-16T08:01:00+08:00');expect(result.rows[0].raw).toEqual(f.body.data.rows[0])
 })
 it.each(['scope','empty_filter','or_scope','row_company','id','entries','time','page','total','last_flag'])('rejects malformed %s before staging',async kind=>{
  const f=fixture(),raw=f.body.data.rows[0]
  if(kind==='scope')f.body.data.filter='org in (100001)'
  if(kind==='empty_filter')f.body.data.filter=''
  if(kind==='or_scope')f.body.data.filter='org in (100000) or org in (100001)'
  if(kind==='row_company')raw.org_id='100001'
  if(kind==='id')raw.id=9007199254740992
  if(kind==='entries')delete raw.hzkj_alloc_entry
  if(kind==='time')raw.modifytime='invalid'
  if(kind==='page')f.body.data.pageNo=2
  if(kind==='total')f.body.data.totalCount=-1
  if(kind==='last_flag')f.body.data.lastPage='true'
  await expect(f.source.page(scope,q)).rejects.toThrow()
 })
 it('respects pause, unsupported entities and explicit consistency acknowledgement before transport',async()=>{
  const f=fixture()
  for(const [p,paused] of [[profile,true],[{...profile,entityCode:'hzkj_purorderbill'},false],[{...profile,acknowledgeEventualConsistency:false},false]] as const){
   await expect(new TimestampPagedSource(p,()=>paused,f.transport).page(scope,q)).rejects.toThrow()
  }
  expect(f.transport).not.toHaveBeenCalled()
 })
 it('does not round a fractional checkpoint into a different upstream window',async()=>{
  await expect(fixture().source.page(scope,{...q,to:'2026-11-16T00:10:00.001Z'})).rejects.toThrow('timestamp_window_precision')
 })
})
it('preserves native explicit null entry collections for projection instead of aborting the whole capture',async()=>{
 const f=fixture();f.body.data.rows[0].hzkj_alloc_entry=null
 expect((await f.source.page(scope,q)).rows[0].raw.hzkj_alloc_entry).toBeNull()
})

describe('2026-11-25 fulfillment ID directory',()=>{
 const s={...scope,entityCode:'hzkj_orders'},p={...profile,entityCode:'hzkj_orders'}
 function setup(){
  const directory:any={tenantId:'t',organizationId:'100000',orgNumber:'hyperzone.test',formId:'hzkj_orders',total:'2',ids:['11','22']}
  const rows:any[]=[{id:'22',modifytime:'2026-11-16 08:01:00',hzkj_orders_billentry:[]},{id:'11',modifytime:'2026-11-16 08:02:00',hzkj_orders_billentry:[]}]
  const transport=jest.fn(async(args:any)=>({report:{success:true},rows,raw:JSON.stringify({status:true,errorCode:'0',data:args.operation==='fulfillment-ids'?directory:{pageNo:1,pageSize:100,totalCount:rows.length,lastPage:true,rows}})}))
  return {directory,rows,transport,source:new TimestampPagedSource(p,()=>false,transport)}
 }
 it('queries exact directory IDs and sorts by ID rather than modification time',async()=>{
  const f=setup(),result=await f.source.page(s,q)
  expect(result.rows.map(x=>x.id)).toEqual(['11','22']);expect(f.source.ordering).toBe('id')
  expect(f.transport).toHaveBeenLastCalledWith(expect.objectContaining({operation:'order-list',ids:['11','22']}))
  expect(f.transport.mock.calls[1][0]).not.toHaveProperty('startModifytime')
 })
 it.each(['scope','duplicate','missing'])('rejects %s before publishing',async type=>{
  const f=setup();if(type==='scope')f.directory.organizationId='200000';if(type==='duplicate')f.directory.ids=['11','11'];if(type==='missing')f.rows.pop()
  await expect(f.source.page(s,q)).rejects.toThrow()
 })
 it('handles empty directory without an unbounded query',async()=>{
  const f=setup();f.directory.ids=[];f.directory.total='0'
  await expect(f.source.page(s,q)).resolves.toMatchObject({rows:[],totalCount:0,lastPage:true});expect(f.transport).toHaveBeenCalledTimes(1)
 })
})

it('loads shipment IDs once, keeps required time bounds and rejects missing details',async()=>{
 const f=fixture(),profileWithIds={...profile,entityCode:'hzkj_deliver_bill',useBillIds:undefined}
 const scoped={...scope,entityCode:profileWithIds.entityCode},id='9007199254740993'
 const envelope=(data:object)=>({report:{success:true},rows:[],raw:JSON.stringify({status:true,errorCode:'0',data})})
 const transport=jest.fn(async(_params:Record<string,unknown>)=>envelope({}))
 transport.mockResolvedValueOnce(envelope({orgNumber:'hyperzone.test',billType:'shipment',total:'1',ids:[id]}))
 transport.mockResolvedValueOnce(envelope({pageNo:1,pageSize:100,totalCount:0,lastPage:true,rows:[]}))
 await expect(new TimestampPagedSource(profileWithIds,()=>false,transport).page(scoped,q)).rejects.toThrow('timestamp_id_batch_incomplete')
 expect(transport.mock.calls[0][0]).toMatchObject({operation:'bill-ids',billType:'shipment'})
 expect(transport.mock.calls[1][0]).toMatchObject({operation:'dispatch',ids:[id],pageNo:1,
  startModifytime:'2026-11-16 08:00:00',endModifytime:'2026-11-16 08:10:00'})
})

it('splits only the oversized detail batch and keeps the directory order',async()=>{
 const s={...scope,entityCode:'hzkj_orders'},p={...profile,entityCode:'hzkj_orders'}
 const envelope=(data:object)=>({report:{success:true},rows:[],raw:JSON.stringify({status:true,errorCode:'0',data})})
 const transport=jest.fn(async(args:Record<string,unknown>)=>{
  if(args.operation==='fulfillment-ids')return envelope({tenantId:s.tenantId,organizationId:s.companyId,orgNumber:p.orgNumber,formId:'hzkj_orders',total:'2',ids:['11','22']})
  const ids=args.ids as string[]
  if(ids.length===2)return {report:{success:false,errorCategory:'response-too-large'},rows:[],raw:null}
  return envelope({pageNo:1,pageSize:args.pageSize,totalCount:1,lastPage:true,rows:[{id:ids[0],modifytime:'2026-11-16 08:12:00',hzkj_orders_billentry:[]}]})
 })
 const result=await new TimestampPagedSource(p,()=>false,transport).page(s,q)
 expect(result.rows.map(row=>row.id)).toEqual(['11','22'])
 expect(transport.mock.calls.map(([args])=>args.ids)).toEqual([undefined,['11','22'],['11'],['22']])
})

it('skips a single oversized purchase and omits its detail request on later captures',async()=>{
 const s={...scope,entityCode:'hzkj_purorderbill'},p={...profile,entityCode:s.entityCode,useBillIds:true as const}
 const envelope=(data:object)=>({report:{success:true},rows:[],raw:JSON.stringify({status:true,errorCode:'0',data})})
 const transport=jest.fn(async(args:Record<string,unknown>)=>{
  if(args.operation==='bill-ids')return envelope({orgNumber:p.orgNumber,billType:'purchase',total:'3',ids:['11','22','33']})
  const ids=args.ids as string[]
  if(ids.includes('22'))return {report:{success:false,errorCategory:'response-too-large'},rows:[],raw:null}
  return envelope({pageNo:1,pageSize:args.pageSize,totalCount:ids.length,lastPage:true,rows:ids.map(id=>({id,modifytime:'2026-11-16 08:03:00',hzkj_billentry:[]}))})
 })
 const source=new TimestampPagedSource(p,()=>false,transport)
 const first=await source.page(s,q)
 expect(first.rows.map(row=>row.id)).toEqual(['11','33'])
 expect(first).toMatchObject({totalCount:3,skippedOversizedIds:['22'],lastPage:true})
 transport.mockClear()
 expect(await source.page(s,{...q,deferredPurchaseIds:new Set(['22'])})).toEqual(first)
 expect(transport.mock.calls.map(([args])=>args.ids)).toEqual([undefined,['11','33']])
})

it('selects initial bill IDs by creation time and accepts a later modification',async()=>{
 const f=fixture(), id=f.body.data.rows[0].id
 f.body.data.rows[0].modifytime='2026-11-16 08:12:00'
 const transport=jest.fn(async(_args:Record<string,unknown>)=>({report:{success:true},rows:[],raw:JSON.stringify(f.body)}))
 transport.mockResolvedValueOnce({report:{success:true},rows:[],raw:JSON.stringify({
  data:{orgNumber:profile.orgNumber,billType:'allocation',total:'1',ids:[id]},
 })})
 const source=new TimestampPagedSource({...profile,useBillIds:true},()=>false,transport)
 const result=await source.page(scope,{...q,byCreation:true})
 expect(result.rows.map(row=>row.id)).toEqual([id])
 expect(transport.mock.calls[0][0]).toEqual({operation:'bill-ids',billType:'allocation',orgNumber:profile.orgNumber,
  startCreatetime:'2026-11-16 08:00:00',endCreatetime:'2026-11-16 08:10:00',saveResponse:true})
 expect(transport.mock.calls[1][0]).not.toHaveProperty('startModifytime')
})

it('accepts the authenticated organization number while still requiring its matching ID',async()=>{
 const f=fixture()
 const source=new TimestampPagedSource(profile,()=>false,f.transport,{organizationNumber:'hyperzone'})
 f.body.data.filter="org in (100000) AND org.number = 'hyperzone' AND createtime < '2026-11-29 00:00:00'"
 await expect(source.page(scope,q)).resolves.toMatchObject({totalCount:1})
 f.body.data.filter="org in (200000) AND org.number = 'hyperzone'"
 await expect(source.page(scope,q)).rejects.toThrow('timestamp_response_scope_invalid')
})

it('allows time alternatives only when each possible result is scoped to the company',async()=>{
 const f=fixture()
 f.body.data.filter="[org in (100000) AND (modifytime >= '2026-11-01' OR createtime >= '2026-11-01')]"
 await expect(f.source.page(scope,q)).resolves.toMatchObject({totalCount:1})
 f.body.data.filter="[org in (100000) AND modifytime >= '2026-11-01' OR createtime >= '2026-11-01']"
 await expect(f.source.page(scope,q)).rejects.toThrow('timestamp_response_scope_invalid')
})

it('unions creation and modification directories before fetching details, including null modified time',async()=>{
 const s={...scope,entityCode:'hzkj_orders'},p={...profile,entityCode:'hzkj_orders',includeCreated:true}
 const envelope=(data:object)=>({report:{success:true},rows:[],raw:JSON.stringify({status:true,errorCode:'0',data})})
 const transport=jest.fn(async(args:Record<string,unknown>)=>{
  if(args.operation==='fulfillment-ids')return envelope({tenantId:s.tenantId,organizationId:s.companyId,orgNumber:p.orgNumber,formId:s.entityCode,total:'1',ids:['11']})
  if(args.operation==='bill-ids')return envelope({orgNumber:p.orgNumber,billType:'platformOrder',total:'2',ids:['11','22']})
  return envelope({pageNo:1,pageSize:100,totalCount:2,lastPage:true,rows:[
   {id:'11',modifytime:'2026-11-16 08:02:00',hzkj_orders_billentry:[]},
   {id:'22',createtime:'2026-11-16 08:03:00',modifytime:null,hzkj_orders_billentry:[]}]})
 })
 const result=await new TimestampPagedSource(p,()=>false,transport).page(s,q)
 expect(result.rows.map(x=>x.id)).toEqual(['11','22'])
 expect(transport.mock.calls[1][0]).toMatchObject({operation:'bill-ids',billType:'platformOrder',startCreatetime:'2026-11-16 08:00:00',endCreatetime:'2026-11-16 08:10:00'})
 expect(transport.mock.calls[2][0]).toMatchObject({ids:['11','22']})
})
