import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {readCatalogueDependencies} from './workbench-authorized-catalog-import.mjs'
import {refreshRelations} from './workbench-automatic-relations.mjs'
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
   CREATE TABLE hz_fop_relation_refresh(batch_id text,root_kind text,root_id text,root_number text,requested_version bigint DEFAULT 1,published_version bigint DEFAULT 0,attempts integer DEFAULT 0,next_attempt_at timestamptz DEFAULT now(),checked_at timestamptz,last_error text,updated_at timestamptz DEFAULT now());
   INSERT INTO hz_fop_relation_refresh(batch_id,root_kind,root_id,root_number) SELECT 'b','fulfillment',i::text,'TO'||i FROM generate_series(1,500) i;
   CREATE TABLE hz_fop_collected_entities(batch_id text,entity_type text,source_id text,search_text text,display jsonb,raw jsonb,captured_at timestamptz,PRIMARY KEY(batch_id,entity_type,source_id));`)
  let calls=0
  const query=async()=>{calls++;return {report:{success:false,errorCategory:'api-not-subscribed'}}}
  assert.equal((await refreshRelations({db,batchId:'b',query,normalize:x=>x})).requested,1)
  assert.equal((await refreshRelations({db,batchId:'b',query,normalize:x=>x})).status,'backoff')
  assert.equal(calls,1)
  assert.equal((await db.query('SELECT count(*)::int n FROM hz_fop_relation_refresh WHERE attempts=0'))[0].n,499)
  await db.query(`UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{relationRefreshCircuit,nextAttemptAt}',to_jsonb((now()-interval '1 second')::text))`)
  const result=await refreshRelations({db,batchId:'b',limit:2,query:async()=>({report:{success:true},raw:'{"data":{"complete":true}}'}),normalize:x=>x})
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
 }finally{await client?.end();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);rmSync(root,{recursive:true,force:true})}
})
