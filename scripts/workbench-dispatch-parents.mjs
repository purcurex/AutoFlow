import {validateCatalogueIdBatch} from './workbench-authorized-catalog-capture.mjs'
import {fatalRelationRead} from './workbench-automatic-relations.mjs'

/** Resolve exact source parents only; never infer ancestry from products or money. */
export async function resolveDispatchParents({rows,db,batchId,scope,query,normalize,limit=10,checkedAt={}}){
 if(!Number.isInteger(limit)||limit<1||limit>10)throw Error('parent_budget_invalid')
 const numbers=[...new Set(rows.map(r=>r.hzkj_order_no).filter(n=>typeof n==='string'&&n.trim()))]
 if(!numbers.length)return {rows:[],unresolved:[],checkedNumbers:[]}
 const local=await db.query('SELECT order_number FROM hz_fop_collected_orders WHERE batch_id=$1 AND order_number=ANY($2::text[])',[batchId,numbers])
 const known=new Set(local.map(r=>r.order_number)),missing=numbers.filter(n=>!known.has(n)).sort((a,b)=>(Date.parse(checkedAt[a])||0)-(Date.parse(checkedAt[b])||0)),ids=new Map(),unresolved=[]
 const checkedNumbers=missing.slice(0,limit)
 for(const number of missing.slice(0,limit)){
  try{
   const response=await query({operation:'bill-relations',orderNo:number,level:'BILL',saveResponse:true})
   if(!response.report?.success)throw Error(response.report?.errorCategory??'parent_relation_failed')
   const raw=JSON.parse(response.raw).data,rootId=raw.orderId??raw.billId
   const graph=normalize(raw,{id:rootId,number,kind:'fulfillment'},new Date().toISOString())
   if(!graph.complete)throw Error('parent_relation_incomplete')
   if(ids.has(rootId)&&ids.get(rootId)!==number)throw Error('parent_identity_conflict')
   ids.set(rootId,number)
  }catch(error){if(fatalRelationRead(error.message))throw error;unresolved.push({number,reason:String(error.message).slice(0,150)})}
 }
 unresolved.push(...missing.slice(limit).map(number=>({number,reason:'parent_budget_deferred'})))
 if(!ids.size)return {rows:[],unresolved,checkedNumbers}
 try{
  const response=await query({operation:'order-list',orgNumber:scope.orgNumber,ids:[...ids.keys()],pageNo:1,pageSize:100,saveResponse:true})
  if(!response.report?.success)throw Error(response.report?.errorCategory??'parent_detail_failed')
  const parents=validateCatalogueIdBatch(JSON.parse(response.raw),[...ids.keys()],100,scope)
  if(parents.some(r=>r.billno!==ids.get(r.id)))throw Error('parent_number_mismatch')
  return {rows:parents,unresolved,checkedNumbers}
 }catch(error){if(fatalRelationRead(error.message))throw error;return {rows:[],checkedNumbers,unresolved:[...unresolved,...[...ids.values()].map(number=>({number,reason:String(error.message).slice(0,150)}))]}}
}
