type Row=Record<string,unknown>
type Page=Row & {listToken?:string;listDelta?:{baseToken:string;collections:Record<string,{order:string[];upserts:Row[]}>};replica?:{datasetId?:string}}

/** Membership comes from the newly authorized page; never retain rows omitted by its filter/order. */
export function applyWorkbenchDelta<T>(previous:unknown,response:T):T|undefined {
 const next=response as Page,base=previous as Page|undefined
 if(!next?.listDelta)return response
 if(!base||base.listToken!==next.listDelta.baseToken||base.replica?.datasetId!==next.replica?.datasetId||!next.listToken)return undefined
 const {listDelta,...result}=next
 if(!listDelta.collections?.items)return undefined
 for(const [field,patch] of Object.entries(listDelta.collections)){
  if(!['items','parcelGroups'].includes(field)||!Array.isArray(patch?.order)||!Array.isArray(patch.upserts))return undefined
  const members=new Set(patch.order)
  if(members.size!==patch.order.length)return undefined
  const rows=new Map<string,Row>((Array.isArray(base[field])?base[field]:[]).map((r:Row)=>[r.id as string,r]))
  const updated=new Set<string>()
  for(const row of patch.upserts){
   if(typeof row?.id!=='string'||updated.has(row.id)||!members.has(row.id))return undefined
   rows.set(row.id,row);updated.add(row.id)
  }
  if(patch.order.some(id=>typeof id!=='string'||!rows.has(id)))return undefined
  result[field]=patch.order.map(id=>rows.get(id))
 }
 return result as T
}
