import {createRequire} from 'node:module'
import {validateCatalogueIdBatch} from './workbench-authorized-catalog-capture.mjs'
const require=createRequire(import.meta.url)
const {importCustomerRegistrations}=require('./workbench-customer-registrations-import.cjs')

/** Run under the company scheduler lock. Repair old gaps even when the source has not
 * changed since the incremental watermark. Ordinary page reads never call this. */
export async function repairReferencedCustomers({db,batchId,scope,query,normalize,limit=500,enabled=()=>true}){
 if(!Number.isInteger(limit)||limit<1||limit>500)throw Error('customer_reference_limit_invalid')
 const missing=await db.query(`WITH referenced_customers AS MATERIALIZED (SELECT DISTINCT f.facts->'customer'->>'id' AS id
  FROM hz_fop_collected_analytics_facts f
  JOIN hz_fop_collected_batches b ON b.id=f.batch_id AND b.state='active' AND b.tenant_id=$3 AND b.company_id=$2
  WHERE f.batch_id=$1 AND f.company_id=$2 AND f.entity_type IN ('fulfillment','stock')
   AND f.facts->'scope'->>'verified'='true' AND f.facts->'scope'->>'companyId'=$2
   AND f.facts->'customer'->>'id' ~ '^[1-9][0-9]{0,18}$'), missing_customers AS (
  SELECT r.id FROM referenced_customers r LEFT JOIN hz_fop_collected_customer_registrations c
   ON c.batch_id=$1 AND c.company_id=$2 AND c.source_entity='hzkj_member_customer' AND c.source_id=r.id
  WHERE c.source_id IS NULL)
  SELECT id,count(*) OVER()::int total FROM missing_customers ORDER BY id LIMIT $4`,[batchId,scope.companyId,scope.tenantId,limit])
 const ids=missing.slice(0,limit).map(row=>row.id)
 if(!ids.length)return {requested:0,imported:0,remaining:0}
 const capturedAt=new Date().toISOString(),rows=[]
 for(let offset=0;offset<ids.length;offset+=100){
  if(!enabled())throw Error('customer_reference_capture_interrupted')
  const requested=ids.slice(offset,offset+100)
  const response=await query({operation:'customer-registrations',orgNumber:scope.orgNumber,orgId:scope.companyId,
   orgName:scope.orgName,ids:requested,pageNo:1,pageSize:100,saveResponse:true})
  if(!response.report?.success||!response.raw)throw Error('customer_reference_'+(response.report?.errorCategory??'query_failed'))
  // Missing, duplicate or foreign-company records cannot establish ownership.
  // Reference recovery has no modification window: these may be unchanged historical customers.
  rows.push(...validateCatalogueIdBatch(JSON.parse(response.raw),requested,100,scope))
 }
 if(!enabled())throw Error('customer_reference_capture_interrupted')
 const capture={rows,window:{start:'1970-01-01T00:00:00.000Z',end:new Date().toISOString()},
  manifest:{companyId:scope.companyId,capturedAt,context:{tenantId:scope.tenantId}}}
 // One atomic upsert; retain existing archives and registration coverage/watermarks.
 // FOP's customer owner remains authoritative; never derive it from an order owner.
 await importCustomerRegistrations(db,batchId,capture,normalize,{incremental:true,pageOnly:true})
 return {requested:ids.length,imported:rows.length,remaining:missing[0].total-ids.length}
}
