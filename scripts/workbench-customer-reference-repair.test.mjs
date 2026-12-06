import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {syncRuntimeRequire} from './workbench-sync-runtime.mjs'
const require=createRequire(import.meta.url),{DataSource}=require('typeorm')
const {normalizeCustomerRegistration}=syncRuntimeRequire({})('fop-data/collected-customer-registration')
const batchId='00000000-0000-0000-0000-000000000001'
const scope={tenantId:'tenant',companyId:'100000',orgNumber:'company',orgName:'Company',userId:'700'}
const raw=id=>({id,createorg_id:'100000',name:'Customer '+id,hzkj_biz_user_id:'900',createtime:'2026-11-01 10:00:00'})
test('repairs referenced customer archives using FOP facts, scoped atomic writes and idempotent retries',async t=>{
 const module=await import('./workbench-customer-reference-repair.mjs')
 const root=mkdtempSync(join(tmpdir(),'hz-customer-repair-')),data=join(root,'data')
 const run=(file,args)=>execFileSync(file,args,{stdio:'pipe'});let db,started=false
 try{
  run('initdb',['-D',data,'-A','trust','--no-locale','-U','repair_test'])
  run('pg_ctl',['-D',data,'-l',join(root,'server.log'),'-o',`-F -p 55501 -k ${root} -c listen_addresses=''`,'-w','start']);started=true
  db=await new DataSource({type:'postgres',host:root,port:55501,username:'repair_test',database:'postgres'}).initialize()
  await db.query(`CREATE TABLE hz_fop_collected_batches(id uuid PRIMARY KEY,state text,company_id text,tenant_id text,metadata jsonb);
   CREATE TABLE hz_fop_collected_analytics_facts(batch_id uuid,company_id text,entity_type text,facts jsonb);
   CREATE TABLE hz_fop_collected_customer_registrations(batch_id uuid,source_id text,company_id text,source_entity text,source_owner_user_id text,created_at timestamptz,raw jsonb,captured_at timestamptz,PRIMARY KEY(batch_id,source_id));`)
  const metadata={analyticsCaptures:{registrations:{capturedAt:'2026-11-30T00:00:00.000Z',start:'2026-01-01T00:00:00.000Z',end:'2026-12-01T00:00:00.000Z',coverage:'company_creation_window'}},catalogSchedule:{'customer-registrations':{watermark:'2026-12-01T00:00:00.000Z'}}}
  await db.query("INSERT INTO hz_fop_collected_batches VALUES($1,'active','100000','tenant',$2)",[batchId,JSON.stringify(metadata)])
  for(const [id,company,verified,type] of [['101','100000',true,'fulfillment'],['101','100000',true,'stock'],['102','100000',true,'fulfillment'],['103','200000',true,'fulfillment'],['104','100000',false,'fulfillment'],['105','100000',true,'receipt']])
   await db.query('INSERT INTO hz_fop_collected_analytics_facts VALUES($1,$2,$3,$4)',[batchId,company,type,JSON.stringify({customer:{id},scope:{companyId:company,verified},sourceOwner:{id:'800'}})])
  const repair=extra=>module.repairReferencedCustomers({db,batchId,scope,normalize:normalizeCustomerRegistration,...extra})
  const calls=[]
  const response=rows=>({report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data:{pageNo:1,pageSize:100,totalCount:rows.length,lastPage:true,rows}})})
  await t.test('incomplete responses and foreign-company records do not write any customer',async()=>{
   for(const [rows,error] of [[[raw('101')],/catalog_id_batch_incomplete/],[[raw('101'),{...raw('102'),createorg_id:'200000'}],/catalog_company_mismatch/]]){
    await assert.rejects(()=>repair({query:async()=>response(rows)}),error)
    assert.equal((await db.query('SELECT count(*)::int n FROM hz_fop_collected_customer_registrations'))[0].n,0)
   }
  })
  await t.test('corrects the gap once, without borrowing the order owner or moving the incremental watermark',async()=>{
   const result=await repair({query:async options=>{calls.push(options);return response(options.ids.map(raw))}})
   assert.equal(result.imported,2);assert.deepEqual(calls[0].ids,['101','102'])
   assert.equal(calls[0].orgId,'100000');assert.equal(calls[0].orgNumber,'company')
   const actual=await db.query('SELECT source_id,source_owner_user_id FROM hz_fop_collected_customer_registrations ORDER BY source_id')
   assert.deepEqual(actual,[{source_id:'101',source_owner_user_id:'900'},{source_id:'102',source_owner_user_id:'900'}])
   assert.deepEqual((await db.query('SELECT metadata FROM hz_fop_collected_batches'))[0].metadata,metadata)
   assert.equal((await repair({query:()=>assert.fail('resolved customers must not refetch')})).imported,0)
  })
  await t.test('rolls back the complete repair if an import row fails',async()=>{
   await db.query('DELETE FROM hz_fop_collected_customer_registrations')
   await db.query("CREATE FUNCTION reject_second() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.source_id='102' THEN RAISE EXCEPTION 'test'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_second BEFORE INSERT ON hz_fop_collected_customer_registrations FOR EACH ROW EXECUTE FUNCTION reject_second()")
   await assert.rejects(()=>repair({query:async options=>response(options.ids.map(raw))}),/test/)
   assert.equal((await db.query('SELECT count(*)::int n FROM hz_fop_collected_customer_registrations'))[0].n,0)
   await db.query('DROP TRIGGER reject_second ON hz_fop_collected_customer_registrations')
  })
  await t.test('does not invent a missing FOP owner and honors the per-cycle cap',async()=>{
   const result=await repair({limit:1,query:async options=>response(options.ids.map(id=>({...raw(id),hzkj_biz_user_id:null})))})
   assert.equal(result.requested,1);assert.equal(result.remaining,1)
   assert.equal((await db.query('SELECT source_owner_user_id FROM hz_fop_collected_customer_registrations'))[0].source_owner_user_id,null)
  })
 }finally{if(db?.isInitialized)await db.destroy();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);rmSync(root,{recursive:true,force:true})}
})
