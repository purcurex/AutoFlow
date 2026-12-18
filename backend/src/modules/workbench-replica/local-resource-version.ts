import { createHash } from 'crypto'
import { localReadVersion } from './local-read-version'

export const RESOURCE_DEPENDENCIES = {
 fulfillment:['workflow','stock','rma','returns','products','performance'],
 stock:['workflow','stock','products'],
 receipt:['workflow','stock','products','performance'],
 purchase:['workflow','stock','products'],
 returns:['workflow','returns','products'],
 rma:['workflow','rma','products'],
 freight:['freight','performance'], registrations:['registrations'],
 performance:['workflow','stock','performance','registrations'],
 dashboard:['workflow','stock','rma','returns','products','performance'],
} as const
export type ReadResource=keyof typeof RESOURCE_DEPENDENCIES
export function resourceFamily(table:string,entity?:string):string {
 if(table==='hz_fop_exception_versions')return 'maintenance'
 if(table==='hz_fop_collected_analytics_facts')return entity==='dispatch'?'freight':'performance'
 if(table==='hz_fop_collected_customer_registrations')return 'registrations'
 if(table==='hz_fop_collected_entities'){
  // Order progress reads links directly. A recheck must not flush every workbench list.
  if(entity==='api_bill_relations')return 'relations'
  if(entity==='stock_orders')return 'stock'
  if(entity?.startsWith('rma'))return 'rma'
  if(entity==='purchase_material_return'||entity==='purchase_refund_candidate')return 'returns'
  if(entity==='product'||entity?.startsWith('sku_'))return 'products'
 }
 return 'workflow'
}
export function nextResourceRevisions(previous:Record<string,number>={},changed:Iterable<string>){
 const next={...previous}
 for(const family of new Set(changed))next[family]=(next[family]??0)+1
 return next
}
// Capture timestamps and attempt counters are telemetry, not changes to business values.
function readiness(value:any):any {
 if(Array.isArray(value))return value.map(readiness)
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!/(?:At|Time|Watermark|Count)$|^(?:watermark|requests|rows|pages)$/i.test(key)).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>[key,readiness(v)]))
 return value
}
export function localResourceVersions(batch:Record<string,any>):Record<ReadResource,string>{
 const m=batch.metadata??{},revisions=m.readPublication?.resourceRevisions
 if(!revisions)return Object.fromEntries(Object.keys(RESOURCE_DEPENDENCIES).map(key=>[key,localReadVersion(batch)])) as Record<ReadResource,string>
 const captures=m.analyticsCaptures??{}
 return Object.fromEntries(Object.entries(RESOURCE_DEPENDENCIES).map(([resource,families])=>{
  const metadata=resource==='registrations'?captures.registrations:resource==='freight'?captures.dispatch:
   resource==='performance'?[captures.fulfillment,captures.stock,m.businessStatusProjection]:[m.entityCaptures,m.businessStatusProjection]
  const fingerprint=JSON.stringify(['resource-v1',batch.id,families.map(f=>[f,revisions[f]??0]),readiness(metadata)])
  return [resource,createHash('sha256').update(fingerprint).digest('hex')]
 })) as Record<ReadResource,string>
}
export const localResourceVersion=(batch:Record<string,any>,resource:ReadResource)=>localResourceVersions(batch)[resource]
