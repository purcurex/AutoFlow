import test from 'node:test'
import assert from 'node:assert/strict'
import {refreshRelations} from './workbench-automatic-relations.mjs'
const task={batch_id:'b',root_kind:'fulfillment',root_id:'1',root_number:'TO1',requested_version:'2',published_version:'1'}
function response(billNos=['TO1'],complete=true){
 const details=billNos.map(billNo=>({billNo,success:true,data:{billId:billNo.slice(2),billNo,entity:'hzkj_orders',billType:'platformOrder',level:'BILL',complete}})).reverse()
 return {report:{success:true},data:{details,totalCount:details.length,successCount:details.length,failureCount:0}}
}
function fixture(current=task){const writes=[];let first=true;const db={query:async(sql,p)=>{if(sql.includes("metadata->'relationRefreshCircuit'"))return [{circuit:null}];if(sql.startsWith('SELECT *')){if(first){first=false;return [task]}return [current]}if(sql.startsWith('SELECT id'))return[{id:'b'}];if(sql.startsWith('SELECT count'))return[{count:1}];writes.push([sql,p]);return[]},transaction:async fn=>fn(db)};return {db,writes}}
test('publishes complete response atomically, replacing the root snapshot',async()=>{const {db,writes}=fixture();const r=await refreshRelations({db,batchId:'b',query:async()=>(response()),normalize:r=>r});assert.equal(r.published,1);assert.ok(writes.some(([s])=>s.includes('published_version=requested_version')))})
test('partial response preserves the previous graph and schedules retry',async()=>{const {db,writes}=fixture();const r=await refreshRelations({db,batchId:'b',query:async()=>(response(['TO1'],false)),normalize:r=>r});assert.equal(r.incomplete,1);assert.ok(writes.every(([s])=>!s.includes('INSERT INTO hz_fop_collected_entities')));assert.ok(writes.some(([s])=>s.includes('attempts=attempts+1')))})
test('concurrent source changes prevent stale completion',async()=>{const {db,writes}=fixture({...task,requested_version:'3'});const r=await refreshRelations({db,batchId:'b',query:async()=>(response()),normalize:r=>r});assert.equal(r.superseded,1);assert.equal(writes.length,0)})
test('failed queries never replace local relations',async()=>{const {db,writes}=fixture();const r=await refreshRelations({db,batchId:'b',query:async()=>({report:{success:false,errorCategory:'timeout'}}),normalize:r=>r});assert.equal(r.failed,1);assert.equal(writes.length,1)})
test('source-wide auth failure stops the batch after retaining a retry task',async()=>{const {db,writes}=fixture();await assert.rejects(refreshRelations({db,batchId:'b',query:async()=>{throw Error('timestamp_source_unauthorized')},normalize:r=>r}),/unauthorized/);assert.equal(writes.length,1)})
test('targeted repair limits relationship reads to the explicit order cohort',async()=>{
 let params;const db={query:async(sql,p)=>{if(sql.startsWith('SELECT *')){params=p;assert.match(sql,/root_number=ANY\(\$4::text\[\]\)/);return[]}return[{count:0}]}}
 await refreshRelations({db,batchId:'b',numbers:['TO1'],limit:1,query:async()=>assert.fail('no matching task'),normalize:x=>x});assert.deepEqual(params,['b',1,null,['TO1']])
})

function outageFixture(tasks=500){
 let circuit=null;const writes=[]
 const db={query:async(sql,p)=>{
  if(sql.includes("metadata->'relationRefreshCircuit'"))return [{circuit}]
  if(sql.includes("'{relationRefreshCircuit}'")){circuit=JSON.parse(p[1]);writes.push(sql);return []}
  if(sql.includes("metadata-'relationRefreshCircuit'")){circuit=null;return []}
  if(sql.includes('FOR UPDATE'))return [{...task,root_id:p[2],root_number:'TO'+p[2]}]
  if(sql.startsWith('SELECT id'))return [{id:'b'}]
  if(sql.startsWith('SELECT *'))return Array.from({length:tasks},(_,i)=>({...task,root_id:String(i+1),root_number:'TO'+(i+1)}))
  if(sql.startsWith('SELECT count'))return[{count:tasks}]
  writes.push(sql);return []
 }}
 db.transaction=async fn=>fn(db)
 return {db,writes,get circuit(){return circuit}}
}
test('unsubscribed relation endpoint stops at one request and persists cooldown across cycles',async()=>{
 const f=outageFixture(),now=()=>new Date('2026-12-08T12:00:00Z');let requests=0
 const query=async()=>{requests++;return {report:{success:false,errorCategory:'api-not-subscribed',httpStatus:519}}}
 const result=await refreshRelations({db:f.db,batchId:'b',query,normalize:x=>x,now})
 assert.equal(requests,1);assert.equal(result.blockedReason,'api-not-subscribed');assert.equal(f.circuit.nextAttemptAt,'2026-12-09T12:00:00.000Z')
 const again=await refreshRelations({db:f.db,batchId:'b',query,normalize:x=>x,now})
 assert.equal(requests,1);assert.equal(again.status,'backoff')
})
test('repeated business failures stop after three requests instead of exhausting the relation budget',async()=>{
 const f=outageFixture();let requests=0
 const result=await refreshRelations({db:f.db,batchId:'b',query:async()=>{requests++;return {report:{success:false,errorCategory:'business-error'}}},normalize:x=>x})
 assert.equal(requests,3);assert.equal(result.blockedReason,'business-error');assert.equal(result.pending,500)
})

