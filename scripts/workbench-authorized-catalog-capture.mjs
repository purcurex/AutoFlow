#!/usr/bin/env node
import {mkdirSync,writeFileSync,existsSync,readFileSync,renameSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {readSyncConfig,syncRuntimeRequire,syncScope} from './workbench-sync-runtime.mjs'
import {runQuery} from './fop-workbench-openapi.mjs'
import {getToken} from './fop-openapi-smoke.mjs'
export const catalogOperations=['stock','purchase','purchase-requisition','receipt-notice','inbound','outbound-list','receipt','payment','rma','customer-registrations']
export const catalogueBillTypes = Object.freeze({
 stock:'stock', purchase:'purchase', 'purchase-requisition':'purchaseApply', rma:'afterSale',
})
export const incrementalCatalogueBillTypes = Object.freeze({
 'purchase-requisition':'purchaseApply',inbound:'inbound','outbound-list':'outbound',payment:'payment',rma:'afterSale',receipt:'receipt',stock:'stock','receipt-notice':'receiptNotice','customer-registrations':'customer',
})
export function validateCatalogueDirectory(body,orgNumber,billType){
 const d=body?.data
 if(body?.status!==true||String(body.errorCode)!=='0'||!d||(d.complete!==undefined&&d.complete!==true)||d.orgNumber!==orgNumber||d.billType!==billType
   ||!Array.isArray(d.ids)||d.total!==String(d.ids.length)
   ||d.ids.some((id,index)=>typeof id!=='string'||!/^[1-9]\d{0,18}$/.test(id)||BigInt(id)>9223372036854775807n
     ||index>0&&BigInt(id)<=BigInt(d.ids[index-1])))throw Error('catalog_id_directory_invalid')
 return d.ids
}
export function validateCatalogueIdBatch(body,ids,pageSize,scope,window){
 const absent=body?.data?.notFoundIds
 if(absent!==undefined&&(!Array.isArray(absent)||absent.length))throw Error('catalog_id_batch_mismatch')
 return validateMatchedRows(body,ids,pageSize,scope,window)
}

// A short shipment page is provisional until the current directory confirms each missing ID.
export function validateDispatchBatch(body,requested,scope){
 const data=body?.data
 if(!Array.isArray(data?.rows))throw Error('catalog_id_batch_incomplete')
 const returned=new Set(data.rows.map(row=>row?.id))
 const missing=requested.filter(id=>!returned.has(id))
 const declared=data.notFoundIds
 if(declared!==undefined&&(!Array.isArray(declared)||declared.length!==missing.length||
    new Set(declared).size!==missing.length||declared.some(id=>!missing.includes(id))||
    (missing.length&&data.complete!==true)))throw Error('dispatch_missing_ids_invalid')
 const rows=validateMatchedRows(body,requested.filter(id=>returned.has(id)),100,scope)
 return {rows,missing}
}

function validateMatchedRows(body,ids,pageSize,{companyId,orgNumber},window){
 const d=body?.data
 if(d?.complete!==undefined&&d.complete!==true)throw Error('catalog_id_batch_partial')
 if(body?.status!==true||String(body.errorCode)!=='0'||!d||d.pageNo!==1||d.pageSize!==pageSize||d.lastPage!==true
   ||d.totalCount!==ids.length||!Array.isArray(d.rows)||d.rows.length!==ids.length)throw Error('catalog_id_batch_incomplete')
 const pending=new Set(ids)
 for(const row of d.rows){
  if(!pending.delete(row?.id))throw Error('catalog_id_batch_mismatch')
  for(const key of ['org_id','createorg_id'])if(row[key]!=null&&row[key]!==companyId)throw Error('catalog_company_mismatch')
  if(row.org_number!=null&&row.org_number!==orgNumber)throw Error('catalog_company_mismatch')
  if(window){
   const text=window.selection==='modified'?row.modifytime:row.createtime
   const created=typeof text==='string'?Date.parse(text.replace(' ','T')+(/Z$|[+-]\d\d:\d\d$/.test(text)?'':'+08:00')):NaN
   const from=window.from ? Date.parse(window.from.replace(' ','T')+'+08:00') : -Infinity,to=Date.parse(window.toExclusive.replace(' ','T')+'+08:00')
   const createdTime=typeof row.createtime==='string'?Date.parse(row.createtime.replace(' ','T')+(/Z$|[+-]\d\d:\d\d$/.test(row.createtime)?'':'+08:00')):NaN
   const newlyCreated=window.includeCreated&&Number.isFinite(createdTime)&&createdTime>=from&&createdTime<to
   if(!newlyCreated&&(!Number.isFinite(created)||Number.isNaN(from)||!Number.isFinite(to)||created<from||window.selection!=='modified'&&created>=to))throw Error('catalog_creation_window_mismatch')
  }
 }
 return d.rows
}
const sha256 = raw => createHash('sha256').update(raw).digest('hex')
function saveResponse(directory,file,raw){
 writeFileSync(resolve(directory,file),raw,{mode:0o600,flag:'wx'})
 return {file,sha256:sha256(raw)}
}
function requireCatalogResponse(result,manifest,stage,pageNo){
 if(result.report.success&&result.raw)return
 const diagnostic={stage,pageNo,httpStatus:result.report.httpStatus}
 try{
  const body=JSON.parse(result.raw)
  const code=String(body?.errorCode??'')
  const message=String(body?.message??body?.msg??'')
  if(/^[a-z0-9_-]{1,32}$/i.test(code))diagnostic.businessCode=code
  const required=message.match(/参数[【\[（(]\s*([a-z][a-z0-9_]*)\s*[】\]）)]\s*必填/i)
  if(required)diagnostic.requiredParameter=required[1]
  if(message.includes('Long')&&message.includes('id')&&stage==='id_detail')diagnostic.parameterContract='scalar_id'
 }catch{}
 manifest.sourceError=diagnostic
 throw Error('catalog_'+result.report.errorCategory)
}
async function captureById(query,operation,directory,scope,m,billType,window,onProgress,onBatch){
 const orgNumber=scope.orgNumber
 const result=await query({operation:'bill-ids',orgNumber,billType,...(window?.selection==='modified'?{startModifytime:window.from,endModifytime:window.toExclusive}:window?{...(window.from?{startCreatetime:window.from}:{}),endCreatetime:window.toExclusive}:{}),saveResponse:true})
 requireCatalogResponse(result,m,'id_directory',1)
 let ids=validateCatalogueDirectory(JSON.parse(result.raw),orgNumber,billType)
 if(window?.includeCreated){
  const created=await query({operation:'bill-ids',orgNumber,billType,startCreatetime:window.from,endCreatetime:window.toExclusive,saveResponse:true})
  requireCatalogResponse(created,m,'id_directory',1)
  const createdIds=validateCatalogueDirectory(JSON.parse(created.raw),orgNumber,billType)
  m.createdIdDirectory=saveResponse(directory,'created-bill-ids.json',created.raw)
  ids=[...new Set([...ids,...createdIds])].sort((a,b)=>BigInt(a)<BigInt(b)?-1:1)
 }
 if(ids.length>m.pageSize*1000)throw Error('catalog_page_limit')
 m.idDirectory=saveResponse(directory,'bill-ids.json',result.raw)
 let writing
 const drain=async()=>{const result=await writing;writing=undefined;if(result?.error)throw result.error}
 const details=async(batch,pageSize)=>{
  const bounds=window?.selection==='modified'?
   (['stock','receipt','receipt-notice','inbound','outbound-list','payment'].includes(operation)?{startTime:'1970-01-01 00:00:00',endTime:window.toExclusive}:{}):
   !window||operation==='rma'?{}:
   operation==='dispatch'||operation==='allocation'?{startModifytime:'1970-01-01 00:00:00',endModifytime:window.modifiedThrough}:
   ['purchase-requisition','customer-registrations'].includes(operation)?{}:{startTime:'1970-01-01 00:00:00',endTime:window.toExclusive}
  const detail=await query({operation,orgNumber,ids:batch,pageNo:1,pageSize,...bounds,
   ...(operation==='customer-registrations'?{orgId:scope.companyId,orgName:scope.orgName}:{}),saveResponse:true})
  if(m.scheduledWindow&&detail.report.errorCategory==='response-too-large'&&batch.length>1){
   const middle=Math.ceil(batch.length/2)
   await details(batch.slice(0,middle),middle)
   await details(batch.slice(middle),batch.length-middle)
   return
  }
  requireCatalogResponse(detail,m,'id_detail',m.pages.length+1)
  const rows=validateCatalogueIdBatch(JSON.parse(detail.raw),batch,pageSize,scope,window)
  const file=`page-${String(m.pages.length+1).padStart(4,'0')}.json`
  const entry=saveResponse(directory,file,detail.raw)
  m.pages.push(m.scheduledWindow?{...entry,requested:batch.length,pageSize}:entry)
  m.rows+=batch.length
  if(onBatch){
   await drain()
   const header={...m,pages:[entry],rows:batch.length}
   writing=Promise.resolve().then(()=>onBatch({rows,m:header})).then(()=>({}),error=>({error}))
  }
  onProgress?.({status:'capturing',rows:m.rows,total:ids.length,pages:m.pages.length})
 }
 try{for(let offset=0;offset<ids.length;offset+=m.pageSize)await details(ids.slice(offset,offset+m.pageSize),m.pageSize)}finally{await drain()}

 m.complete=true
}
export function validateCatalogPage(body,{pageNo,pageSize,total,seen,companyId,orgNumber}){
 const d=body?.data
 if(body?.status!==true||String(body.errorCode)!=='0'||!d||d.pageNo!==pageNo||d.pageSize!==pageSize||!Number.isSafeInteger(d.totalCount)||d.totalCount<0||total!==undefined&&total!==d.totalCount||!Array.isArray(d.rows)||d.rows.length>pageSize||typeof d.lastPage!=='boolean')throw Error('catalog_page_invalid')
 // Accept the exact numeric company scope used by the unified API, or the legacy organization number.
 const numericCompanyScope=typeof companyId==='string'&&/^[1-9]\d*$/.test(companyId)&&new RegExp(`^\\[?\\s*org\\s+in\\s*\\(\\s*${companyId}\\s*\\)\\s*(?:AND\\s+1\\s*=\\s*1)?\\s*\\]?$`,'i').test(d.filter)
 if(typeof d.filter!=='string'||!/^[\[\]()\p{L}\p{N}_\s.'=,<>:+-]+$/u.test(d.filter)||/\b(or|not)\b/i.test(d.filter)||(!d.filter.includes(`org.number = '${orgNumber}'`)&&!numericCompanyScope))throw Error('catalog_scope_unverified')
 for(const row of d.rows){if(typeof row.id!=='string'||! /^[1-9]\d{0,30}$/.test(row.id)||seen.has(row.id))throw Error('catalog_duplicate_id');for(const key of ['org_id','createorg_id'])if(row[key]!=null&&row[key]!==companyId)throw Error('catalog_company_mismatch');seen.add(row.id)}
 if(seen.size>d.totalCount||d.lastPage&&seen.size!==d.totalCount||!d.lastPage&&(!d.rows.length||seen.size>=d.totalCount))throw Error('catalog_incomplete_pages')
 return d.totalCount
}
export async function captureCatalog(query,operation,directory,scope,window,{defaultPageSize=50,listBounds,detailPageSize,scheduledWindow,onProgress,onBatch}={}){
 if(detailPageSize!==undefined&&(!Number.isInteger(detailPageSize)||detailPageSize<1||detailPageSize>100))throw Error('catalog_invalid_detail_page_size')
 mkdirSync(directory,{recursive:true,mode:0o700});const pageSize=detailPageSize??(operation==='stock'?1:operation==='purchase'?20:defaultPageSize);const m={operation,pageSize,...scope,capturedAt:new Date().toISOString(),complete:false,consistentSnapshot:false,pages:[],rows:0};const seen=new Set();let total
 try{
 const billType=(scheduledWindow?incrementalCatalogueBillTypes[operation]:undefined)??catalogueBillTypes[operation]??(window?{allocation:'allocation',dispatch:'shipment'}[operation]:undefined)
 if(billType){
  m.captureMode='bill_ids'
  if(scheduledWindow)m.scheduledWindow=scheduledWindow
  else if(window)m.creationWindow=window
  await captureById(query,operation,directory,scope,m,billType,scheduledWindow??window,onProgress,onBatch)
  return m
 }
 for(let pageNo=1;pageNo<=1000;pageNo++){
  const result=await query({operation,orgNumber:scope.orgNumber,...(operation==='customer-registrations'?{orgId:scope.companyId,orgName:scope.orgName}:{}),...listBounds,pageNo,pageSize,saveResponse:true})
  requireCatalogResponse(result,m,'list',pageNo)
  const body=JSON.parse(result.raw);total=validateCatalogPage(body,{pageNo,pageSize,total,seen,...scope})
  const file=`page-${String(pageNo).padStart(4,'0')}.json`;writeFileSync(resolve(directory,file),result.raw,{mode:0o600,flag:'wx'});m.pages.push({file,sha256:createHash('sha256').update(result.raw).digest('hex')});m.rows=seen.size
  if(body.data.lastPage){m.complete=true;break}
 }if(!m.complete)throw Error('catalog_page_limit')
 }catch(e){m.error=e.message}finally{m.finishedAt=new Date().toISOString();writeFileSync(resolve(directory,'manifest.json'),JSON.stringify(m,null,2),{mode:0o600})}
 return m
}
async function main(){if(process.argv[2]!=='--execute')throw Error('explicit_execute_required');const c=readSyncConfig();if(c.FOP_QUERIES_PAUSED==='true')throw Error('fop_queries_paused');const runtime=syncRuntimeRequire(c),{KingdeeFopDataProvider}=runtime('fop-data/fop-kingdee.provider');const connection=await new KingdeeFopDataProvider({get:k=>c[k]}).getConnectionContext();if(connection.subject?.tenantId!==c.FOP_REPLICA_TENANT_ID||connection.subject?.userId!==c.FOP_KINGDEE_USER_ID||connection.currentOrganization?.id!==c.FOP_REPLICA_COMPANY_ID)throw Error('catalog_connection_mismatch');c.FOP_OPENAPI_ACCESS_TOKEN=await getToken(c);let last=0
 const query=async opts=>{await new Promise(r=>setTimeout(r,Math.max(0,500-(Date.now()-last))));last=Date.now();return runQuery(c,opts)}
 for(const operation of catalogOperations){const directory=`.runtime/api-20261125/catalog/${operation}`;if(existsSync(directory+'/manifest.json')){const prior=JSON.parse(readFileSync(directory+'/manifest.json'));if(prior.complete){console.log(JSON.stringify({operation,complete:true,rows:prior.rows,reused:true}));continue}renameSync(directory,directory+'-incomplete-'+Date.now())}const m=await captureCatalog(query,operation,directory,{userId:c.FOP_KINGDEE_USER_ID,tenantId:c.FOP_REPLICA_TENANT_ID,companyId:c.FOP_REPLICA_COMPANY_ID,orgNumber:syncScope(c).orgNumber,orgName:'杭州华智云服科技有限公司'});console.log(JSON.stringify({operation,complete:m.complete,rows:m.rows,pages:m.pages.length,error:m.error}));if(!m.complete)process.exitCode=1}
}
if(process.argv[1]&&resolve(process.argv[1])===resolve('scripts/workbench-authorized-catalog-capture.mjs'))main().catch(e=>{console.error(e.message);process.exitCode=1})
