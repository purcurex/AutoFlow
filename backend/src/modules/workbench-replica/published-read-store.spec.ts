import {readApiRelations} from './collected-api-relations'
import { localResourceVersions } from './local-resource-version'
import { DataSource } from 'typeorm'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { LocalReadSnapshot } from './local-read-snapshot'
import { publishReadSnapshot, publishReadTransaction } from './published-read-store'
import { localReadVersion } from './local-read-version'

const database=process.env.TIMESTAMP_PROJECTION_TEST_DB
const integration=database&&/^hz_timestamp_test_\d+$/.test(database)?describe:describe.skip
integration('durable published reads throughout slow FOP collection',()=>{
 let db:DataSource,id:string
 const snapshots=new LocalReadSnapshot()
 const published=()=>snapshots.run(db,async()=>{
  const q=snapshots.reader!
  const [o]=await q.query('SELECT order_number FROM hz_fop_collected_orders WHERE batch_id=$1',[id])
  const [e]=await q.query('SELECT display FROM hz_fop_collected_entities WHERE batch_id=$1',[id])
  const [b]=await q.query('SELECT * FROM hz_fop_collected_batches WHERE id=$1',[id])
  return {order:o.order_number,entity:e.display.value,version:localReadVersion(b)}
 },async()=>{},true)
 const change=async()=>db.transaction(async q=>{
  await q.query("UPDATE hz_fop_collected_orders SET order_number='new' WHERE batch_id=$1",[id])
  await q.query(`UPDATE hz_fop_collected_entities SET display='{"value":"new"}' WHERE batch_id=$1`,[id])
 })
 beforeAll(async()=>{
  db=await new DataSource({type:'postgres',host:'127.0.0.1',port:55432,username:'autoflow_demo',database,
   password:readFileSync(resolve(__dirname,'../../../../.runtime/local-demo/database-password'),'utf8').trim(),synchronize:false}).initialize()
 })
 afterAll(async()=>{await db?.destroy()})
 beforeEach(async()=>{
  id=randomUUID()
  await db.query("INSERT INTO hz_fop_collected_batches(id,workspace_owner_id,tenant_id,company_id,state,source_as_of) VALUES($1,$2,'publication-test','100000','active',now())",[id,randomUUID()])
  await db.query(`INSERT INTO hz_fop_collected_orders(batch_id,source_id,order_number,search_text,display,raw) VALUES($1,'o','old','old','{}','{}')`,[id])
  await db.query(`INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,search_text,display,raw,captured_at) VALUES($1,'product','p','old','{"value":"old"}','{}',now())`,[id])
  await publishReadSnapshot(db,id)
 })
 it('fresh requests and refreshes keep the prior version while ordinary page/catalog writes commit',async()=>{
  const before=await published();await change()
  await db.query(`UPDATE hz_fop_collected_batches SET metadata=metadata||'{"timestampOwnershipPending":true,"timestampSchedule":{"lastStatus":"running","publicationPending":true}}' WHERE id=$1`,[id])
  expect(await published()).toEqual(before)
  await expect(publishReadSnapshot(db,id)).rejects.toThrow('projection_pending')
  expect(await published()).toEqual(before)
 })
 it('does not initialize an upgrade baseline from an interrupted capture',async()=>{
  await db.query(`UPDATE hz_fop_collected_batches SET metadata=metadata||'{"timestampSchedule":{"lastStatus":"failed","publicationPending":true}}' WHERE id=$1`,[id])
  await expect(db.transaction(q=>publishReadTransaction(q,id,'upgrade_baseline'))).rejects.toThrow('baseline_requires_completed_capture')
 })
 it('does not invalidate the read version for an unchanged cycle or scheduler progress alone',async()=>{
  const before=await published()
  await db.query(`UPDATE hz_fop_collected_batches SET metadata=metadata||'{"timestampSchedule":{"lastStatus":"running","publicationPending":false}}' WHERE id=$1`,[id])
  await publishReadSnapshot(db,id)
  expect(await published()).toEqual(before)
 })
 it('atomically switches all tables and the version; in-flight multi-page exports keep the previous version',async()=>{
  const before=await published();await change()
  await snapshots.run(db,async()=>{
   const old=await published()
   const writer=db.createQueryRunner();await writer.connect();await writer.startTransaction('REPEATABLE READ')
   try{
    await publishReadTransaction(writer,id)
    expect(await published()).toEqual(before)
    await writer.commitTransaction()
   }finally{await writer.release()}
   const rows=await snapshots.reader!.query('SELECT order_number FROM hz_fop_collected_orders WHERE batch_id=$1',[id])
   expect(rows[0].order_number).toBe(old.order)
  },async()=>{},true)
  const next=await published();expect(next.order).toBe('new');expect(next.entity).toBe('new');expect(next.version).not.toBe(before.version)
 })
 it('rolls back failed publication and resumes it without any source call',async()=>{
  const before=await published();await change()
  await expect(db.transaction(async q=>{await publishReadTransaction(q,id);throw Error('interrupted')})).rejects.toThrow('interrupted')
  expect(await published()).toEqual(before)
  await publishReadSnapshot(db,id);expect((await published()).order).toBe('new')
 })
 const resourceVersions=async()=>localResourceVersions((await db.query('SELECT * FROM hz_workbench_read.hz_fop_collected_batches WHERE id=$1',[id]))[0])
 it('publishes identical relation rechecks without invalidating list caches and requeues downstream edits',async()=>{
  const raw={orderNo:'TO1',billNo:'TO1',billId:'1',entity:'hzkj_orders',level:'BILL',complete:true,
   bills:[{entity:'hzkj_orders',billId:'1',billNo:'TO1'},{entity:'hzkj_purorderbill',billId:'2',billNo:'PO2'}],
   links:[{sourceEntity:'hzkj_orders',sourceBillId:'1',targetEntity:'hzkj_purorderbill',targetBillId:'2'}]}
  const read=()=>snapshots.run(db,()=>readApiRelations(snapshots.reader!,id,{source_id:'1',number:'TO1',kind:'fulfillment'}),async()=>{},true)
  const earlier=new Date(Date.now()-3*86400000)
  await db.query(`INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,search_text,display,raw,captured_at)
   VALUES($1,'api_bill_relations','fulfillment:1','','{"relationVersion":"1"}',$2,$3)`,[id,raw,earlier])
  await db.query(`INSERT INTO hz_fop_relation_refresh(batch_id,root_kind,root_id,root_number,published_version,checked_at)
   VALUES($1,'fulfillment','1','TO1',1,$2)`,[id,earlier])
  await publishReadSnapshot(db,id)
  expect((await read())?.relations).toHaveLength(1)
  const before=await resourceVersions(),checked=new Date()
  await db.query("UPDATE hz_fop_collected_entities SET captured_at=$2,display=display||jsonb_build_object('relationCheckedAt',$3::text) WHERE batch_id=$1 AND entity_type='api_bill_relations'",[id,checked,checked.toISOString()])
  await db.query("UPDATE hz_fop_relation_refresh SET checked_at=$2 WHERE batch_id=$1 AND root_id='1'",[id,checked])
  await publishReadSnapshot(db,id)
  expect((await read())?.builtAt).toBe(checked.toISOString())
  expect(await resourceVersions()).toEqual(before)
  await db.query(`INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,search_text,display,raw,captured_at)
   VALUES($1,'purchase','2','','{}','{}',now())`,[id])
  expect(await read()).toBeNull()
 })
 it('changes only freight cache versions for dispatch aggregate inserts and deletes',async()=>{
  const before=await resourceVersions()
  await db.query(`INSERT INTO hz_fop_collected_analytics_facts(batch_id,entity_type,source_id,company_id,document_number,facts,raw,captured_at) VALUES($1,'dispatch','f1','100000','FY1','{}','{}',now())`,[id])
  await publishReadSnapshot(db,id)
  const inserted=await resourceVersions()
  expect(inserted.freight).not.toBe(before.freight)
  for(const resource of ['fulfillment','stock','registrations','performance'] as const)expect(inserted[resource]).toBe(before[resource])
  await publishReadSnapshot(db,id);expect(await resourceVersions()).toEqual(inserted)
  await db.query("UPDATE hz_fop_collected_analytics_facts SET captured_at=captured_at+interval '1 minute' WHERE batch_id=$1",[id])
  await publishReadSnapshot(db,id);expect(await resourceVersions()).toEqual(inserted)
  await db.query("DELETE FROM hz_fop_collected_analytics_facts WHERE batch_id=$1",[id])
  await publishReadSnapshot(db,id)
  const deleted=await resourceVersions();expect(deleted.freight).not.toBe(inserted.freight);expect(deleted.fulfillment).toBe(inserted.fulfillment)
 })
 it('rolls resource versions back with a failed publication and ignores sync failure telemetry',async()=>{
  const before=await resourceVersions();await change()
  await expect(db.transaction(async q=>{await publishReadTransaction(q,id);throw Error('failed commit')})).rejects.toThrow('failed commit')
  expect(await resourceVersions()).toEqual(before)
  await db.query(`UPDATE hz_fop_collected_batches SET metadata=metadata||'{"timestampSchedule":{"lastStatus":"failed","publicationPending":true}}' WHERE id=$1`,[id])
  expect(await resourceVersions()).toEqual(before)
 })
 it('retains live permission verification independently of the published facts',async()=>{
  await db.query('CREATE TABLE IF NOT EXISTS publication_test_permissions(id uuid PRIMARY KEY,allowed boolean)')
  await db.query('INSERT INTO publication_test_permissions VALUES($1,true)',[id])
  await expect(snapshots.run(db,async()=>{
   expect((await snapshots.reader!.query('SELECT allowed FROM publication_test_permissions WHERE id=$1',[id]))[0].allowed).toBe(true)
   await db.query('UPDATE publication_test_permissions SET allowed=false WHERE id=$1',[id]);return published()
  },async()=>{if(!(await db.query('SELECT allowed FROM publication_test_permissions WHERE id=$1',[id]))[0].allowed)throw Error('permission_revoked')},true)).rejects.toThrow('permission_revoked')
 })
 it('fails closed on a schema mismatch without replacing the last published version',async()=>{
  const before=await published()
  await db.query('ALTER TABLE hz_fop_collected_entities ADD COLUMN publication_test_column text')
  try{await expect(publishReadSnapshot(db,id)).rejects.toThrow('schema_mismatch');expect(await published()).toEqual(before)}
  finally{await db.query('ALTER TABLE hz_fop_collected_entities DROP COLUMN publication_test_column')}
 })
})
