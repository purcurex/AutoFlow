import test from 'node:test'
import assert from 'node:assert/strict'
import {refreshRelations} from './workbench-automatic-relations.mjs'
const task={batch_id:'b',root_kind:'fulfillment',root_id:'1',root_number:'TO1',requested_version:'2',published_version:'1'}
function fixture(current=task){const writes=[];let first=true;const db={query:async(sql,p)=>{if(sql.includes("metadata->'relationRefreshCircuit'"))return [{circuit:null}];if(sql.startsWith('SELECT *')){if(first){first=false;return [task]}return [current]}if(sql.startsWith('SELECT id'))return[{id:'b'}];if(sql.startsWith('SELECT count'))return[{count:1}];writes.push([sql,p]);return[]},transaction:async fn=>fn(db)};return {db,writes}}
test('publishes complete response atomically, replacing the root snapshot',async()=>{const {db,writes}=fixture();const r=await refreshRelations({db,batchId:'b',query:async()=>({report:{success:true},raw:'{"data":{"complete":true}}'}),normalize:r=>r});assert.equal(r.published,1);assert.ok(writes.some(([s])=>s.includes('published_version=requested_version')))})
test('partial response preserves the previous graph and schedules retry',async()=>{const {db,writes}=fixture();const r=await refreshRelations({db,batchId:'b',query:async()=>({report:{success:true},raw:'{"data":{"complete":false}}'}),normalize:r=>r});assert.equal(r.incomplete,1);assert.ok(writes.every(([s])=>!s.includes('INSERT INTO hz_fop_collected_entities')));assert.ok(writes.some(([s])=>s.includes('attempts=attempts+1')))})
test('concurrent source changes prevent stale completion',async()=>{const {db,writes}=fixture({...task,requested_version:'3'});const r=await refreshRelations({db,batchId:'b',query:async()=>({report:{success:true},raw:'{"data":{"complete":true}}'}),normalize:r=>r});assert.equal(r.superseded,1);assert.equal(writes.length,0)})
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
  if(sql.includes('FOR UPDATE'))return [{...task,root_id:p[2]}]
  if(sql.startsWith('SELECT id'))return [{id:'b'}]
  if(sql.startsWith('SELECT *'))return Array.from({length:tasks},(_,i)=>({...task,root_id:String(i+1)}))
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
test('repeated business failures stop after three roots instead of exhausting the relation budget',async()=>{
 const f=outageFixture();let requests=0
 const result=await refreshRelations({db:f.db,batchId:'b',query:async()=>{requests++;return {report:{success:false,errorCategory:'business-error'}}},normalize:x=>x})
 assert.equal(requests,3);assert.equal(result.blockedReason,'business-error');assert.equal(result.pending,500)
})

test('cooldown expiry probes again and successful responses clear the circuit once',async()=>{
 const f=outageFixture(4);let instant=new Date('2026-12-08T12:00:00Z'),calls=0
 const now=()=>instant
 await refreshRelations({db:f.db,batchId:'b',now,query:async()=>({report:{success:false,errorCategory:'api-not-subscribed'}}),normalize:x=>x})
 instant=new Date('2026-12-09T12:00:01Z')
 const result=await refreshRelations({db:f.db,batchId:'b',now,query:async()=>{calls++;return {report:{success:true},raw:'{"data":{"complete":true}}'}},normalize:x=>x})
 assert.equal(calls,4);assert.equal(result.published,4);assert.equal(f.circuit,null)
})
test('interspersed individual failures do not trip the shared endpoint circuit',async()=>{
 const f=outageFixture(5);let calls=0
 const result=await refreshRelations({db:f.db,batchId:'b',query:async()=>++calls%2?{report:{success:false,errorCategory:'business-error'}}:{report:{success:true},raw:'{"data":{"complete":true}}'},normalize:x=>x})
 assert.equal(calls,5);assert.equal(result.published,2);assert.equal(f.circuit,null)
})
