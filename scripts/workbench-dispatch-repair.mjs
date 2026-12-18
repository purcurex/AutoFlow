#!/usr/bin/env node
import {mkdirSync,writeFileSync,readFileSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {createRequire} from 'node:module'
import {readSyncConfig,syncScope,syncDatabaseOptions,syncRuntimeRequire} from './workbench-sync-runtime.mjs'
import {prepareTimestampPagedExecution} from './workbench-timestamp-sync.mjs'
import {scheduledProfile,scheduledPageQuery} from './workbench-scheduled-sync.mjs'
import {budgetedFetch} from './fop-budgeted-fetch.mjs'
import {runQuery} from './fop-workbench-openapi.mjs'
import {getToken} from './fop-openapi-smoke.mjs'
import {refreshRelations} from './workbench-automatic-relations.mjs'
import {validateCatalogueDirectory,validateCatalogueIdBatch} from './workbench-authorized-catalog-capture.mjs'

export function repairPlan(rows,directory,month){
 const ds=rows.filter(r=>r.kind==='dispatch'),by=new Map(),known=new Set(ds.map(r=>r.id))
 for(const d of ds){const linked=by.get(d.parent)||[];linked.push(d);by.set(d.parent,linked)}
 const missing=[],unsettled=[],ids=new Set(directory.filter(id=>!known.has(id))),directorySet=new Set(directory),absent=[]
 for(const o of rows.filter(r=>r.kind==='fulfillment'&&r.paid_month===month&&r.receipt==='1')){
  const linked=by.get(o.number)||[]
  if(!linked.length)missing.push(o)
  else if(linked.every(d=>!d.freight_month&&!(Number(d.amount)>0))){unsettled.push(o);for(const d of linked){if(directorySet.has(d.id))ids.add(d.id);else absent.push(d.id)}}
 }
 return {month,missing,unsettled,ids:[...ids].sort((a,b)=>BigInt(a)<BigInt(b)?-1:1),directoryCount:directory.length,newDispatches:directory.filter(id=>!known.has(id)).length,absent:[...new Set(absent)]}
}
export function sourceTime(value){return !value?null:/Z$|[+-]\d\d:\d\d$/.test(value)?value:value.replace(' ','T')+'+08:00'}
export function compareRepair(old,raw){
 if(!old)return 'new_document'
 const keys=['hzkj_order_no','hzkj_customer_id','hzkj_actual_freight','hzkj_actual_freight_time','hzkj_textfield1','hzkj_bizoperator_id','billstatus']
 const comparable=(key,value)=>{
  if(value===undefined||value===null||value==='')return null
  if(key==='hzkj_actual_freight_time'){const at=Date.parse(sourceTime(value));return Number.isFinite(at)?at:value}
  if(key==='hzkj_actual_freight'&&Number.isFinite(Number(value)))return Number(value)
  return value
 }
 const changed=keys.filter(k=>JSON.stringify(comparable(k,old[k]))!==JSON.stringify(comparable(k,raw[k])))
 return {changed,modifiedTimeAdvanced:Date.parse(sourceTime(raw.modifytime)||'')>Date.parse(sourceTime(old.modifytime)||'')}
}
export function validateDispatchRepairFields(rows){
 for(const row of rows)for(const field of ['hzkj_order_no','hzkj_actual_freight','hzkj_actual_freight_time','hzkj_textfield1','billstatus'])
  if(!Object.hasOwn(row,field))throw Error('dispatch_repair_missing_'+field)
 return rows
}
export async function stageDispatchRepair(session,docs,capturedAt=new Date().toISOString()){
 const checkpoint=await session.checkpoint(),run=await session.start('reconcile',null,null)
 try{
  for(let i=0;i<docs.length;i+=100)await session.stage(run,docs.slice(i,i+100),{source:'dispatch_repair',page:i/100})
  return await session.commit(run,checkpoint,[],false,{protocol:'authorized_company_catalogue',selectionTime:'created',complete:false,capturedAt,deletionDetection:'not_inferred'})
 }catch(error){await session.fail(run,'dispatch_repair_failed');throw error}
}
async function facts(db,batchId){return db.query(`SELECT source_id id,entity_type kind,document_number number,raw->>'hzkj_order_no' parent,
 to_char(paid_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM') paid_month,raw->>'hzkj_receipt_status' receipt,
 to_char(occurred_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM') freight_month,raw->>'hzkj_actual_freight' amount,
 raw->>'hzkj_orderstatus' status FROM hz_fop_collected_analytics_facts WHERE batch_id=$1 AND entity_type IN ('fulfillment','dispatch')`,[batchId])}
async function main(){
 const [mode,month,directory]=process.argv.slice(2)
 if(mode!=='--execute'||!/^\d{4}-\d{2}$/.test(month??'')||!directory)throw Error('usage: --execute YYYY-MM private-output-directory')
 const config=readSyncConfig(),scope=syncScope(config),rt=syncRuntimeRequire(config),require=createRequire(import.meta.url)
 const db=await new(require('typeorm').DataSource)(syncDatabaseOptions(config)).initialize(),q=db.createQueryRunner(),out=resolve(directory)
 mkdirSync(out,{recursive:true,mode:0o700});const save=(name,value)=>writeFileSync(resolve(out,name),JSON.stringify(value,null,2),{mode:0o600})
 let lockKey,locked=false
 try{
  await q.connect();lockKey=`timestamp-scheduled:${scope.tenantId}:${scope.companyId}`
  for(let attempt=0;attempt<360;attempt++){const [lock]=await q.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) acquired',[lockKey]);if(lock.acquired){locked=true;break}if(attempt%6===0)console.log(JSON.stringify({phase:'waiting_for_company_sync'}));await new Promise(r=>setTimeout(r,10000))}if(!locked)throw Error('timestamp_scope_busy')
  const batches=await db.query("SELECT id FROM hz_fop_collected_batches WHERE state='active' AND tenant_id=$1 AND company_id=$2",[scope.tenantId,scope.companyId]);if(batches.length!==1)throw Error('active_batch_ambiguous');const batchId=batches[0].id
  const enabled=()=>readSyncConfig().FOP_QUERIES_PAUSED!=='true',request=budgetedFetch(config),{KingdeeFopDataProvider}=rt('fop-data/fop-kingdee.provider'),provider=new KingdeeFopDataProvider({get:k=>config[k]},request)
  const prepared=await prepareTimestampPagedExecution(config,scheduledProfile('hzkj_orders',config),{getConnection:()=>provider.getConnectionContext(),acquireToken:v=>getToken(v,request),query:(v,p)=>scheduledPageQuery({parameters:p,enabled,query:()=>runQuery(v,p,request)})})
  const directoryResult=await prepared.query({operation:'bill-ids',orgNumber:scope.orgNumber,billType:'shipment',saveResponse:true})
  if(!directoryResult.report.success)throw Error('dispatch_directory_'+directoryResult.report.errorCategory)
  const body=JSON.parse(directoryResult.raw),ids=validateCatalogueDirectory(body,scope.orgNumber,'shipment');save('source-directory.json',body)
  const planFile=resolve(out,'plan.json');let plan
  if(existsSync(planFile)){plan=JSON.parse(readFileSync(planFile));if(plan.batchId!==batchId||plan.month!==month||plan.tenantId!==scope.tenantId)throw Error('repair_resume_scope_mismatch')}
  else{plan={...repairPlan(await facts(db,batchId),ids,month),batchId,tenantId:scope.tenantId,createdAt:new Date().toISOString()};save('plan.json',plan)}
  const report={requested:plan.ids.length,captured:0,failures:[],newDocuments:0,changed:0,unchanged:0,changedWithoutTimeAdvance:[],sourceStillUnsettled:0}
  console.log(JSON.stringify({phase:'plan',requested:plan.ids.length,newDispatches:plan.newDispatches,missingOrders:plan.missing.length,unsettledOrders:plan.unsettled.length}))
  const {TimestampPostgresStore,flushTimestampProjections}=rt('workbench-replica/timestamp-postgres'),{validateTimestampDocument}=rt('workbench-replica/timestamp-sync'),identity={batchId,tenantId:scope.tenantId,companyId:scope.companyId,entityCode:'hzkj_deliver_bill'}
  for(let offset=0;offset<plan.ids.length;offset+=100){
   if(!enabled())throw Error('fop_queries_paused');const batch=plan.ids.slice(offset,offset+100),file=`page-${String(offset/100).padStart(4,'0')}.json`
   let page
   if(existsSync(resolve(out,file)))page=JSON.parse(readFileSync(resolve(out,file)))
   else{const response=await prepared.query({operation:'dispatch',orgNumber:scope.orgNumber,ids:batch,pageNo:1,pageSize:100,saveResponse:true});if(!response.report.success){save('report.json',{...report,stoppedAt:offset,error:response.report.errorCategory});throw Error('dispatch_detail_'+response.report.errorCategory)}page=JSON.parse(response.raw)}
   const rows=validateDispatchRepairFields(validateCatalogueIdBatch(page,batch,100,scope));save(file,page)
   const before=await db.query("SELECT source_id,raw FROM hz_fop_collected_analytics_facts WHERE batch_id=$1 AND entity_type='dispatch' AND source_id=ANY($2::text[])",[batchId,batch]);if(!existsSync(resolve(out,'before-'+file)))save('before-'+file,before)
   const old=new Map(before.map(x=>[x.source_id,x.raw]));for(const r of rows){const diff=compareRepair(old.get(r.id),r);if(diff==='new_document')report.newDocuments++;else if(diff.changed.length){report.changed++;if(!diff.modifiedTimeAdvanced)report.changedWithoutTimeAdvance.push({id:r.id,fields:diff.changed})}else report.unchanged++;if(!(Number(r.hzkj_actual_freight)>0)&&!r.hzkj_actual_freight_time)report.sourceStillUnsettled++}
   const docs=rows.map(raw=>({id:raw.id,companyId:scope.companyId,createdAt:sourceTime(raw.createtime),modifiedAt:sourceTime(raw.modifytime),raw}));for(const d of docs)validateTimestampDocument(d,identity)
   const merged=await new TimestampPostgresStore(db,undefined,true).exclusive(identity,session=>stageDispatchRepair(session,docs))
   report.merge??={inserted:0,updated:0,unchanged:0,keptNewer:0,sameTimeChanged:0};for(const k of Object.keys(report.merge))report.merge[k]+=merged[k]??0;
   report.captured+=rows.length;save('report.json',report);console.log(JSON.stringify({phase:'captured',captured:report.captured,total:plan.ids.length}))
  }
  console.log(JSON.stringify({phase:'publishing'}));report.projection=await flushTimestampProjections(db,identity,event=>console.log(JSON.stringify(event)))
  // Prioritize both original cohorts without claiming a complete API relationship graph.
  const roots=[...new Set([...plan.missing,...plan.unsettled].map(x=>x.id))]
  await db.query(`INSERT INTO hz_fop_relation_refresh(batch_id,root_kind,root_id,root_number,requested_version,published_version)
   SELECT batch_id,'fulfillment',source_id,order_number,1,-1 FROM hz_fop_collected_orders WHERE batch_id=$1 AND source_id=ANY($2::text[])
   ON CONFLICT(batch_id,root_kind,root_id) DO UPDATE SET requested_version=hz_fop_relation_refresh.requested_version+1,next_attempt_at=now()`,[batchId,roots])
  save('report.json',report)
  if(!report.projection.available)throw Error('dispatch_projection_unavailable')
  report.pendingProjection=report.projection.blocked.filter(item=>plan.ids.includes(item.sourceId)&&item.entityCode===identity.entityCode)
  const remainingOrders=repairPlan(await facts(db,batchId),ids,month).missing
  const remaining=remainingOrders.map(o=>o.number)
  if(remaining.length){
   const {normalizeApiRelations}=rt('workbench-replica/collected-api-relations'),discovered=new Set()
   mkdirSync(resolve(out,'relations'),{recursive:true,mode:0o700})
   report.relations=await refreshRelations({db,batchId,numbers:remaining,limit:Math.min(2000,remaining.length),enabled,normalize:normalizeApiRelations,query:async parameters=>{
    const response=await prepared.query(parameters)
    if(response.raw){const raw=JSON.parse(response.raw);save('relations/'+parameters.orderNo.replace(/[^A-Za-z0-9_-]/g,'_')+'.json',raw);if(response.report.success){const root=remainingOrders.find(o=>o.number===parameters.orderNo);const graph=normalizeApiRelations(raw.data,{id:root.id,number:root.number,kind:'fulfillment'},new Date().toISOString());if(graph.complete)for(const node of graph.documents)if(node.entity==='hzkj_deliver_bill')discovered.add(node.sourceId)}}
    console.log(JSON.stringify({phase:'relation_checked',order:parameters.orderNo,success:response.report.success}));return response
   }})
   const local=new Set((await db.query("SELECT source_id FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type='dispatch'",[batchId])).map(x=>x.source_id));const missingIds=[...discovered].filter(id=>!local.has(id));report.relationDiscoveredIds=missingIds
   for(let i=0;i<missingIds.length;i+=100){const requested=missingIds.slice(i,i+100),response=await prepared.query({operation:'dispatch',orgNumber:scope.orgNumber,ids:requested,pageNo:1,pageSize:100,saveResponse:true});if(!response.report.success)throw Error('relation_dispatch_'+response.report.errorCategory);const body=JSON.parse(response.raw),rows=validateDispatchRepairFields(validateCatalogueIdBatch(body,requested,100,scope));save('relation-dispatch-'+i+'.json',body);const docs=rows.map(raw=>({id:raw.id,companyId:scope.companyId,createdAt:sourceTime(raw.createtime),modifiedAt:sourceTime(raw.modifytime),raw}));for(const d of docs)validateTimestampDocument(d,identity);await new TimestampPostgresStore(db,undefined,true).exclusive(identity,session=>stageDispatchRepair(session,docs))}
   if(missingIds.length)report.relationProjection=await flushTimestampProjections(db,identity,event=>console.log(JSON.stringify(event)))
  }
  report.after=repairPlan(await facts(db,batchId),ids,month);save('after.json',report.after);delete report.after
  const {publishReadSnapshot}=rt('workbench-replica/published-read-store');report.publication=await publishReadSnapshot(db,batchId);report.completedAt=new Date().toISOString();save('report.json',report);console.log(JSON.stringify({phase:'complete',requested:report.requested,captured:report.captured,pendingProjection:report.pendingProjection.length,relations:report.relations,publication:report.publication,completedAt:report.completedAt}))
 }finally{if(locked)await q.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[lockKey]);await q.release();await db.destroy()}
}
if(process.argv[1]&&resolve(process.argv[1])===resolve('scripts/workbench-dispatch-repair.mjs'))main().catch(e=>{console.error(e.message);process.exitCode=1})
