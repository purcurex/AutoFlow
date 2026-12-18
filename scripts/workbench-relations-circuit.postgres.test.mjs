import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {readCatalogueDependencies} from './workbench-authorized-catalog-import.mjs'
import {runAutomaticCatalogues,runAutomaticRelations} from './workbench-automatic-catalog.mjs'
import {syncRuntimeRequire} from './workbench-sync-runtime.mjs'
import {refreshRelations,seedRelationCompensation} from './workbench-automatic-relations.mjs'
const require=createRequire(import.meta.url),{Client}=require('pg')
test('PostgreSQL persists endpoint cooldown, preserves pending roots and resumes after expiry',async()=>{
 const root=mkdtempSync(join(tmpdir(),'hz-relations-')),data=join(root,'data'),run=(cmd,args)=>execFileSync(cmd,args,{stdio:'pipe'})
 let client,started=false
 try{
  run('initdb',['-D',data,'-A','trust','--no-locale','-U','relation_test'])
  run('pg_ctl',['-D',data,'-l',join(root,'server.log'),'-o',`-F -p 55511 -k ${root} -c listen_addresses=''`,'-w','start']);started=true
  client=new Client({host:root,port:55511,user:'relation_test',database:'postgres'});await client.connect()
  const db={query:async(sql,params)=>(await client.query(sql,params)).rows,transaction:async fn=>{await client.query('BEGIN');try{const result=await fn(db);await client.query('COMMIT');return result}catch(e){await client.query('ROLLBACK');throw e}}}
  await db.query(`CREATE TABLE hz_fop_collected_batches(id text PRIMARY KEY,state text,metadata jsonb);
   INSERT INTO hz_fop_collected_batches VALUES('b','active','{"unchanged":true}');
   CREATE TABLE hz_fop_relation_refresh(batch_id text,root_kind text,root_id text,root_number text,requested_version bigint DEFAULT 1,published_version bigint DEFAULT 0,attempts integer DEFAULT 0,next_attempt_at timestamptz DEFAULT now(),checked_at timestamptz,last_error text,updated_at timestamptz DEFAULT now(),PRIMARY KEY(batch_id,root_kind,root_id));
   INSERT INTO hz_fop_relation_refresh(batch_id,root_kind,root_id,root_number) SELECT 'b','fulfillment',i::text,'TO'||i FROM generate_series(1,500) i;
   CREATE TABLE hz_fop_collected_orders(batch_id text,source_id text,order_number text);
   INSERT INTO hz_fop_collected_orders SELECT 'b',i::text,'TO'||i FROM generate_series(1,500) i;
   CREATE TABLE hz_fop_collected_entities(batch_id text,entity_type text,source_id text,search_text text,display jsonb,raw jsonb,captured_at timestamptz,PRIMARY KEY(batch_id,entity_type,source_id));`)
  let calls=0
  const query=async()=>{calls++;return {report:{success:false,errorCategory:'api-not-subscribed'}}}
  assert.equal((await refreshRelations({db,batchId:'b',query,normalize:x=>x})).requested,20)
  assert.equal((await refreshRelations({db,batchId:'b',query,normalize:x=>x})).status,'backoff')
  assert.equal(calls,1)
  assert.equal((await db.query('SELECT count(*)::int n FROM hz_fop_relation_refresh WHERE attempts=0'))[0].n,480)
  await db.query(`UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{relationRefreshCircuit,nextAttemptAt}',to_jsonb((now()-interval '1 second')::text))`)
  const result=await refreshRelations({db,batchId:'b',limit:2,query:async({billNos})=>({report:{success:true},data:{totalCount:2,successCount:2,failureCount:0,details:billNos.map(billNo=>({success:true,billNo,data:{billNo,billId:billNo.slice(2),billType:'platformOrder',entity:'hzkj_orders',level:'BILL',complete:true}}))}}),normalize:x=>x})
  assert.equal(result.published,2)
  const [{metadata}]=await db.query('SELECT metadata FROM hz_fop_collected_batches')
  assert.equal(metadata.unchanged,true);assert.equal(metadata.relationRefreshCircuit,undefined)
  assert.equal((await db.query('SELECT count(*)::int n FROM hz_fop_collected_entities'))[0].n,2)

  await db.query(`INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,raw) VALUES
    ('b','stock_orders','s1','{}'),('b','stock_orders','s2','{}'),('b','purchase','p1','{}'),
    ('b','receipt_notice','r1','{}'),('b','dispatch','d1','{}'),('b','outbound','o1','{}')`)
  assert.deepEqual((await readCatalogueDependencies(db,'b','stock',[{id:'s1'}],false)).map(r=>r.source_id),['s1'])
  assert.deepEqual(await readCatalogueDependencies(db,'b','receipt',[],false),[])
  assert.deepEqual((await readCatalogueDependencies(db,'b','receipt-notice',[],false)).map(r=>r.entity_type).sort(),['purchase','receipt_notice','stock_orders','stock_orders'])
  assert.deepEqual((await readCatalogueDependencies(db,'b','receipt-notice',[{entryentity:[{entryentity_lk:[{entryentity_lk_sbillid:'p1'}]}]}],true)).map(r=>r.source_id),['p1'])
  await verifyScheduledRecovery(db)
 }finally{await client?.end();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);rmSync(root,{recursive:true,force:true})}
})

