import test from 'node:test'
import assert from 'node:assert/strict'
import {dispatchCompensationIds,compensateDispatches} from './workbench-dispatch-compensation.mjs'
const config={FOP_REPLICA_TENANT_ID:'hyperzone',FOP_REPLICA_COMPANY_ID:'100000',FOP_REPLICA_ORG_NUMBER:'hyperzone'}
const now=()=>new Date('2026-12-05T10:00:00Z')
function setup(state={}){const writes=[];const db={query:async(sql,p)=>{if(sql.startsWith('SELECT metadata'))return[{metadata:{dispatchCompensation:state}}];if(sql.startsWith('SELECT source_id'))return[];writes.push(JSON.parse(p[1]));return[]}};return{db,writes}}
const response=ids=>({report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data:{pageNo:1,pageSize:100,lastPage:true,totalCount:ids.length,rows:ids.map(id=>({id,org_id:'100000',org_number:'hyperzone',hzkj_order_no:'TO1',hzkj_actual_freight:null,hzkj_actual_freight_time:null,hzkj_textfield1:null,billstatus:'C'}))}})})
test('selects directory gaps, empty relations and unsettled freight only',()=>{assert.deepEqual(dispatchCompensationIds(['1','2','3','4'],[{id:'1',parent:'TO1',confirmed:'2026-11-01',amount:'1'},{id:'2',parent:'TO2',confirmed:null,amount:'0'},{id:'3',parent:'',confirmed:'2026-11-01',amount:'1'}]),['2','3','4'])})
test('resumes a bounded batch and advances only after publication',async()=>{const{db,writes}=setup({ids:['1','2','3'],offset:1});const published=[];const r=await compensateDispatches({config,db,batchId:'b',now,limit:1,query:async p=>response(p.ids),publish:async rows=>published.push(...rows)});assert.equal(r.processed,1);assert.equal(r.remaining,1);assert.equal(published[0].id,'2');assert.equal(writes.at(-1).offset,2)})
test('duplicate or incomplete detail response retains offset and backs off',async()=>{const{db,writes}=setup({ids:['1','2'],offset:0});const r=await compensateDispatches({config,db,batchId:'b',now,query:async()=>response(['1','1']),publish:async()=>assert.fail('must not publish')});assert.equal(r.status,'failed');assert.equal(writes.at(-1).offset,0);assert.equal(writes.at(-1).nextAttemptAt,'2026-12-05T10:30:00.000Z')})
test('completed cycle waits 24 hours; publication failure never marks success',async()=>{const a=setup({ids:[],nextCycleAt:'2026-12-06T10:00:00Z'});const r=await compensateDispatches({config,...a,batchId:'b',now,query:async()=>assert.fail('not due')});assert.equal(r.status,'not_due');const b=setup({ids:['1'],offset:0});await compensateDispatches({config,...b,batchId:'b',now,query:async()=>response(['1']),publish:async()=>{throw Error('db_failed')}});assert.equal(b.writes.at(-1).offset,0)})
test('authentication failure stops source access and preserves durable retry state',async()=>{const a=setup({ids:['1'],offset:0});await assert.rejects(compensateDispatches({config,...a,batchId:'b',now,query:async()=>{throw Error('timestamp_source_unauthorized')}}),/unauthorized/);assert.equal(a.writes.at(-1).offset,0)})
test('quarantined relations retain retry IDs without blocking later batches',async()=>{
 const a=setup({ids:['1','2'],offset:0});const r=await compensateDispatches({config,...a,batchId:'b',now,limit:1,query:async p=>response(p.ids),publish:async()=>({available:true,blocked:[{entityCode:'hzkj_deliver_bill',sourceId:'1'}]})})
 assert.equal(r.remaining,1);assert.equal(r.pendingProjection,1);assert.deepEqual(a.writes.at(-1).pendingProjectionIds,['1']);assert.equal(a.writes.at(-1).offset,1)
 const b=setup({ids:['1'],offset:0,pendingProjectionIds:['1']});await compensateDispatches({config,...b,batchId:'b',now,query:async p=>response(p.ids),publish:async()=>({available:true,blocked:[]})});assert.deepEqual(b.writes.at(-1).pendingProjectionIds,[])
})
const directory=ids=>({report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data:{orgNumber:'hyperzone',billType:'shipment',total:String(ids.length),ids}})})
test('reconciles a stale persisted ID against the current directory and resumes without deleting local records',async()=>{
 const a=setup({ids:['1','2','3'],offset:0});const published=[],calls=[]
 const r=await compensateDispatches({config,...a,batchId:'b',now,query:async p=>{calls.push(p);return p.operation==='bill-ids'?directory(['1','3']):response(p.ids.filter(id=>id!=='2'))},publish:async rows=>published.push(...rows)})
 assert.equal(r.status,'succeeded');assert.equal(r.processed,2);assert.deepEqual(published.map(r=>r.id),['1','3']);assert.equal(a.writes.at(-1).directoryRetiredCount,1);assert.equal(calls.length,2)
})
test('keeps rejecting incomplete details when the fresh directory still contains the missing ID',async()=>{
 const a=setup({ids:['1','2'],offset:0});const r=await compensateDispatches({config,...a,batchId:'b',now,query:async p=>p.operation==='bill-ids'?directory(['1','2']):response(['1']),publish:async()=>assert.fail('must not publish')})
 assert.equal(r.status,'failed');assert.equal(r.error,'catalog_id_batch_incomplete');assert.equal(a.writes.at(-1).offset,0);assert.deepEqual(a.writes.at(-1).ids,['1','2'])
})
test('a missing-only request can finish after directory confirmation',async()=>{
 const a=setup({ids:['2'],offset:0});const r=await compensateDispatches({config,...a,batchId:'b',now,query:async p=>p.operation==='bill-ids'?directory([]):response([]),publish:async()=>assert.fail('no documents')})
 assert.equal(r.status,'succeeded');assert.equal(r.remaining,0);assert.equal(a.writes.at(-1).directoryRetiredCount,1)
})
test('manual retry bypasses local compensation backoff while automatic calls retain it',async()=>{
 const state={ids:['1'],offset:0,nextAttemptAt:'2026-12-05T11:00:00Z'}
 const automatic=await compensateDispatches({config,...setup(state),batchId:'b',now,query:async()=>assert.fail('automatic backoff'),publish:async()=>{}});assert.equal(automatic.status,'backoff')
 const manual=await compensateDispatches({config,...setup({...state}),batchId:'b',now,manual:true,query:async p=>response(p.ids),publish:async()=>{}});assert.equal(manual.status,'succeeded');assert.equal(manual.processed,1)
})

test('explicit notFoundIds require exact coverage and fresh directory confirmation',async()=>{
 for(const [change,ok] of [[{complete:true,notFoundIds:['2']},true],[{complete:false},false],[{notFoundIds:['2']},false],[{complete:true,notFoundIds:['1']},false],[{complete:true,notFoundIds:['2','2']},false],[{lastPage:false},false],[{totalCount:2},false]]){
  const a=setup({ids:['1','2'],offset:0}),published=[]
  const body=JSON.parse(response(['1']).raw)
  Object.assign(body.data,change)
  const result=await compensateDispatches({config,...a,batchId:'b',now,query:async p=>p.operation==='bill-ids'?directory(['1']):{report:{success:true},raw:JSON.stringify(body)},publish:async rows=>published.push(...rows)})
  assert.equal(result.status,ok?'succeeded':'failed')
  assert.equal(published.length,ok?1:0)
  if(!ok)assert.deepEqual(a.writes.at(-1).ids,['1','2'])
 }
})
