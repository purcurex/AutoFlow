import {DataSource} from 'typeorm'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {IncrementalReadPublication1796820000000} from '../../database/migrations/1796820000000-IncrementalReadPublication'
import {publishReadSnapshot,publishReadTransaction} from './published-read-store'
const database=process.env.TIMESTAMP_PROJECTION_TEST_DB
const integration=database&&/^hz_timestamp_test_\d+$/.test(database)?describe:describe.skip
integration('transactional primary-key publication',()=>{
 let db:DataSource,id:string
 beforeAll(async()=>{
  db=await new DataSource({type:'postgres',host:'127.0.0.1',port:55432,username:'autoflow_demo',database,password:readFileSync(resolve(__dirname,'../../../../.runtime/local-demo/database-password'),'utf8').trim()}).initialize()
  const q=db.createQueryRunner();await q.connect()
  try{if((await q.query("SELECT to_regclass('public.hz_read_publication_dirty') present"))[0].present)await new IncrementalReadPublication1796820000000().down(q);await new IncrementalReadPublication1796820000000().up(q)}finally{await q.release()}
 })
 afterAll(async()=>{await db?.destroy()})
 beforeEach(async()=>{
  id=randomUUID();await db.query("INSERT INTO hz_fop_collected_batches(id,workspace_owner_id,tenant_id,company_id,state,source_as_of) VALUES($1,$2,'dirty-test','100000','active',now())",[id,randomUUID()])
  await db.query("INSERT INTO hz_fop_collected_orders(batch_id,source_id,order_number,search_text,display,raw) SELECT $1,n::text,'TO'||n,'','{}','{}' FROM generate_series(1,100) n",[id])
  expect(await publishReadSnapshot(db,id)).toMatchObject({mode:'full'})
 })
 const dirty=()=>db.query('SELECT table_name,row_key FROM public.hz_read_publication_dirty WHERE batch_id=$1',[id])
 const rows=()=>db.query('SELECT source_id,order_number FROM hz_workbench_read.hz_fop_collected_orders WHERE batch_id=$1 ORDER BY source_id',[id])
 const change=()=>db.query("UPDATE hz_fop_collected_orders SET order_number='changed' WHERE batch_id=$1 AND source_id='1'",[id])
 const graphFixture=async()=>{
  const connection=randomUUID(),company=randomUUID(),dataset=randomUUID(),document=randomUUID(),line=randomUUID(),owner=randomUUID()
  await db.query("INSERT INTO public.users(id,email,password,username) VALUES($1,$2,'test-only',$3)",[owner,owner+'@example.invalid',owner])
  await db.query("INSERT INTO public.hz_fop_connections(id,workspace_owner_id,name,environment,tenant_id,base_url,credential_ref,status,capabilities) VALUES($1,$2,'publication-test','test','tenant','https://hyperzone.test.kdgalaxy.com','test','disabled','{}')",[connection,owner])
  await db.query("INSERT INTO public.hz_fop_companies(id,connection_id,source_company_id,company_number,enabled) VALUES($1,$2,'100000','test',false)",[company,connection])
  await db.query("INSERT INTO public.hz_fop_datasets(id,connection_id,company_id,snapshot_id,state) VALUES($1,$2,$3,$4,'building')",[dataset,connection,company,'collected:'+id])
  await db.query("INSERT INTO public.hz_fop_collected_chains(batch_id,dataset_id,source_signature,content_hash,mapping_version,summary) VALUES($1,$2,'test','test',4,'{}')",[id,dataset])
  await db.query("INSERT INTO public.hz_fop_source_documents(id,connection_id,company_id,dataset_id,entity_code,source_id) VALUES($1,$2,$3,$4,'hzkj_orders','root')",[document,connection,company,dataset])
  await db.query("INSERT INTO public.hz_fop_source_lines(id,connection_id,company_id,dataset_id,document_id,entry_entity,source_entry_id) VALUES($1,$2,$3,$4,$5,'hzkj_orders_billentry','line')",[line,connection,company,dataset,document])
  await publishReadSnapshot(db,id)
  return {connection,company,dataset,document,line}
 }
 it('removes published child lines after deleting their parent and source lines in one transaction',async()=>{
  const {document,line}=await graphFixture()
  await db.transaction(async q=>{
   await q.query('DELETE FROM public.hz_fop_source_lines WHERE id=$1',[line])
   await q.query('DELETE FROM public.hz_fop_source_documents WHERE id=$1',[document])
  })
  expect((await dirty()).filter((r:any)=>r.table_name==='hz_fop_source_lines')).toEqual([{table_name:'hz_fop_source_lines',row_key:{id:line}}])
  expect(await publishReadSnapshot(db,id)).toMatchObject({mode:'incremental'})
  expect(await db.query('SELECT id FROM hz_workbench_read.hz_fop_source_documents WHERE id=$1',[document])).toEqual([])
  expect(await db.query('SELECT id FROM hz_workbench_read.hz_fop_source_lines WHERE id=$1',[line])).toEqual([])
 })
 it.each(['old-first','new-first'])('preserves dataset scope when moving parent and children across batches: %s',async order=>{
  const {connection,company,document,line}=await graphFixture()
  const other=randomUUID(),nextDataset=randomUUID()
  await db.query("INSERT INTO public.hz_fop_collected_batches(id,workspace_owner_id,tenant_id,company_id,state,source_as_of) VALUES($1,$2,'graph-target','100000','active',now())",[other,randomUUID()])
  await db.query("INSERT INTO public.hz_fop_datasets(id,connection_id,company_id,snapshot_id,state) VALUES($1,$2,$3,$4,'building')",[nextDataset,connection,company,'collected:'+other])
  await db.query("INSERT INTO public.hz_fop_collected_chains(batch_id,dataset_id,source_signature,content_hash,mapping_version,summary) VALUES($1,$2,'test','test',4,'{}')",[other,nextDataset])
  await publishReadSnapshot(db,other)
  await db.transaction(async q=>{
   await q.query('SET CONSTRAINTS ALL DEFERRED')
   await q.query('UPDATE public.hz_fop_source_documents SET dataset_id=$2 WHERE id=$1',[document,nextDataset])
   await q.query('UPDATE public.hz_fop_source_lines SET dataset_id=$2 WHERE id=$1',[line,nextDataset])
  })
  expect(await db.query("SELECT batch_id FROM public.hz_read_publication_dirty WHERE table_name='hz_fop_source_lines' AND row_key=jsonb_build_object('id',$1::uuid) ORDER BY batch_id",[line])).toEqual([id,other].sort().map(batch_id=>({batch_id})))
  for(const batch of order==='old-first'?[id,other]:[other,id])expect(await publishReadSnapshot(db,batch)).toMatchObject({mode:'incremental'})
  expect(await db.query('SELECT dataset_id FROM hz_workbench_read.hz_fop_source_documents WHERE id=$1',[document])).toEqual([{dataset_id:nextDataset}])
  expect(await db.query('SELECT dataset_id FROM hz_workbench_read.hz_fop_source_lines WHERE id=$1',[line])).toEqual([{dataset_id:nextDataset}])
 })
 it('does not execute table copy SQL during a no-change cycle',async()=>{
  await db.transaction('REPEATABLE READ',async q=>{
   const spy=jest.spyOn(q,'query');expect(await publishReadTransaction(q,id)).toMatchObject({mode:'incremental',changed:0})
   expect(spy.mock.calls.some(([sql])=>sql.includes('INSERT INTO hz_workbench_read.hz_fop_collected_orders'))).toBe(false);spy.mockRestore()
  });expect(await dirty()).toHaveLength(0)
 })
 it('copies only changed keys and handles inserted, deleted and unchanged rows',async()=>{
  const before=(await db.query("SELECT ctid::text FROM hz_workbench_read.hz_fop_collected_orders WHERE batch_id=$1 AND source_id='2'",[id]))[0].ctid
  await change();await db.query("DELETE FROM hz_fop_collected_orders WHERE batch_id=$1 AND source_id='3'",[id])
  await db.query("INSERT INTO hz_fop_collected_orders(batch_id,source_id,order_number,search_text,display,raw) VALUES($1,'101','new','','{}','{}')",[id]);expect((await dirty()).filter((r:any)=>r.table_name==='hz_fop_collected_orders')).toHaveLength(3)
  expect(await publishReadSnapshot(db,id)).toMatchObject({mode:'incremental'})
  const actual=await rows();expect(actual).toHaveLength(100);expect(actual.find((r:any)=>r.source_id==='1').order_number).toBe('changed');expect(actual.some((r:any)=>r.source_id==='3')).toBe(false)
  expect((await db.query("SELECT ctid::text FROM hz_workbench_read.hz_fop_collected_orders WHERE batch_id=$1 AND source_id='2'",[id]))[0].ctid).toBe(before);expect(await dirty()).toHaveLength(0)
 })
 it('preserves markers and old display after failed publish and retries atomically',async()=>{
  const before=await rows();await change()
  await expect(db.transaction(async q=>{await publishReadTransaction(q,id);throw Error('rollback')})).rejects.toThrow('rollback')
  expect(await rows()).toEqual(before);expect((await dirty()).filter((r:any)=>r.table_name==='hz_fop_collected_orders')).toHaveLength(1)
  await publishReadSnapshot(db,id);expect((await rows())[0].order_number).toBe('changed')
 })
 it('rolls source markers back and ignores same-value updates',async()=>{
  await db.query('UPDATE hz_fop_collected_orders SET raw=raw WHERE batch_id=$1',[id]);expect(await dirty()).toHaveLength(0)
  await expect(db.transaction(async q=>{await q.query("UPDATE hz_fop_collected_orders SET order_number='rollback' WHERE batch_id=$1",[id]);throw Error('rollback')})).rejects.toThrow('rollback')
  expect(await dirty()).toHaveLength(0)
 })
 it('never loses a later same-key change racing with an older publication snapshot',async()=>{
  await change();const q=db.createQueryRunner();await q.connect();await q.startTransaction('REPEATABLE READ')
  try{
   await q.query('SELECT * FROM public.hz_read_publication_dirty WHERE batch_id=$1',[id])
   await db.query("UPDATE hz_fop_collected_orders SET order_number='newer' WHERE batch_id=$1 AND source_id='1'",[id])
   await expect(publishReadTransaction(q,id)).rejects.toMatchObject({code:'40001'})
   await q.rollbackTransaction();expect((await dirty()).filter((r:any)=>r.table_name==='hz_fop_collected_orders')).toHaveLength(1)
   await publishReadSnapshot(db,id);expect((await rows())[0].order_number).toBe('newer')
  }finally{if(q.isTransactionActive)await q.rollbackTransaction();await q.release()}
 })
 it('marks both batches when the source primary key moves',async()=>{
  const other=randomUUID();await db.query("INSERT INTO hz_fop_collected_batches(id,workspace_owner_id,tenant_id,company_id,state,source_as_of) VALUES($1,$2,'other','100000','active',now())",[other,randomUUID()]);await publishReadSnapshot(db,other)
  await db.query("UPDATE hz_fop_collected_orders SET batch_id=$2 WHERE batch_id=$1 AND source_id='1'",[id,other]);expect((await dirty()).filter((r:any)=>r.table_name==='hz_fop_collected_orders')).toHaveLength(1)
  await publishReadSnapshot(db,id);await publishReadSnapshot(db,other)
  expect((await rows()).some((r:any)=>r.source_id==='1')).toBe(false);expect((await db.query('SELECT count(*)::int n FROM hz_workbench_read.hz_fop_collected_orders WHERE batch_id=$1',[other]))[0].n).toBe(1)
 })
 it('periodic verification falls back to a complete comparison',async()=>{
  await db.query("UPDATE public.hz_read_publication_state SET last_full_verified_at=now()-interval '25 hours' WHERE batch_id=$1",[id])
  expect(await publishReadSnapshot(db,id)).toMatchObject({mode:'full'})
 })
})
