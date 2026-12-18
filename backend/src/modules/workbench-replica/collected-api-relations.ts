import { projectEntryAllocations } from './relation-entry-allocations'
import type { DataSource } from 'typeorm'
import { relationSnapshotCurrent } from './relation-refresh'
type Row=Record<string,any>
const id=(v:unknown)=>typeof v==='string'&&/^[1-9]\d{0,30}$/.test(v)
/** A BILL relation establishes document ancestry only, never SKU/quantity allocation. */
export function normalizeApiRelations(raw:Row,root:{id:string;number:string;kind:string},capturedAt:string){
 const entity=root.kind==='stock'?'hzkj_stock_order_new':'hzkj_orders'
 const rootId=raw?.billId??raw?.orderId,rootNo=raw?.billNo??raw?.orderNo
 if(raw?.orderId!==undefined&&raw.orderId!==rootId||raw?.orderNo!==undefined&&raw.orderNo!==rootNo||raw?.entity!==undefined&&raw.entity!==entity||raw?.billType!==undefined&&raw.billType!==(root.kind==='stock'?'stock':'platformOrder'))throw Error('relation_root_or_shape_invalid')
 if(!['BILL','ENTRY'].includes(raw?.level)||rootId!==root.id||rootNo!==root.number||!Array.isArray(raw.bills)||!Array.isArray(raw.links)||raw.bills.length>2000||raw.links.length>5000)throw Error('relation_root_or_shape_invalid')
 const nodes=new Map<string,Row>()
 for(const b of raw.bills){
  if(!id(b.billId)||typeof b.entity!=='string'||!(/^(?:hzkj|im)_[a-z0-9_]+$/.test(b.entity))||typeof b.billNo!=='string'||!b.billNo.trim())throw Error('relation_document_invalid')
  const key=b.entity+':'+b.billId
  if(nodes.has(key)&&nodes.get(key)!.number!==b.billNo)throw Error('relation_document_conflict')
  nodes.set(key,{id:key,entity:b.entity,sourceId:b.billId,number:b.billNo,billStatus:b.billStatus||null,businessStatus:null,capturedAt})
 }
 const rootKey=entity+':'+root.id;if(!nodes.has(rootKey))throw Error('relation_root_missing');if(nodes.get(rootKey)!.number!==root.number)throw Error('relation_root_number_mismatch')
 const edges:Row[]=[]
 for(const l of raw.links){
  if(!id(l.sourceBillId)||!id(l.targetBillId))throw Error('relation_endpoint_invalid')
  const from=l.sourceEntity+':'+l.sourceBillId,to=l.targetEntity+':'+l.targetBillId
  if(!nodes.has(from)||!nodes.has(to)||from===to)throw Error('relation_endpoint_invalid')
  edges.push({id:from+'->'+to,fromDocumentId:from,toDocumentId:to,type:'source_document',basis:l.basis||'FOP_BILL_RELATION'})
 }
 // Do not disclose sibling orders of a merged purchase or downstream reverse cycles.
 const targets=new Map<string,string[]>()
 for(const edge of edges){
  const group=targets.get(edge.fromDocumentId)??[]
  group.push(edge.toDocumentId)
  targets.set(edge.fromDocumentId,group)
 }
 const visible=new Set([rootKey])
 for(const source of visible)for(const target of targets.get(source)??[]){
  if(!['hzkj_orders','hzkj_stock_order_new'].includes(nodes.get(target)!.entity))visible.add(target)
 }
 const documents=[...nodes.values()].filter(n=>visible.has(n.id))
 const relations=[...new Map(edges.filter(e=>visible.has(e.fromDocumentId)&&visible.has(e.toDocumentId)).map(e=>[e.id,e])).values()]
 const {byDocument,quantityComplete}=projectEntryAllocations(raw,rootKey,documents,relations)
 for(const doc of documents)if(byDocument.has(doc.id))doc.entries=byDocument.get(doc.id)
 return {rootDocumentId:rootKey,documents,relations,builtAt:capturedAt,complete:raw.complete===true,
  issues:Array.isArray(raw.issues)?raw.issues.map((i:Row)=>({code:i?.code})):[],quantityComplete,level:raw.level}

}
/** Root authorization is performed by readOrderProgress before calling this function. */
export async function readApiRelations(db:Pick<DataSource, 'query'>,batchId:string,root:{source_id:string;number:string;kind:string}){
 const [stored]=await db.query("SELECT raw,display,captured_at FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type='api_bill_relations' AND source_id=$2",[batchId,root.kind+':'+root.source_id])
 if(!stored)return null
 const [task]=await db.query("SELECT requested_version,published_version,checked_at,root_number,last_error FROM hz_fop_relation_refresh WHERE batch_id=$1 AND root_kind=$2 AND root_id=$3",[batchId,root.kind,root.source_id])
 const version=stored.display?.relationVersion
 if(version!==undefined&&(stored.raw?.orderNo!==root.number||stored.raw?.billNo!==root.number||stored.raw?.complete!==true))return null
 if(task?.root_number!==root.number||!relationSnapshotCurrent(task,Date.now(),version)||new Date(task.checked_at).getTime()!==new Date(stored.captured_at).getTime())return null
 if(stored.raw?.complete!==true)return null
 let graph
 try{
  graph=normalizeApiRelations(stored.raw,{id:root.source_id,number:root.number,kind:root.kind},new Date(stored.captured_at).toISOString())
 }catch{
  // Invalid legacy snapshots must not prevent the scoped local lookup.
  return null
 }
 const ids=graph.documents.filter(n=>n.entity==='hzkj_purorderbill').map(n=>n.sourceId)
 if(ids.length){const purchases=await db.query("SELECT source_id,raw->>'hzkj_pay_status' payment FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type='purchase' AND source_id=ANY($2::text[])",[batchId,ids]);const labels:Row={'0':'未支付','1':'已支付','2':'未支付已取消','3':'已退款','4':'部分退款'};for(const node of graph.documents){const p=purchases.find((p:Row)=>p.source_id===node.sourceId);if(node.entity==='hzkj_purorderbill'&&p)node.businessStatus=labels[p.payment]??null}}
 return graph
}
