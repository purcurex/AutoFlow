import test from 'node:test'
import assert from 'node:assert/strict'
import {refreshRelations} from './workbench-automatic-relations.mjs'
const task={batch_id:'b',root_kind:'fulfillment',root_id:'1',root_number:'TO1',requested_version:'2',published_version:'1'}
function fixture(current=task){const writes=[];let first=true;const db={query:async(sql,p)=>{if(sql.startsWith('SELECT *')){if(first){first=false;return [task]}return [current]}if(sql.startsWith('SELECT id'))return[{id:'b'}];if(sql.startsWith('SELECT count'))return[{count:1}];writes.push([sql,p]);return[]},transaction:async fn=>fn(db)};return {db,writes}}
test('publishes complete response atomically, replacing the root snapshot',async()=>{const {db,writes}=fixture();const r=await refreshRelations({db,batchId:'b',query:async()=>({report:{success:true},raw:'{"data":{"complete":true}}'}),normalize:r=>r});assert.equal(r.published,1);assert.ok(writes.some(([s])=>s.includes('published_version=requested_version')))})
test('partial response preserves the previous graph and schedules retry',async()=>{const {db,writes}=fixture();const r=await refreshRelations({db,batchId:'b',query:async()=>({report:{success:true},raw:'{"data":{"complete":false}}'}),normalize:r=>r});assert.equal(r.incomplete,1);assert.ok(writes.every(([s])=>!s.includes('INSERT INTO hz_fop_collected_entities')));assert.ok(writes.some(([s])=>s.includes('attempts=attempts+1')))})
test('concurrent source changes prevent stale completion',async()=>{const {db,writes}=fixture({...task,requested_version:'3'});const r=await refreshRelations({db,batchId:'b',query:async()=>({report:{success:true},raw:'{"data":{"complete":true}}'}),normalize:r=>r});assert.equal(r.superseded,1);assert.equal(writes.length,0)})
test('failed queries never replace local relations',async()=>{const {db,writes}=fixture();const r=await refreshRelations({db,batchId:'b',query:async()=>({report:{success:false,errorCategory:'timeout'}}),normalize:r=>r});assert.equal(r.failed,1);assert.equal(writes.length,1)})
test('source-wide auth failure stops the batch after retaining a retry task',async()=>{const {db,writes}=fixture();await assert.rejects(refreshRelations({db,batchId:'b',query:async()=>{throw Error('timestamp_source_unauthorized')},normalize:r=>r}),/unauthorized/);assert.equal(writes.length,1)})
test('targeted repair limits relationship reads to the explicit order cohort',async()=>{
 let params;const db={query:async(sql,p)=>{if(sql.startsWith('SELECT *')){params=p;assert.match(sql,/root_number=ANY\(\$4::text\[\]\)/);return[]}return[{count:0}]}}
 await refreshRelations({db,batchId:'b',numbers:['TO1'],limit:1,query:async()=>assert.fail('no matching task'),normalize:x=>x});assert.deepEqual(params,['b',1,null,['TO1']])
})
