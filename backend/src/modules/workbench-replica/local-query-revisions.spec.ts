import {randomUUID} from 'node:crypto'
import {localQueryRevision} from './local-query-revisions'
import {rebuildCollectedChain} from './collected-chain-storage'
import {LocalDirectoryCache} from './local-directory-cache'
import {DataSource} from 'typeorm'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {LocalQueryRevisions1796810000000} from '../../database/migrations/1796810000000-LocalQueryRevisions'
const database=process.env.TIMESTAMP_PROJECTION_TEST_DB
const integration=database&&/^hz_timestamp_test_\d+$/.test(database)?describe:describe.skip
integration('transactional local query revisions',()=>{
 let db:DataSource
 beforeAll(async()=>{db=await new DataSource({type:'postgres',host:'127.0.0.1',port:55432,username:'autoflow_demo',database,password:readFileSync(resolve(__dirname,'../../../../.runtime/local-demo/database-password'),'utf8').trim()}).initialize();const q=db.createQueryRunner();await q.connect();await new LocalQueryRevisions1796810000000().up(q);await q.release()})
 afterAll(async()=>{await db?.destroy()})
 const auth=async(q:any=db)=>String((await q.query("SELECT revision FROM public.hz_local_query_revisions WHERE key='authorization'"))[0].revision)
 it('does not change authorization for empty writes and unchanged values',async()=>{
  const before=await auth();await db.query('UPDATE organization_nodes SET name=name WHERE false');expect(await auth()).toBe(before)
 })
 it('invalidates on directory mutation and rolls back its version together',async()=>{
  const q=db.createQueryRunner();await q.connect();await q.startTransaction();const before=await auth(q)
  try{await q.query('TRUNCATE hz_fop_employee_bindings CASCADE');expect(await auth(q)).not.toBe(before);await q.rollbackTransaction();expect(await auth()).toBe(before)}finally{await q.release()}
 })
 it('covers every local authorization dependency with statement-level triggers',async()=>{
  const rows=await db.query("SELECT c.relname,count(*)::int n,bool_and((t.tgtype & 1)=0) statement FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE t.tgname LIKE 'hz_query_auth_%' GROUP BY c.relname ORDER BY c.relname")
  expect(rows.map((r:any)=>r.relname)).toEqual(['hz_fop_companies','hz_fop_connections','hz_fop_employee_bindings','organization_employees','organization_nodes','users'])
  expect(rows.every((r:any)=>r.n===4&&r.statement)).toBe(true)
 })
 it('invalidates account changes, including primary identity changes, and ignores no-op updates',async()=>{
  const q=db.createQueryRunner();await q.connect();await q.startTransaction()
  try{
   const id=randomUUID(),next=randomUUID(),before=await auth(q)
   await q.query("INSERT INTO users(id,email,password,username) VALUES($1,$2,'test-only','revision test')",[id,id+'@example.invalid'])
   const inserted=await auth(q);expect(inserted).not.toBe(before)
   await q.query('UPDATE users SET account_disabled=account_disabled WHERE id=$1',[id]);expect(await auth(q)).toBe(inserted)
   await q.query('UPDATE users SET id=$2 WHERE id=$1',[id,next]);expect(await auth(q)).not.toBe(inserted)
   const changed=await auth(q);await q.query('DELETE FROM users WHERE id=$1',[next]);expect(await auth(q)).not.toBe(changed)
  }finally{await q.rollbackTransaction();await q.release()}
 })
 it('reloads real local directory rows on department changes and account disable',async()=>{
  const q=db.createQueryRunner();await q.connect();await q.startTransaction()
  try{
   const owner=randomUUID(),root=randomUUID(),dept=randomUUID(),employee=randomUUID()
   await q.query("INSERT INTO users(id,email,password,username) VALUES($1,$2,'test-only','revision test')",[owner,owner+'@example.invalid'])
   await q.query("INSERT INTO organization_nodes(id,owner_user_id,name,kind) VALUES($1,$2,'营销中心','organization')",[root,owner])
   await q.query("INSERT INTO organization_nodes(id,owner_user_id,parent_id,name,kind) VALUES($1,$2,$3,'业务一部','department')",[dept,owner,root])
   await q.query("INSERT INTO organization_employees(id,owner_user_id,department_id,name,code,email,workbench_roles,account_id) VALUES($1,$2,$3,'测试员工','test','test@example.invalid',ARRAY['sales'],$2)",[employee,owner,dept])
   const cache=new LocalDirectoryCache();let queries=0
   const reader={query:(sql:string,params?:any[])=>{queries++;return q.query(sql,params)}}
   const read=async()=>cache.read(reader,owner,'tenant','100000',await localQueryRevision(q,'authorization'))
   expect((await read()).employees[0].account_disabled).toBe(false);await read();expect(queries).toBe(2)
   await q.query("UPDATE organization_nodes SET name='业务二部' WHERE id=$1",[dept])
   expect((await read()).nodes.find((n:any)=>n.id===dept).name).toBe('业务二部')
   await q.query('UPDATE users SET account_disabled=true WHERE id=$1',[owner])
   expect((await read()).employees[0].account_disabled).toBe(true);expect(queries).toBe(6)
  }finally{await q.rollbackTransaction();await q.release()}
 })
 it('advances chain inputs once per changed batch and excludes relationship receipts',async()=>{
  const q=db.createQueryRunner();await q.connect();await q.startTransaction()
  try{
   const id=randomUUID(),owner=randomUUID()
   await q.query("INSERT INTO hz_fop_collected_batches(id,workspace_owner_id,tenant_id,company_id,state,source_as_of) VALUES($1,$2,'revision-test','100000','active',now())",[id,owner])
   const version=()=>localQueryRevision(q,'chain:'+id),before=await version()
   await q.query("INSERT INTO hz_fop_collected_orders(batch_id,source_id,order_number,search_text,display,raw) SELECT $1,n::text,'test','test','{}','{}' FROM generate_series(1,200) n",[id])
   const inserted=await version();expect(inserted).not.toBe(before)
   const count=Number((await q.query("SELECT revision FROM public.hz_local_query_revisions WHERE key=$1",['chain:'+id]))[0].revision);expect(count).toBe(1)
   await q.query('UPDATE hz_fop_collected_orders SET raw=raw WHERE batch_id=$1',[id]);expect(await version()).toBe(inserted)
   await q.query("UPDATE hz_fop_collected_orders SET raw='{\"id\":\"changed\"}' WHERE batch_id=$1 AND source_id='1'",[id]);expect(await version()).not.toBe(inserted)
   const changed=await version()
   await q.query("INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,search_text,display,raw,captured_at) VALUES($1,'api_bill_relations','receipt','test','{}','{}',now())",[id]);expect(await version()).toBe(changed)
   await q.query('DELETE FROM hz_fop_collected_orders WHERE batch_id=$1',[id]);expect(await version()).not.toBe(changed)
  }finally{await q.rollbackTransaction();await q.release()}
 })

 it('reuses a real graph without scanning inputs, then rebuilds after actual input changes',async()=>{
  const q=db.createQueryRunner();await q.connect();await q.startTransaction()
  try{
   const id=randomUUID(),owner=randomUUID()
   await q.query("INSERT INTO users(id,email,password,username) VALUES($1,$2,'test-only','graph test')",[owner,owner+'@example.invalid'])
   await q.query("INSERT INTO hz_fop_collected_batches(id,workspace_owner_id,tenant_id,company_id,state,source_as_of) VALUES($1,$2,'revision-graph','100000','active','2026-12-09T00:00:00Z')",[id,owner])
   const raw={id:'1',billno:'TO1',org_id:'100000',hzkj_orders_billentry:[{id:'line1',hzkj_qty:'1'}]}
   await q.query("INSERT INTO hz_fop_collected_orders(batch_id,source_id,order_number,search_text,display,raw) VALUES($1,'1','TO1','','{}',$2)",[id,JSON.stringify(raw)])
   expect(await rebuildCollectedChain(q.manager,id)).toMatchObject({reused:false,documents:1})
   const spy=jest.spyOn(q.manager,'query')
   expect(await rebuildCollectedChain(q.manager,id)).toMatchObject({reused:true,documents:1})
   expect(spy.mock.calls.some(([sql])=>sql.includes('SELECT source_id,raw,display'))).toBe(false);spy.mockRestore()
   await q.query("UPDATE hz_fop_collected_orders SET raw=raw||'{\"billstatus\":\"C\"}' WHERE batch_id=$1",[id])
   expect(await rebuildCollectedChain(q.manager,id)).toMatchObject({reused:false,documents:1})
   expect(await rebuildCollectedChain(q.manager,id)).toMatchObject({reused:true,documents:1})
   await q.query("UPDATE hz_fop_collected_batches SET company_id='200000' WHERE id=$1",[id])
   await expect(rebuildCollectedChain(q.manager,id)).rejects.toThrow('collected_chain_scope_changed')
  }finally{await q.rollbackTransaction();await q.release()}
 })

})
