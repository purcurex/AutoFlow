import {validateCatalogueDirectory,validateCatalogueIdBatch} from './workbench-authorized-catalog-capture.mjs'
import {syncScope,syncRuntimeRequire} from './workbench-sync-runtime.mjs'
import {sourceTime,stageDispatchRepair,validateDispatchRepairFields} from './workbench-dispatch-repair.mjs'
import {fatalRelationRead} from './workbench-automatic-relations.mjs'
import {resolveDispatchParents} from './workbench-dispatch-parents.mjs'

export function dispatchCompensationIds(directory,local){
 const byId=new Map(local.map(row=>[row.id,row]))
 return directory.filter(id=>{const row=byId.get(id);return !row||!row.parent||row.parentMissing===true||!row.confirmed||!(Number(row.amount)>0)})
}
/** Caller holds the company scheduler lock. Full IDs are cheap; bodies are bounded and resumable. */
export async function compensateDispatches({config,db,batchId,query,enabled=()=>true,manual=false,limit=500,now=()=>new Date(),publish}){
 if(!Number.isInteger(limit)||limit<1||limit>500)throw Error('dispatch_compensation_budget_invalid')
 const scope=syncScope(config)
 const [batch]=await db.query("SELECT metadata FROM hz_fop_collected_batches WHERE id=$1 AND tenant_id=$2 AND company_id=$3 AND state='active'",[batchId,scope.tenantId,scope.companyId]);if(!batch)throw Error('dispatch_compensation_scope_changed')
 let state=batch.metadata?.dispatchCompensation??{},processed=0
 if(!manual&&Date.parse(state.nextAttemptAt)>now().getTime())return {operation:'dispatch-compensation',status:'backoff',processed:0}
 const save=()=>db.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{dispatchCompensation}',$2::jsonb) WHERE id=$1 AND state='active'",[batchId,JSON.stringify(state)])
 try{
  if(!enabled())return {operation:'dispatch-compensation',status:'paused',processed:0}
  if(!state.ids?.length||state.offset>=state.ids.length){
   if(Date.parse(state.nextCycleAt)>now().getTime())return {operation:'dispatch-compensation',status:'not_due',processed:0}
   const response=await query({operation:'bill-ids',orgNumber:scope.orgNumber,billType:'shipment',saveResponse:true})
   if(!response.report?.success)throw Error(response.report?.errorCategory??'dispatch_directory_failed')
   const ids=validateCatalogueDirectory(JSON.parse(response.raw),scope.orgNumber,'shipment')
   const local=await db.query("SELECT source_id id,raw->>'hzkj_order_no' parent,raw->>'hzkj_actual_freight_time' confirmed,raw->>'hzkj_actual_freight' amount,NOT EXISTS(SELECT 1 FROM hz_fop_collected_orders o WHERE o.batch_id=f.batch_id AND o.order_number=f.raw->>'hzkj_order_no') AS \"parentMissing\" FROM hz_fop_collected_analytics_facts f WHERE batch_id=$1 AND entity_type='dispatch' AND company_id=$2",[batchId,scope.companyId])
   const pendingProjectionIds=state.pendingProjectionIds??[],directory=new Set(ids)
   state={ids:[...new Set([...dispatchCompensationIds(ids,local),...pendingProjectionIds.filter(id=>directory.has(id))])],pendingProjectionIds,parentChecks:state.parentChecks??{},offset:0,startedAt:now().toISOString(),directoryCount:ids.length,failures:0};await save()
  }
  const rows=[];let reconciledDirectory
  while(state.offset+rows.length<state.ids.length&&rows.length<limit&&enabled()){
   const requested=state.ids.slice(state.offset+rows.length,state.offset+Math.min(rows.length+100,limit))
   const response=await query({operation:'dispatch',orgNumber:scope.orgNumber,ids:requested,pageNo:1,pageSize:100,saveResponse:true})
   if(!response.report?.success)throw Error(response.report?.errorCategory??'dispatch_detail_failed')
   let details
   try{details=validateCatalogueIdBatch(JSON.parse(response.raw),requested,100,scope)}
   catch(error){
    if(error.message!=='catalog_id_batch_incomplete')throw error
    // Persisted queues can outlive the source directory. Never infer deletion from a short detail response alone.
    if(!reconciledDirectory){
    const fresh=await query({operation:'bill-ids',orgNumber:scope.orgNumber,billType:'shipment',saveResponse:true})
    if(!fresh.report?.success)throw Error(fresh.report?.errorCategory??'dispatch_directory_failed')
    reconciledDirectory=new Set(validateCatalogueDirectory(JSON.parse(fresh.raw),scope.orgNumber,'shipment'))
    }
    const absent=requested.filter(id=>!reconciledDirectory.has(id))
    if(!absent.length)throw error
    const removed=new Set(absent)
    // Retain already processed rows and unrelated pending IDs; only reconcile the failed request.
    state.ids=state.ids.filter((id,index)=>index<state.offset+rows.length||!removed.has(id))
    state.directoryRetiredCount=(state.directoryRetiredCount??0)+absent.length
    state.directoryReconciledAt=now().toISOString()
    await save()
    continue
   }
   rows.push(...validateDispatchRepairFields(details))
  }
  if(rows.length){
   if(!enabled())throw Error('fop_queries_paused')
   let publication
   if(publish)publication=await publish(rows)
   else{
    const rt=syncRuntimeRequire(config),{TimestampPostgresStore,flushTimestampProjections}=rt('workbench-replica/timestamp-postgres'),{validateTimestampDocument}=rt('workbench-replica/timestamp-sync')
    const identity={batchId,tenantId:scope.tenantId,companyId:scope.companyId,entityCode:'hzkj_deliver_bill'}
    const parents=await resolveDispatchParents({rows,db,batchId,scope,query,checkedAt:state.parentChecks,normalize:rt('workbench-replica/collected-api-relations').normalizeApiRelations})
    state.parentChecks??={};for(const number of parents.checkedNumbers)state.parentChecks[number]=now().toISOString()
    state.parentRepair={captured:parents.rows.length,unresolved:parents.unresolved,checkedAt:now().toISOString()}
    if(parents.rows.length){
     const parentIdentity={...identity,entityCode:'hzkj_orders'},parentDocs=parents.rows.map(raw=>({id:raw.id,companyId:scope.companyId,createdAt:sourceTime(raw.createtime),modifiedAt:sourceTime(raw.modifytime),raw}))
     for(const doc of parentDocs)validateTimestampDocument(doc,parentIdentity)
     await new TimestampPostgresStore(db,undefined,true).exclusive(parentIdentity,session=>stageDispatchRepair(session,parentDocs))
    }
    const docs=rows.map(raw=>({id:raw.id,companyId:scope.companyId,createdAt:sourceTime(raw.createtime),modifiedAt:sourceTime(raw.modifytime),raw}));for(const doc of docs)validateTimestampDocument(doc,identity)
    await new TimestampPostgresStore(db,undefined,true).exclusive(identity,session=>stageDispatchRepair(session,docs))
    publication=await flushTimestampProjections(db,identity)
   }
   if(publication?.available===false)throw Error('dispatch_projection_unavailable')
   // The publisher quarantines unresolved links. Keep a durable retry set without starving later IDs.
   const requestedIds=new Set(rows.map(row=>row.id))
   state.pendingProjectionIds=[...new Set([...(state.pendingProjectionIds??[]).filter(id=>!requestedIds.has(id)),...(publication?.blocked??[]).filter(item=>item.entityCode==='hzkj_deliver_bill'&&requestedIds.has(item.sourceId)).map(item=>item.sourceId)])]
   processed=rows.length;state.offset+=processed
  }
  state.failures=0;state.nextAttemptAt=null;state.lastError=null;state.checkedAt=now().toISOString()
  if(state.offset>=state.ids.length){state.nextCycleAt=new Date(now().getTime()+86400000).toISOString();state.completedCount=state.ids.length;state.ids=[];state.offset=0}
  await save();return {operation:'dispatch-compensation',status:'succeeded',processed,remaining:state.ids.length-state.offset,pendingProjection:state.pendingProjectionIds?.length??0}
 }catch(error){state.failures=(state.failures??0)+1;state.lastError=String(error.message).slice(0,150);state.nextAttemptAt=new Date(now().getTime()+Math.min(120,30*2**Math.min(state.failures-1,2))*60000).toISOString();await save();if(fatalRelationRead(error.message))throw error;return {operation:'dispatch-compensation',status:'failed',processed,error:state.lastError}}
}
