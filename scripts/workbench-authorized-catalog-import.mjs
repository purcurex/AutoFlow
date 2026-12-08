#!/usr/bin/env node
// Offline publication of fully checked company catalogues. Never deletes absent documents.
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {readSyncConfig,syncDatabaseOptions,syncRuntimeRequire,syncScope} from './workbench-sync-runtime.mjs'
import {catalogOperations,catalogueBillTypes,incrementalCatalogueBillTypes,validateCatalogPage,validateCatalogueDirectory,validateCatalogueIdBatch} from './workbench-authorized-catalog-capture.mjs'
/** Read only dependencies consumed by this import; unrelated families can dwarf the changed page. */
export async function readCatalogueDependencies(db,batchId,operation,rows,pageOnly){
 if(operation==='receipt-notice'&&!pageOnly)return db.query(
  "SELECT * FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type=ANY($2::text[])",
  [batchId,['purchase','receipt_notice','stock_orders']])
 if(operation==='stock')return db.query(
  "SELECT * FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type='stock_orders' AND source_id=ANY($2::text[])",
  [batchId,rows.map(row=>row.id)])
 if(operation==='receipt-notice'){
  const ids=[...new Set(rows.flatMap(row=>(row.entryentity??[]).flatMap(line=>(line.entryentity_lk??[]).map(ref=>String(ref.entryentity_lk_sbillid)))))]
  if(ids.length)return db.query("SELECT * FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type='purchase' AND source_id=ANY($2::text[])",[batchId,ids])
 }
 return []
}
export function loadCatalog(directory,scope){const m=JSON.parse(readFileSync(resolve(directory,'manifest.json')));if(!m.complete||m.tenantId!==scope.tenantId||m.companyId!==scope.companyId||m.orgNumber!==scope.orgNumber||!catalogOperations.includes(m.operation)&&!(m.creationWindow&&['allocation','dispatch'].includes(m.operation)))throw Error('catalog_scope_mismatch');const rows=[],seen=new Set();let total
 if(m.captureMode==='bill_ids')return loadIdCatalogue(directory,scope,m)
 for(let i=0;i<m.pages.length;i++){const p=m.pages[i];if(p.file!==`page-${String(i+1).padStart(4,'0')}.json`)throw Error('catalog_page_path');const raw=readFileSync(resolve(directory,p.file),'utf8');if(createHash('sha256').update(raw).digest('hex')!==p.sha256)throw Error('catalog_hash_mismatch');const body=JSON.parse(raw);total=validateCatalogPage(body,{pageNo:i+1,pageSize:m.pageSize??100,total,seen,...scope});if(body.data.lastPage!==(i===m.pages.length-1))throw Error('catalog_incomplete');rows.push(...body.data.rows)}
 if(rows.length!==m.rows||seen.size!==total)throw Error('catalog_count_mismatch');return {m,rows}
}
function loadIdCatalogue(directory,scope,m){
 const billType=(m.scheduledWindow?incrementalCatalogueBillTypes[m.operation]:undefined)??catalogueBillTypes[m.operation]??(m.creationWindow?{allocation:'allocation',dispatch:'shipment'}[m.operation]:undefined)
 if(!billType||m.idDirectory?.file!=='bill-ids.json'||!Number.isInteger(m.pageSize)||m.pageSize<1||m.pageSize>100)throw Error('catalog_id_manifest_invalid')
 const readChecked=entry=>{
  const raw=readFileSync(resolve(directory,entry.file),'utf8')
  if(createHash('sha256').update(raw).digest('hex')!==entry.sha256)throw Error('catalog_hash_mismatch')
  return JSON.parse(raw)
 }
 let ids=validateCatalogueDirectory(readChecked(m.idDirectory),scope.orgNumber,billType)
 if(m.scheduledWindow?.includeCreated){
  if(m.createdIdDirectory?.file!=='created-bill-ids.json')throw Error('catalog_id_manifest_invalid')
  const created=validateCatalogueDirectory(readChecked(m.createdIdDirectory),scope.orgNumber,billType)
  ids=[...new Set([...ids,...created])].sort((a,b)=>BigInt(a)<BigInt(b)?-1:1)
 }
 if(m.rows!==ids.length||!m.scheduledWindow&&m.pages.length!==Math.ceil(ids.length/m.pageSize)||m.pages.length>ids.length)throw Error('catalog_count_mismatch')
 const rows=[]
 let offset=0
 for(const [index,page] of m.pages.entries()){
  if(page.file!==`page-${String(index+1).padStart(4,'0')}.json`)throw Error('catalog_page_path')
  const size=m.scheduledWindow?page.pageSize:m.pageSize
  const count=m.scheduledWindow?page.requested:Math.min(size,ids.length-offset)
  if(!Number.isInteger(count)||!Number.isInteger(size)||count<1||count>size||size>m.pageSize||offset+count>ids.length)throw Error('catalog_count_mismatch')
  rows.push(...validateCatalogueIdBatch(readChecked(page),ids.slice(offset,offset+count),size,scope,m.scheduledWindow??m.creationWindow))
  offset+=count
 }
 if(offset!==ids.length)throw Error('catalog_count_mismatch')
 return {m,rows}
}
export async function importCatalogues({config:c,db,directory,only=catalogOperations,initialize=false,page}){const scope={tenantId:c.FOP_REPLICA_TENANT_ID,companyId:c.FOP_REPLICA_COMPANY_ID,orgNumber:syncScope(c).orgNumber},runtime=syncRuntimeRequire(c),r=createRequire(resolve('backend/package.json'))
 const {normalizeCollectedAnalyticsFact}=runtime('fop-data/collected-analytics-facts'),{normalizeTimestampProjectionRaw}=runtime('workbench-replica/timestamp-projection-normalizer'),{projectPurchaseOrderRows,purchaseGroupFacts}=runtime('fop-data/collected-purchase-association'),{projectReceiptNotice}=runtime('fop-data/collected-receipt-notice')
 const report=[];if(only.some(v=>!catalogOperations.includes(v)&&!['allocation','dispatch'].includes(v)))throw Error('unknown_catalog_operation');
 try{for(const op of ['allocation','dispatch','stock','purchase','purchase-requisition','receipt-notice','outbound-list','receipt','rma','inbound','payment','customer-registrations'].filter(op=>!only||only.includes(op))){
  let capture;try{capture=page??loadCatalog(resolve(directory,op),scope);if(page&&(!page.m.scheduledWindow||page.m.operation!==op||page.m.companyId!==scope.companyId||page.m.tenantId!==scope.tenantId||page.m.orgNumber!==scope.orgNumber))throw Error('catalog_scope_mismatch')}catch(e){report.push({operation:op,imported:false,error:e.message});continue}
  const fingerprint=page?null:catalogFingerprint(capture.rows)
  const [prior]=await db.query("SELECT metadata->'catalogFingerprints'->>$3 fingerprint FROM hz_fop_collected_batches WHERE state='active' AND tenant_id=$1 AND company_id=$2",[scope.tenantId,scope.companyId,op]);
  if(!page&&!initialize&&prior?.fingerprint===fingerprint){report.push({operation:op,imported:true,unchanged:true,rows:capture.rows.length,scheduledWindow:capture.m.scheduledWindow});continue}
  const remember=()=>page?undefined:db.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{catalogFingerprints}',coalesce(metadata->'catalogFingerprints','{}')||$3::jsonb) WHERE state='active' AND tenant_id=$1 AND company_id=$2",[scope.tenantId,scope.companyId,JSON.stringify({[op]:fingerprint})]);
  if(['purchase','allocation','dispatch'].includes(op)){
   const {TimestampPostgresStore}=runtime('workbench-replica/timestamp-postgres'),{validateTimestampDocument}=runtime('workbench-replica/timestamp-sync')
   const bs=await db.query("SELECT id FROM hz_fop_collected_batches WHERE state='active' AND tenant_id=$1 AND company_id=$2",[scope.tenantId,scope.companyId]);if(bs.length!==1)throw Error('active_batch_ambiguous')
   const identity={batchId:bs[0].id,tenantId:scope.tenantId,companyId:scope.companyId,entityCode:{purchase:'hzkj_purorderbill',allocation:'hzkj_alloc_bill',dispatch:'hzkj_deliver_bill'}[op]},time=v=>!v?null:/Z$|[+-]\d\d:\d\d$/.test(v)?v:v.replace(' ','T')+'+08:00'
   const docs=capture.rows.map(raw=>({id:raw.id,companyId:scope.companyId,createdAt:time(raw.createtime),modifiedAt:time(raw.modifytime),raw}));for(const d of docs)validateTimestampDocument(d,identity)
   const result=await new TimestampPostgresStore(db).exclusive(identity,async session=>{const runId=await session.start('reconcile',null,null);try{for(let i=0;i<docs.length;i+=100)await session.stage(runId,docs.slice(i,i+100),{page:i/100,source:'authorized_company_catalogue'});return await session.commit(runId,await session.checkpoint(),[],false,{protocol:'authorized_company_catalogue',capturedAt:capture.m.capturedAt,complete:!capture.m.creationWindow,manualWindow:capture.m.creationWindow,consistentSnapshot:false,deletionDetection:'not_inferred'})}catch(e){await session.fail(runId,'timestamp_catalogue_publish_failed');throw e}})
   const summary={operation:op,imported:true,rows:docs.length,state:result.state,pendingProjection:result.pendingProjection};report.push(summary);console.log(JSON.stringify(summary));await remember();continue
  }
  if(op==='customer-registrations'){
   const {m,rows}=capture;if(!m.userId||m.userId!==c.FOP_KINGDEE_USER_ID)throw Error('catalog_identity_missing')
   const {normalizeCustomerRegistration}=runtime('fop-data/collected-customer-registration')
   const bs=await db.query("SELECT id FROM hz_fop_collected_batches WHERE state='active' AND tenant_id=$1 AND company_id=$2",[scope.tenantId,scope.companyId]);if(bs.length!==1)throw Error('active_batch_ambiguous')
   const cap={rows,window:{start:'1970-01-01T00:00:00.000Z',end:m.capturedAt},manifest:{...m,captureId:createHash('sha256').update(JSON.stringify(m)).digest('hex'),context:{tenantId:m.tenantId,userId:m.userId},coverage:'company_creation_window',sourceEntity:'hzkj_member_customer',sourceRowCount:rows.length,from:'1970-01-01 08:00:00',toExclusive:m.capturedAt,scopeProof:{basis:'native_response_org_conjunction',companyId:m.companyId},connectionProof:{basis:'authenticated_connection_context',tenantId:m.tenantId,userId:m.userId,companyId:m.companyId}}}
   const result=await r('../scripts/workbench-customer-registrations-import.cjs').importCustomerRegistrations(db,bs[0].id,cap,normalizeCustomerRegistration,{incremental:!!m.scheduledWindow,pageOnly:!!page});report.push({operation:op,...result,rows:rows.length,scheduledWindow:m.scheduledWindow});console.log(JSON.stringify({operation:op,...result}));await remember();continue
  }
  const result=await db.transaction(async q=>{
   const bs=await q.query("SELECT * FROM hz_fop_collected_batches WHERE state='active' AND tenant_id=$1 AND company_id=$2 FOR UPDATE",[scope.tenantId,scope.companyId]);if(bs.length!==1)throw Error('active_batch_scope_changed');const b=bs[0],{m,rows}=capture
   const orderSql='SELECT source_id,order_number,owner_employee_id,customer_id,display,raw FROM hz_fop_collected_orders WHERE batch_id=$1'
   const entities=await readCatalogueDependencies(q,b.id,op,rows,!!page)
   const purchases=new Map(entities.filter(e=>e.entity_type==='purchase').map(e=>[e.source_id,e.raw]))
   const orderNumbers=op==='rma'?rows.map(row=>row.hzkj_srcnumber):
    op==='receipt'?rows.flatMap(row=>[row.hzkj_src_bill,...(row.entryentity??[]).map(line=>line.hzkj_src_order)]):
    op==='receipt-notice'&&page?[...purchases.values()].flatMap(raw=>(raw.hzkj_billentry??[]).map(line=>line.hzkj_salbillnumber)):[]
   const numbers=[...new Set(orderNumbers.filter(Boolean))]
   const orders=!page&&op==='receipt-notice'?await q.query(orderSql,[b.id]):
    numbers.length?await q.query(orderSql+' AND order_number=ANY($2::text[])',[b.id,numbers]):[]
   const byNo=new Map(),byId=new Map(orders.map(o=>[o.source_id,o]))
   for(const o of orders)byNo.set(o.order_number,byNo.has(o.order_number)?null:o)
   const relatedStock=page&&op==='receipt-notice'&&numbers.length?await q.query(
    "SELECT * FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type='stock_orders' AND display->>'stockNumber'=ANY($2::text[])",[b.id,numbers]):entities
   const other=new Map(relatedStock.filter(e=>e.entity_type==='stock_orders').map(e=>[e.display.stockNumber,{id:e.source_id,kind:'stock'}]))
   let saved=0,unresolved=0,consumptionIssue=null
   const links=Object.create(null),linkConflicts=new Set()
   const addReceiptLinks=values=>{
    for(const [id,target] of Object.entries(values)){
     if(Object.hasOwn(links,id))linkConflicts.add(id)
     else links[id]=target
    }
   }
   const rmaModule=op==='rma'?runtime('fop-data/collected-rma'):null;const parents=rmaModule?rmaModule.collectedRmaParents(orders,[],b.company_id):[]
   const entityWrites=[],analyticsWrites=[]
   const upsert=(type,raw,display,owner=null)=>entityWrites.push({
    entity_type:type,source_id:raw.id,owner_employee_id:owner,search_text:JSON.stringify(display).toLowerCase(),
    display,raw,captured_at:m.capturedAt,
   })
   const employeeIds=op==='stock'?rows.map(row=>row.hzkj_operator_id).filter(Boolean):[]
   const knownEmployees=new Set((employeeIds.length?await q.query('SELECT DISTINCT owner_employee_id FROM hz_fop_collected_orders WHERE batch_id=$1 AND owner_employee_id=ANY($2::text[])',[b.id,employeeIds]):[]).map(o=>o.owner_employee_id))
   const stockOwners=new Map(entities.filter(e=>e.entity_type==='stock_orders').map(e=>[e.source_id,{...e,number:e.display.stockNumber}]))
   for(const input of rows){
    const raw=op==='purchase'?normalizeTimestampProjectionRaw('hzkj_purorderbill',input,b.company_id,purchases.get(input.id)):input
    if(['stock','purchase','receipt'].includes(op)){
     const a=normalizeCollectedAnalyticsFact(op,input,{companyId:b.company_id,capturedAt:m.capturedAt,scopeVerified:true})
     const associate=r('../scripts/workbench-analytics-import.cjs').associate
     associate(a,byId,byNo,stockOwners,knownEmployees)
     analyticsWrites.push(a)
    }
    if(['purchase','allocation','dispatch'].includes(op)){const p=projectPurchaseOrderRows(raw,n=>byNo.get(n)?.raw,id=>byId.get(id)?.display);unresolved+=p.unresolved;upsert('purchase',raw,purchaseGroupFacts(raw,p.rows,p.unresolved))}
    else if(op==='receipt-notice'){const p=projectReceiptNotice(raw,purchases,n=>byNo.get(n)?.raw,n=>other.get(n));addReceiptLinks(p.links);unresolved+=p.issues.length;upsert('receipt_notice',raw,p.display)}
    else if(op==='rma'){
     if(m.captureMode==='bill_ids'&&(!raw.hzkj_shop_id||!Object.hasOwn(raw,'hzkj_after_entryentity'))){
      unresolved++
      upsert('rma_unresolved_capture',raw,{id:raw.id,number:raw.number,reason:'source_detail_fields_missing'})
      continue
     }
     const candidates=parents.filter(p=>p.order_number===raw.hzkj_srcnumber&&p.shop_id===raw.hzkj_shop_id);const payer=candidates.length===1?candidates[0].payer_customer_id:null;if(!payer){unresolved++;await q.query("UPDATE hz_fop_collected_entities SET owner_employee_id=null,display=jsonb_set(display,'{rmaAssociation}',jsonb_build_object('state','unmatched','companyVerified',false)),captured_at=$3 WHERE batch_id=$1 AND entity_type='rma' AND source_id=$2 AND captured_at<=$3",[b.id,raw.id,m.capturedAt]);upsert('rma_unresolved_capture',raw,{id:raw.id,number:raw.number,reason:'source_order_payer_unresolved'});continue}const normalized=rmaModule.normalizeCollectedRma(raw,{companyId:b.company_id,payerCustomerId:payer,parents});if(normalized.association.state!=='verified')unresolved++;upsert('rma',{id:raw.id,case:raw,payerCustomerId:payer},normalized.display,normalized.ownerEmployeeId)}
    else if(op==='inbound'||op==='payment')upsert(op,raw,{id:raw.id,number:raw.billno,rawBillStatus:raw.billstatus})
    else if(op!=='stock')upsert({'purchase-requisition':'purchase_application','outbound-list':'outbound',receipt:'receipt'}[op],raw,{id:raw.id,number:raw.billno,rawBillStatus:raw.billstatus})
    saved++
   }
   const oldReceiptEntries=page&&op==='receipt-notice'?await q.query(`SELECT line->>'id' AS id
    FROM hz_fop_collected_entities e CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(e.raw->'entryentity')='array' THEN e.raw->'entryentity' ELSE '[]'::jsonb END) line
    WHERE e.batch_id=$1 AND e.entity_type='receipt_notice' AND e.source_id=ANY($2::text[]) AND e.captured_at<=$3`,
    [b.id,rows.map(row=>row.id),m.capturedAt]):[]
   for(const [table,writes] of [['hz_fop_collected_entities',entityWrites],['hz_fop_collected_analytics_facts',analyticsWrites]]){
    if(!writes.length)continue
    const columns=Object.keys(writes[0]).map(column=>'"'+column+'"')
    const updates=columns.filter(column=>!['"entity_type"','"source_id"'].includes(column))
    for(let offset=0;offset<writes.length;offset+=100)
     await q.query(`INSERT INTO ${table}(batch_id,${columns.join(',')})
      SELECT $1,${columns.join(',')} FROM jsonb_populate_recordset(NULL::${table},$2::jsonb)
      ON CONFLICT(batch_id,entity_type,source_id) DO UPDATE SET ${updates.map(column=>column+'=excluded.'+column).join(',')}
      WHERE ${table}.captured_at<=excluded.captured_at AND ROW(${updates.map(column=>table+'.'+column)}) IS DISTINCT FROM ROW(${updates.map(column=>'excluded.'+column)})`,[b.id,JSON.stringify(writes.slice(offset,offset+100))])
   }
   const updateStockUsage=async(stocks,partial=false)=>{
    const {replaceStockConsumptionSnapshot}=runtime('workbench-replica/collected-stock-consumptions')
    const {reprojectStockConsumptionOrders}=runtime('workbench-replica/stock-consumption-reproject')
    const usage=await replaceStockConsumptionSnapshot(q,b.id,b.company_id,stocks,m.capturedAt,partial)
    if(!usage.affectedOrders.length)return
    await reprojectStockConsumptionOrders(q,b.id,usage.affectedOrders)
    await q.query("SELECT hz_enqueue_relation_root($1,'fulfillment',source_id,order_number) FROM hz_fop_collected_orders WHERE batch_id=$1 AND order_number=ANY($2::text[])",[b.id,usage.affectedOrders])
   }
   if(page&&op==='stock'){
    const ids=rows.map(row=>row.id)
    await r('../scripts/workbench-stock-native.cjs').refreshStockNative(q,b.id,{sourceIds:ids,projector:runtime('fop-data/collected-stock-native').projectCollectedStockNative})
    const facts=await q.query("SELECT raw FROM hz_fop_collected_analytics_facts WHERE batch_id=$1 AND entity_type='stock' AND source_id=ANY($2::text[]) AND captured_at=$3",[b.id,ids,m.capturedAt])
    if(facts.length)await updateStockUsage(facts.map(f=>f.raw),true)
   }
   if(page&&op==='receipt-notice'){
    const owned=await q.query("SELECT source_id FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type='receipt_notice' AND source_id=ANY($2::text[]) AND captured_at=$3",[b.id,rows.map(row=>row.id),m.capturedAt])
    const accepted=new Set(owned.map(row=>row.source_id))
    const currentEntryIds=rows.filter(row=>accepted.has(row.id)).flatMap(row=>(row.entryentity??[]).map(line=>String(line.id)))
    const previousIds=[...new Set(oldReceiptEntries.map(row=>row.id).filter(Boolean))]
    const unique=new Set(currentEntryIds),duplicates=new Set(linkConflicts)
    const seen=new Set()
    for(const id of currentEntryIds){if(seen.has(id))duplicates.add(id);seen.add(id)}
    const nextLinks=Object.fromEntries([...unique].filter(id=>Object.hasOwn(links,id)&&!duplicates.has(id)).map(id=>[id,links[id]]))
    const touched=[...new Set([...previousIds,...unique])]
    if(touched.length)await q.query(`INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,search_text,display,raw,captured_at)
      VALUES($1,'native_links','receiptLinks','','{}',jsonb_build_object('values',$2::jsonb,'conflicts',to_jsonb($5::text[])),$3)
      ON CONFLICT(batch_id,entity_type,source_id) DO UPDATE SET raw=jsonb_build_object(
       'values',(coalesce(hz_fop_collected_entities.raw->'values','{}')-$4::text[])||$2::jsonb,
       'conflicts',coalesce(hz_fop_collected_entities.raw->'conflicts','[]')||to_jsonb($5::text[])||
        coalesce((SELECT jsonb_agg(id) FROM unnest($4::text[]) id
          WHERE NOT(id=ANY($6::text[])) AND coalesce(hz_fop_collected_entities.raw->'values','{}') ? id),'[]'::jsonb)),
       captured_at=excluded.captured_at WHERE hz_fop_collected_entities.captured_at<=excluded.captured_at`,
     [b.id,JSON.stringify(nextLinks),m.capturedAt,touched,[...duplicates],previousIds])
   }
   if(page){
    if(entityWrites.length||analyticsWrites.length)await q.query("UPDATE hz_fop_collected_batches SET metadata=metadata||'{\"catalogPartialPublication\":true}'::jsonb WHERE id=$1 AND NOT coalesce((metadata->>'catalogPartialPublication')::boolean,false)",[b.id])
    return {operation:op,imported:true,rows:saved,unresolved}
   }
   if(['stock','receipt'].includes(op))await q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{analyticsCaptures}',coalesce(metadata->'analyticsCaptures','{}')||$2::jsonb) WHERE id=$1",[b.id,JSON.stringify({[op]:{companyId:b.company_id,capturedAt:m.capturedAt,rowCount:m.scheduledWindow?(b.metadata?.analyticsCaptures?.[op]?.rowCount??saved):saved,coverage:m.scheduledWindow?(b.metadata?.analyticsCaptures?.[op]?.coverage??'scheduled_window'):m.creationWindow?'creation_window':'full_company_scan',complete:m.scheduledWindow?b.metadata?.analyticsCaptures?.[op]?.complete===true:!m.creationWindow,consistentSnapshot:false}})]);
   if(['stock','receipt'].includes(op)){
    await runtime('workbench-replica/stock-payment-fallback').refreshStockPaymentFallback(q,b.id,b.company_id)
    if(op==='receipt')await runtime('workbench-replica/stock-payment-fallback').refreshFulfillmentPaymentFallback(q,b.id,b.company_id)
   }
   if(op==='receipt')await r('../scripts/workbench-stock-native.cjs').refreshStockNative(q,b.id,{projector:runtime('fop-data/collected-stock-native').projectCollectedStockNative})
   if(op==='stock'){
    await r('../scripts/workbench-stock-native.cjs').refreshStockNative(q,b.id,{projector:runtime('fop-data/collected-stock-native').projectCollectedStockNative})
    if(!m.creationWindow){
    await q.query('SAVEPOINT stock_consumption_capture')
    try{const stocks=m.scheduledWindow?(await q.query("SELECT raw FROM hz_fop_collected_analytics_facts WHERE batch_id=$1 AND entity_type='stock'",[b.id])).map(row=>row.raw):rows
    await updateStockUsage(stocks)
    await q.query("UPDATE hz_fop_collected_batches SET metadata=metadata-'stockConsumptionSyncError' WHERE id=$1",[b.id]);await q.query('RELEASE SAVEPOINT stock_consumption_capture')}
    catch(error){consumptionIssue=/^[a-z_]+$/.test(error.message)?error.message:'consumption_capture_failed';await q.query('ROLLBACK TO SAVEPOINT stock_consumption_capture');await q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{stockConsumptionSyncError}',$2::jsonb) WHERE id=$1",[b.id,JSON.stringify({code:/^[a-z_]+$/.test(error.message)?error.message:'consumption_capture_failed',capturedAt:m.capturedAt})])}
   }
   }
   if(op==='receipt-notice'&&m.scheduledWindow){
    const changed=new Set(rows.map(row=>row.id))
    for(const entry of entities){
     if(entry.entity_type!=='receipt_notice'||changed.has(entry.source_id))continue
     const existing=projectReceiptNotice(entry.raw,purchases,n=>byNo.get(n)?.raw,n=>other.get(n))
     addReceiptLinks(existing.links)
    }
   }
   if(op==='receipt-notice')await q.query(`INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,search_text,display,raw,captured_at) VALUES($1,'native_links','receiptLinks','','{}',$2,$3) ON CONFLICT(batch_id,entity_type,source_id) DO UPDATE SET raw=excluded.raw,captured_at=excluded.captured_at WHERE hz_fop_collected_entities.captured_at<=excluded.captured_at`,[b.id,JSON.stringify({values:links,conflicts:[...linkConflicts]}),m.capturedAt])
   await q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{entityCaptures}',coalesce(metadata->'entityCaptures','{}')||$2::jsonb) WHERE id=$1",[b.id,JSON.stringify({[{'purchase-requisition':'purchase_application','receipt-notice':'receipt_notice','outbound-list':'outbound'}[op]??op]:{companyId:b.company_id,capturedAt:m.capturedAt,rowCount:saved,coverage:m.scheduledWindow?'scheduled_window':m.creationWindow?'creation_window':'company_catalogue',complete:!m.creationWindow&&!m.scheduledWindow,consistentSnapshot:false}})]);
   await q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{authorizedCatalogues}',coalesce(metadata->'authorizedCatalogues','{}')||$2::jsonb) WHERE id=$1",[b.id,JSON.stringify({[op]:{capturedAt:m.capturedAt,rowCount:saved,complete:!m.creationWindow&&!m.scheduledWindow,consistentSnapshot:false}})])
   return {operation:op,imported:true,rows:saved,unresolved,scheduledWindow:m.scheduledWindow,...(consumptionIssue?{consumptionIssue}:{})}
  });report.push(result);console.log(JSON.stringify(result));if(!result.consumptionIssue)await remember()
 }}finally{}return report
}
export function catalogFingerprint(rows){const canonical=v=>v&&typeof v==='object'?(Array.isArray(v)?v.map(canonical):Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]))):v;const hash=createHash('sha256');for(const row of [...rows].sort((a,b)=>a.id.localeCompare(b.id)))hash.update(JSON.stringify(canonical(row)));return hash.digest('hex')}
async function main(){if(process.argv[2]!=='--execute')throw Error('explicit_execute_required');const c=readSyncConfig(),r=createRequire(resolve('backend/package.json')),db=await new(r('typeorm').DataSource)(syncDatabaseOptions(c)).initialize();try{const report=await importCatalogues({config:c,db,directory:'.runtime/api-20261125/catalog',only:process.argv.find(v=>v.startsWith('--only='))?.slice(7).split(',')});writeFileSync('.runtime/api-20261125/catalog-import-result.json',JSON.stringify(report,null,2),{mode:0o600})}finally{await db.destroy()}}
if(process.argv[1]&&resolve(process.argv[1])===resolve('scripts/workbench-authorized-catalog-import.mjs'))main().catch(e=>{console.error(e.message);process.exitCode=1})