test('cooldown expiry probes again and successful responses clear the circuit once',async()=>{
 const f=outageFixture(4);let instant=new Date('2026-12-08T12:00:00Z'),calls=0
 const now=()=>instant
 await refreshRelations({db:f.db,batchId:'b',now,query:async()=>({report:{success:false,errorCategory:'api-not-subscribed'}}),normalize:x=>x})
 instant=new Date('2026-12-09T12:00:01Z')
 const result=await refreshRelations({db:f.db,batchId:'b',now,query:async p=>{calls++;return response(p.billNos)},normalize:x=>x})
 assert.equal(calls,1);assert.equal(result.published,4);assert.equal(f.circuit,null)
})
test('interspersed individual failures do not trip the shared endpoint circuit',async()=>{
 const f=outageFixture(81);let calls=0
 const result=await refreshRelations({db:f.db,batchId:'b',query:async p=>++calls%2?{report:{success:false,errorCategory:'business-error'}}:response(p.billNos),normalize:x=>x})
 assert.equal(calls,5);assert.equal(result.published,40);assert.equal(f.circuit,null)
})

test('batch by 20, match unordered results and isolate failed, incomplete and mismatched roots',async()=>{
 const f=outageFixture(21),published=[]
 const result=await refreshRelations({db:f.db,batchId:'b',normalize:(raw,root)=>{assert.equal(raw.billId,root.id);return raw},
  onPublished:graph=>published.push(graph.billNo),query:async p=>{
   const r=response(p.billNos)
   if(p.billNos.length===20){
    const d=r.data.details
    d[0].success=false;r.data.failureCount++;r.data.successCount--
    d[1].data.complete=false
    d[2].data.billNo='wrong'
    d[3].data.entity='hzkj_stock_order_new'
   }
   return r
  }})
 assert.equal(result.requests,2);assert.equal(result.failed,4);assert.equal(result.incomplete,1)
 assert.deepEqual(published,[...Array.from({length:16},(_,i)=>'TO'+(i+1)),'TO21'])
})
test('old subscription cooldown does not block LinkApi, even when root changes number',async()=>{
 const f=fixture({...task,root_number:'TO9'}),base=f.db.query
 f.db.query=(s,p)=>s.includes("metadata->'relationRefreshCircuit'")?[{circuit:{error:'api-not-subscribed',nextAttemptAt:'2099-01-01'}}]:base(s,p)
 const result=await refreshRelations({db:f.db,batchId:'b',normalize:x=>x,query:async()=>response()})
 assert.equal(result.superseded,1);assert.equal(result.published,0)
})

test('a malformed local root cannot put valid orders into endpoint cooldown',async()=>{
 const f=outageFixture(2),base=f.db.query
 f.db.query=async(s,p)=>{
  const rows=await base(s,p)
  if(s.startsWith('SELECT *')&&!s.includes('FOR UPDATE'))rows[0].root_number='*'
  return rows
 }
 const result=await refreshRelations({db:f.db,batchId:'b',normalize:x=>x,query:async p=>{
  assert.deepEqual(p.billNos,['TO2'])
  return response(p.billNos)
 }})
 assert.equal(result.failed,1)
 assert.equal(result.published,1)
 assert.equal(f.circuit,null)
})

test('incomplete source records keep a safe code and never publish or log a private issue message',async()=>{
 const {db,writes}=fixture()
 const out=response(['TO1'],false)
 out.data.details[0].data.issues=[{code:'BILL_UNAVAILABLE',message:'private'}]
 await refreshRelations({db,batchId:'b',query:async()=>out,normalize:r=>r})
 assert.equal(writes.length,1)
 assert.equal(writes[0][1][3],'relation_response_incomplete:BILL_UNAVAILABLE')
})

test('DFF3 partial quantities publish the complete graph, oversized retries use BILL only',async()=>{
 const f=outageFixture(3),base=f.db.query,levels=[]
 f.db.query=async(s,p)=>{
  const rows=await base(s,p)
  if(s.startsWith('SELECT *')&&!s.includes('FOR UPDATE'))rows[1].last_error='response-too-large'
  return rows
 }
 const out=await refreshRelations({db:f.db,batchId:'b',level:'ENTRY',normalize:x=>x,query:async p=>{
  levels.push([p.level,p.billNos])
  const r=response(p.billNos)
  for(const item of r.data.details)Object.assign(item.data,{level:p.level,quantityComplete:false})
  return r
 }})
 assert.deepEqual(levels,[['ENTRY',['TO1','TO3']],['BILL',['TO2']]])
 assert.equal(out.published,3)
 assert.equal(out.quantityPartial,2)
 assert.equal(out.entryPublished,2)
 assert.equal(out.billPublished,1)
 assert.equal(out.failed,0)
})

test('time budget stops before the next DFF3 request and keeps the committed batch',async()=>{
 const f=outageFixture(41)
 let time=0
 const result=await refreshRelations({db:f.db,batchId:'b',deadlineMs:1000,now:()=>new Date(time),
  query:async({billNos})=>{time=1000;return response(billNos)},normalize:x=>x})
 assert.equal(result.requests,1)
 assert.equal(result.published,20)
 assert.equal(result.failed,0)
 assert.equal(result.blockedReason,'relation_time_budget')
})