// No incoming catalogue changes. The scheduled worker must drain prior debt on its own.
async function verifyScheduledRecovery(db){
 await db.query(`ALTER TABLE hz_fop_collected_batches ADD COLUMN tenant_id text DEFAULT 'hyperzone', ADD COLUMN company_id text DEFAULT '100000';
  INSERT INTO hz_fop_collected_batches(id,state,metadata) VALUES('c','active','{"dispatchCompensation":{"nextCycleAt":"2099-01-01"}}');
  CREATE TABLE hz_fop_relation_dirty_sources(batch_id text);
  INSERT INTO hz_fop_collected_orders SELECT 'c',i::text,'TO'||i FROM generate_series(1,11) i;
  INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,display) VALUES('c','stock_orders','12','{"stockNumber":"IO12"}');
  INSERT INTO hz_fop_relation_refresh(batch_id,root_kind,root_id,root_number,requested_version,published_version,checked_at,next_attempt_at,updated_at)
   VALUES('c','fulfillment','1','TO1',2,1,now()-interval '8 days',now()-interval '7 days',now()-interval '7 days'),
         ('c','fulfillment','2','OLD2',2,1,null,now()+interval '1 day',now()),
         ('c','fulfillment','3','TO3',2,1,now()-interval '3 days',now()-interval '2 days',now());
  INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,raw,display,captured_at)
   SELECT 'c','api_bill_relations','fulfillment:3','{}','{"relationVersion":"1"}',checked_at FROM hz_fop_relation_refresh WHERE batch_id='c' AND root_id='3';`)
 await seedRelationCompensation(db,'c')
 const task=async id=>(await db.query("SELECT * FROM hz_fop_relation_refresh WHERE batch_id='c' AND root_id=$1",[id]))[0]
 assert.equal((await task('2')).root_number,'TO2')
 const config={NODE_ENV:process.env.TEST_RELATION_RUNTIME==='production'?'production':'test',FOP_REPLICA_TENANT_ID:'hyperzone',FOP_REPLICA_COMPANY_ID:'100000',FOP_REPLICA_ORG_NUMBER:'hyperzone',WORKBENCH_RELATION_REFRESH_LIMIT:'10'}
 const {readApiRelations}=syncRuntimeRequire(config)('workbench-replica/collected-api-relations')
 const calls=[]
 let partial=true
 const query=async({billNos,level})=>{
  assert.equal(level,'ENTRY')
  calls.push(billNos)
  const details=billNos.map(billNo=>{
   const stock=billNo.startsWith('IO'),billId=billNo.slice(2),entity=stock?'hzkj_stock_order_new':'hzkj_orders'
   return {billNo,success:true,data:{billNo,billId,entity,billType:stock?'stock':'platformOrder',level,entries:[],entryLinks:[],allocations:[],quantityComplete:false,complete:!(partial&&billNo==='TO1'),bills:[{entity,billId,billNo}],links:[]}}
  })
  return {report:{success:true},data:{details,totalCount:details.length,successCount:details.length,failureCount:0}}
 }
 const cycle=async()=>{
  const args={config,db,batchId:'c',operations:[],prepared:{query},enabled:()=>true}
  const before=calls.length
  await runAutomaticCatalogues(args)
  assert.equal(calls.length,before)
  return runAutomaticRelations(args)
 }
 for(let i=0;i<3;i++){
  await db.query(`WITH incoming AS (INSERT INTO hz_fop_collected_orders SELECT 'c',i::text,'TO'||i FROM generate_series($1::int,$1::int+9) i RETURNING *)
   INSERT INTO hz_fop_relation_refresh(batch_id,root_kind,root_id,root_number) SELECT 'c','fulfillment',source_id,order_number FROM incoming`,[100+10*i])
  const report=await cycle()
  assert.equal(report.requested,10)
  if(!i){
   assert.ok(calls[0].includes('TO1')&&calls[0].includes('TO3')&&calls[0].includes('TO100'))
   assert.equal(report.incomplete,1)
   assert.equal(report.pending,13)
   assert.equal(report.pendingMissing,13)
   assert.equal(report.missingPublished,8)
   assert.equal(report.refreshedPublished,1)
  }
 }
 assert.equal((await task('12')).published_version,'0')
 assert.equal(calls.flat().filter(n=>n==='TO1').length,1)
 partial=false
 await db.query("UPDATE hz_fop_relation_refresh SET next_attempt_at=now()-interval '1 day' WHERE batch_id='c' AND root_id='1'")
 await cycle()
 assert.equal((await cycle()).pending,0)
 assert.equal((await cycle()).requested,0)
 const [stored]=await db.query("SELECT raw,display,captured_at FROM hz_fop_collected_entities WHERE batch_id='c' AND source_id='stock:12'")
 assert.equal(stored.raw.orderNo,'IO12') // legacy DB trigger reads orderNo
 assert.equal(stored.display.relationVersion,'0')
 assert.equal(stored.display.relationCheckedAt,stored.captured_at.toISOString())
 const read=()=>readApiRelations(db,'c',{source_id:'12',kind:'stock',number:'IO12'})
 assert.equal((await read()).complete,true)
 await db.query("DELETE FROM hz_fop_collected_entities WHERE batch_id='c' AND source_id='stock:12'")
 assert.equal((await cycle()).published,1)
 assert.equal((await read()).complete,true)
 // A snapshot carrying the wrong generation cannot be read.
 await db.query(`UPDATE hz_fop_collected_entities SET display='{"relationVersion":"-1"}'
   WHERE batch_id='c' AND source_id='stock:12'`)
 assert.equal(await read(),null)
 assert.equal((await cycle()).published,1)
 assert.equal((await read()).complete,true)
 assert.equal((await cycle()).requests,0)

 // Age alone must never invalidate a verified DFF3 snapshot, even with partial quantities.
 await db.query(`WITH aged AS (
   UPDATE hz_fop_relation_refresh SET checked_at=now()-interval '30 days',next_attempt_at=now()-interval '29 days'
   WHERE batch_id='c' RETURNING root_kind||':'||root_id AS id,checked_at)
   UPDATE hz_fop_collected_entities e SET captured_at=aged.checked_at FROM aged WHERE e.batch_id='c' AND e.source_id=aged.id`)
 assert.equal((await cycle()).requests,0)
 // Versionless legacy snapshots are checked once. A genuine change must still refresh.
 await db.query(`UPDATE hz_fop_collected_entities SET display='{}' WHERE batch_id='c' AND source_id='stock:12';
   UPDATE hz_fop_relation_refresh SET requested_version=requested_version+1 WHERE batch_id='c' AND root_id='3'`)
 assert.equal((await cycle()).refreshedPublished,2)
 assert.equal((await cycle()).requests,0)
 // Mix a large number of overdue changes, no-snapshot orders and one cooling retry.
 await db.query(`UPDATE hz_fop_relation_refresh SET requested_version=requested_version+1 WHERE batch_id='c';
  INSERT INTO hz_fop_collected_orders SELECT 'c',i::text,'TO'||i FROM generate_series(201,212) i;
  INSERT INTO hz_fop_relation_refresh(batch_id,root_kind,root_id,root_number,next_attempt_at,last_error)
   VALUES('c','fulfillment','201','TO201',now()+interval '1 day','timeout')`)
 const mixed=await cycle()
 assert.equal(mixed.missingPublished,8)
 assert.equal(mixed.refreshedPublished,2)
 assert.equal(mixed.pendingMissing,4)
 assert.match(calls.at(-1)[0],/^TO2\d{2}$/)
 assert.ok(!calls.at(-1).includes('TO201'))
 assert.equal((await cycle()).missingPublished,3)

 // Exercise a full default round and the two subsequent incremental passes.
 await db.query(`INSERT INTO hz_fop_collected_batches(id,state,metadata) VALUES('d','active','{}');
  INSERT INTO hz_fop_collected_orders SELECT 'd',i::text,'TO'||i FROM generate_series(1001,2000) i;
  INSERT INTO hz_fop_relation_refresh(batch_id,root_kind,root_id,root_number,requested_version,published_version,checked_at)
    SELECT 'd','fulfillment',i::text,'TO'||i,2,1,now()-interval '7 days' FROM generate_series(1001,1200) i;
  INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,display,captured_at)
    SELECT 'd','api_bill_relations','fulfillment:'||root_id,'{"relationVersion":"1"}',checked_at
    FROM hz_fop_relation_refresh WHERE batch_id='d'`)
 delete config.WORKBENCH_RELATION_REFRESH_LIMIT
 const fullCycle=()=>runAutomaticRelations({config,db,batchId:'d',prepared:{query},enabled:()=>true})
 calls.length=0
 const first=await fullCycle()
 assert.equal(first.requests,40)
 assert.equal(first.missingPublished,640)
 assert.equal(first.refreshedPublished,160)
 assert.equal(first.pendingMissing,160)
 assert.equal(first.pending,200)
 const second=await fullCycle()
 assert.equal(second.published,200)
 assert.equal(second.pending,0)
 assert.equal((await fullCycle()).requests,0)
 assert.ok(calls.every(batch=>batch.length===20))
 assert.equal(calls.flat().length,1000)
 assert.equal(new Set(calls.flat()).size,1000)
}
