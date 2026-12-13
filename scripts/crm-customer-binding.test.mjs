import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
require('ts-node').register({project:'backend/tsconfig.json',transpileOnly:true})
const {DataSource}=require('typeorm')
const uid=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`
test('CRM customer identity and current ownership survive sync and revoke access on reassignment',async()=>{
 const {CrmCustomerBinding1796600000000}=require('../backend/src/database/migrations/1796600000000-CrmCustomerBinding.ts')
 const root=mkdtempSync(join(tmpdir(),'hz-crm-')),data=join(root,'data'),run=(cmd,args)=>execFileSync(cmd,args,{stdio:'pipe'})
 let db,started=false
 try {
  run('initdb',['-D',data,'-A','trust','--no-locale','-U','crm_test'])
  run('pg_ctl',['-D',data,'-l',join(root,'server.log'),'-o',`-F -p 55507 -k ${root} -c listen_addresses=''`,'-w','start']);started=true
  db=await new DataSource({type:'postgres',host:root,port:55507,username:'crm_test',database:'postgres'}).initialize()
  await db.query(`CREATE TABLE users(id uuid PRIMARY KEY,username text,account_disabled boolean DEFAULT false,fop_tenant_id text,fop_user_id text);
   CREATE TABLE leads(id uuid PRIMARY KEY,owner_user_id uuid,brand_name text,country text,store_url text,category text,city text,current_follow_up text,next_follow_up_plan text);
   CREATE TABLE lead_contacts(lead_id uuid,type text,value text,is_primary boolean,created_at timestamptz);
   CREATE TABLE organization_employees(id uuid PRIMARY KEY,owner_user_id uuid,account_id uuid,name text,archived_at timestamptz,created_at timestamptz DEFAULT now());
   CREATE TABLE hz_fop_connections(id uuid PRIMARY KEY,workspace_owner_id uuid,tenant_id text,status text,capabilities jsonb DEFAULT '{}');
   CREATE TABLE hz_fop_companies(connection_id uuid,source_company_id text,enabled boolean);
   CREATE TABLE hz_fop_employee_bindings(id uuid PRIMARY KEY,connection_id uuid,local_account_id uuid,enabled boolean,state text,directory_verified_at timestamptz,employee_master_id text,person_record_id text,employee_number text,evidence jsonb DEFAULT '{}');
   CREATE TABLE hz_fop_collected_batches(id uuid PRIMARY KEY,workspace_owner_id uuid,tenant_id text,company_id text,state text);
   CREATE TABLE hz_fop_collected_customer_registrations(batch_id uuid,source_id text,company_id text,source_entity text,source_owner_user_id text,created_at timestamptz,raw jsonb,captured_at timestamptz,PRIMARY KEY(batch_id,source_id));`)
  const {LocalOpportunities1795061000000}=require('../backend/src/database/migrations/1795061000000-LocalOpportunities.ts')
  await new LocalOpportunities1795061000000().up(db)
  await new CrmCustomerBinding1796600000000().up(db)
  await db.query("INSERT INTO users VALUES($1,'A',false,'tenant','900'),($2,'B',false,'tenant','901'),($3,'Admin',false,null,null)",[uid(1),uid(2),uid(9)])
  await db.query("INSERT INTO organization_employees VALUES($1,$3,$1,'A',null,now()),($2,$3,$2,'B',null,now())",[uid(1),uid(2),uid(9)])
  await db.query("INSERT INTO hz_fop_connections(id,workspace_owner_id,tenant_id,status) VALUES($1,$2,'tenant','active')",[uid(5),uid(9)])
  await db.query("INSERT INTO hz_fop_companies VALUES($1,'company',true)",[uid(5)])
  await db.query("INSERT INTO hz_fop_employee_bindings(id,connection_id,local_account_id,enabled,state,directory_verified_at,employee_master_id,person_record_id,employee_number) VALUES($1,$3,$1,true,'directory_verified',now(),'700','800','A'),($2,$3,$2,true,'directory_verified',now(),'701','801','B')",[uid(1),uid(2),uid(5)])
  await db.query("INSERT INTO hz_fop_collected_batches VALUES($1,$2,'tenant','company','active')",[uid(10),uid(9)])
  const insert=async(batch,owner)=>db.query("INSERT INTO hz_fop_collected_customer_registrations VALUES($1,'100','company','hzkj_member_customer',$2,now(),$3,now())",[batch,owner,{name:'Shared customer',number:'KH100',hzkj_shop_entry:[{id:'entry',hzkj_shop_id:'shop',hzkj_shop_name:'Store'}]}])
  await insert(uid(10),'900')
  const first=(await db.query('SELECT * FROM crm_customer_directory'))[0]
  assert.equal(first.owner_user_id,uid(1));assert.equal(first.name,'Shared customer')
  await db.query("UPDATE hz_fop_collected_batches SET state='archived'")
  await db.query("INSERT INTO hz_fop_collected_batches VALUES($1,$2,'tenant','company','active')",[uid(11),uid(9)])
  await insert(uid(11),'901')
  const next=(await db.query('SELECT * FROM crm_customer_directory'))[0]
  assert.equal(next.id,first.id);assert.equal(next.owner_user_id,uid(2))
  await db.query('UPDATE hz_fop_employee_bindings SET enabled=false WHERE local_account_id=$1',[uid(2)])
  assert.equal((await db.query('SELECT owner_user_id FROM crm_customer_directory'))[0].owner_user_id,null)
  await db.query('UPDATE hz_fop_employee_bindings SET enabled=true WHERE local_account_id=$1',[uid(2)])
  await db.query(`ALTER TABLE users ADD COLUMN business_department_id text, ADD COLUMN organization_workspace_owner_id uuid;
    ALTER TABLE organization_employees ADD COLUMN department_id uuid;
    CREATE TABLE organization_nodes(id uuid PRIMARY KEY,owner_user_id uuid,name text)`)
  const {OpportunityCustomerCodes1796950000000}=require('../backend/src/database/migrations/1796950000000-OpportunityCustomerCodes.ts')
  await db.transaction(manager=>new OpportunityCustomerCodes1796950000000().up(manager))
  const {initializeCustomerOpportunities}=require('../backend/src/modules/opportunities/customer-initialization.ts')
  const dry=await initializeCustomerOpportunities(db,uid(1),[uid(9)],false)
  assert.equal(dry.created,0);assert.equal(dry.planned,1)
  const one=await initializeCustomerOpportunities(db,uid(1),[uid(9)],true)
  assert.equal(one.created,1)
  const again=await initializeCustomerOpportunities(db,uid(1),[uid(9)],true)
  assert.equal(again.created,0);assert.equal(again.existing,1)
  const op=(await db.query('SELECT * FROM local_opportunities'))[0]
  assert.equal(op.owner_user_id,uid(2));assert.equal(op.source_lead_id,null);assert.equal(op.stage,null);assert.equal(op.monthly_amount,null)
  const {OpportunitiesService}=require('../backend/src/modules/opportunities/opportunities.service.ts')
  const actors=new Map([1,2].map(n=>[uid(n),{id:uid(n),role:'user',businessRole:'salesperson',chartPermissions:[],fopTenantId:'tenant',accountDisabled:false,sessionVersion:0}]))
  const wrap=store=>({query:store.query.bind(store),getRepository:()=>({findOne:async({where})=>actors.get(where.id)}),transaction:fn=>store.transaction(manager=>fn(wrap(manager)))})
  const service=new OpportunitiesService(wrap(db))
  assert.equal((await service.list(uid(1),{})).total,0)
  assert.equal((await service.list(uid(2),{})).total,1)
  await assert.rejects(()=>service.detail(uid(1),op.id),/商机不存在/)
  assert.equal((await service.customers(uid(1),{})).total,0)
  assert.equal((await service.customers(uid(2),{})).total,1)
  assert.equal((await service.customer(uid(2),first.id)).number,'KH100')
  await assert.rejects(()=>service.customer(uid(1),first.id),/客户不存在/)
  await assert.rejects(()=>service.customersForLeads(uid(1),{leadIds:'invalid'}),/编号格式/)
  await assert.rejects(()=>service.fromCustomer(uid(1),first.id),/客户不存在/)
  const same=await service.fromCustomer(uid(2),first.id);assert.equal(same.id,op.id)
  const unbound=await service.create(uid(1),{customerName:'Prospect'})
  assert.match(unbound.localCustomerCode,/^SJ[0-9]{6}$/)
  assert.equal((await service.list(uid(1),{search:unbound.localCustomerCode})).items[0].id,unbound.id)
  await assert.rejects(()=>service.bindCustomer(uid(1),unbound.id,{customerId:first.id,version:1,reason:'Test'}),/客户不存在/)
  await db.query("UPDATE hz_fop_collected_customer_registrations SET source_owner_user_id='900' WHERE batch_id=$1",[uid(11)])
  assert.equal((await service.list(uid(2),{})).total,0)
  assert.equal((await service.detail(uid(1),op.id)).ownerUserId,uid(1))
  await assert.rejects(()=>service.update(uid(2),op.id,{version:1,customerName:'Wrong'}),/商机不存在/)
  const bound=await service.bindCustomer(uid(1),unbound.id,{customerId:first.id,version:1,reason:'Confirmed by owner'})
  assert.equal(bound.customerName,'Shared customer');assert.equal(bound.bindingHistory.length,1)
  assert.equal(bound.localCustomerCode,unbound.localCustomerCode)
  assert.equal((await service.list(uid(1),{search:'KH100'})).items.length,2)
  await assert.rejects(()=>service.bindCustomer(uid(1),unbound.id,{customerId:first.id,version:1,reason:'Stale'}),/商机/)
  const kept=await service.update(uid(1),unbound.id,{version:bound.version,customerName:'Fake name',currentFollowUp:'Contacted'})
  assert.equal(kept.customerName,'Shared customer');assert.equal(kept.currentFollowUp,'Contacted')
  await db.query("INSERT INTO leads(id,owner_user_id,brand_name,country) VALUES($1,$3,'Lead 1','US'),($2,$3,'Lead 2','US')",[uid(101),uid(102),uid(1)])
  const converted=await service.fromLead(uid(1),uid(101),{customerId:first.id,opportunityId:op.id})
  assert.equal(converted.id,op.id)
  assert.equal((await service.fromLead(uid(1),uid(101),{})).id,op.id)
  assert.equal((await service.fromLead(uid(1),uid(102),{customerId:first.id,opportunityId:op.id})).id,op.id)
  const linked=await service.customersForLeads(uid(1),{leadIds:[uid(101),uid(102)].join(',')})
  assert.equal(linked.items.length,2);assert.equal(linked.items[0].customer.name,'Shared customer')
  assert.equal((await service.customersForLeads(uid(2),{leadIds:uid(101)})).items.length,0)
  assert.equal((await db.query('SELECT count(*)::int n FROM crm_opportunity_leads'))[0].n,2)
  assert.equal((await service.detail(uid(1),op.id)).sourceLeads.length,2)
  await db.query("INSERT INTO leads(id,owner_user_id,brand_name,country) VALUES($1,$2,'Unbound source','US')",[uid(103),uid(1)])
  const prior=await service.fromLead(uid(1),uid(103),{})
  await assert.rejects(()=>service.fromLead(uid(1),uid(103),{customerId:first.id}),/已生成商机/)
  const legacy=await service.bindCustomer(uid(1),prior.id,{customerId:first.id,version:prior.version,reason:'Verify source access'})
  await db.query("UPDATE hz_fop_collected_customer_registrations SET raw=raw||'{\"hzkj_country_number\":\"FR\"}'::jsonb WHERE batch_id=$1",[uid(11)])
  assert.equal((await service.list(uid(1),{country:'FR'})).total,3)
  await db.query("UPDATE hz_fop_collected_customer_registrations SET source_owner_user_id='901' WHERE batch_id=$1",[uid(11)])
  const moved=await service.detail(uid(2),op.id)
  assert.equal(moved.sourceLeads.length,0);assert.equal(moved.sourceLeadId,null);assert.equal(moved.sourceLeadName,null)
  const legacyMoved=await service.detail(uid(2),prior.id);assert.equal(legacyMoved.sourceLeadId,null);assert.equal(legacyMoved.sourceLeadName,null)
  await db.query("UPDATE hz_fop_collected_customer_registrations SET source_owner_user_id='900' WHERE batch_id=$1",[uid(11)])

  await assert.rejects(()=>service.fromLead(uid(2),uid(101),{}),/线索不存在/)
  await service.remove(uid(1),prior.id,legacy.version)
  assert.equal((await db.query('SELECT count(*)::int n FROM local_opportunities WHERE deleted_at IS NULL'))[0].n,2)
  await db.query('UPDATE hz_fop_collected_customer_registrations SET raw=raw||$2::jsonb WHERE batch_id=$1',[uid(11),{hzkj_country_number:'002',hzkj_country_name:'United States'}])
  assert.equal((await service.list(uid(1),{country:'US'})).total,2)
  await db.query("INSERT INTO hz_fop_collected_customer_registrations VALUES($1,'101','company','hzkj_member_customer','900',now(),$2,now())",[uid(11),{name:'Second customer',number:'KH101'}])
  const second=(await db.query("SELECT id FROM crm_customer_directory WHERE source_id='101'"))[0]
  await service.bindCustomer(uid(1),op.id,{customerId:second.id,version:1,reason:'Reassigned project'})
  await service.bindCustomer(uid(1),unbound.id,{customerId:second.id,version:kept.version,reason:'Reassigned second project'})
  const replay=await initializeCustomerOpportunities(db,uid(1),[uid(9)],true)
  assert.equal(replay.created,1,'initialization must repair a customer whose former opportunity was rebound')
  const originalNow=(await db.query('SELECT id,version FROM local_opportunities WHERE customer_id=$1 AND deleted_at IS NULL',[first.id]))[0]
  await Promise.all([
    service.bindCustomer(uid(1),originalNow.id,{customerId:second.id,version:originalNow.version,reason:'Concurrent swap 1'}),
    service.bindCustomer(uid(1),op.id,{customerId:first.id,version:2,reason:'Concurrent swap 2'})
  ])
  await db.query("UPDATE hz_fop_collected_customer_registrations SET source_owner_user_id=null WHERE batch_id=$1 AND source_id='100'",[uid(11)])
  assert.equal((await initializeCustomerOpportunities(db,uid(1),[uid(9)],false)).skipped.length,1)
 } finally {if(db?.isInitialized)await db.destroy();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);rmSync(root,{recursive:true,force:true})}
})
