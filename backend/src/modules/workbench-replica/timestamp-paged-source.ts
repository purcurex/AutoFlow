import { sourceTime, sourceId, sameTimestampScope, validateTimestampDocument, type TimestampScope, type TimestampDocument } from './timestamp-sync'
import { type TimestampNumberedSource, type TimestampNumberedQuery } from './timestamp-paged-sync'

export const TIMESTAMP_PAGED_OPERATIONS={
 'hzkj_orders':{operation:'order-list',entries:['hzkj_orders_billentry']},
 'hzkj_alloc_bill':{operation:'allocation',entries:['hzkj_alloc_entry']},
 'hzkj_deliver_bill':{operation:'dispatch',entries:['hzkj_logisticstrackentry']},
 'hzkj_purorderbill':{operation:'purchase',entries:['hzkj_billentry']},
 'hzkj_after_sale_orders':{operation:'rma',entries:['hzkj_after_entryentity']},
 'hzkj_stock_order_new':{operation:'stock',entries:['hzkj_orders_billentry']},
 'hzkj_purapplybill':{operation:'purchase-requisition',entries:['entryentity']},
 'hzkj_deliver_order':{operation:'delivery-notice',entries:['entryentity']},
} as const
const billTypes: Record<string,string> = {
 hzkj_deliver_order:'deliveryNotice', hzkj_deliver_bill:'shipment', hzkj_alloc_bill:'allocation', hzkj_purorderbill:'purchase',
 hzkj_after_sale_orders:'afterSale', hzkj_stock_order_new:'stock', hzkj_purapplybill:'purchaseApply',
}
const legacyEntities = ['hzkj_orders','hzkj_alloc_bill','hzkj_deliver_bill','hzkj_deliver_order']
export interface TimestampPagedProfile {
 version:2; protocol:'ordinary_modified_pages'; tenantId:string;companyId:string;entityCode:string;orgNumber:string
 useBillIds?:boolean; includeCreated?:boolean; packageVersion:'2026-11-16'; readOnly:true; acknowledgeEventualConsistency:boolean
}
type QueryTransport=(parameters:Record<string,unknown>)=>Promise<{report:{success:boolean;errorCategory?:string};rows:unknown[];raw:string|null}>
/** Parse the observed native AND grammar, never predicates embedded in quoted values.
 * This binds the company filter only; it is not evidence of account-wide source coverage. */
export function assertCompanyConjunction(filter:unknown,companyId:string,orgNumber:string,verifiedOrgNumber?:string):void {
 const fail=():never=>{throw Error('timestamp_response_scope_invalid')}
 if(typeof filter!=='string'||filter.length>16000)fail()
 let rest=(filter as string).trim()
 // Native QFilter.toString() wraps the complete expression in square brackets.
 if(rest.startsWith('[')&&rest.endsWith(']'))rest=rest.slice(1,-1)
 const tokens:string[]=[]
 while(rest.trim()){
  const match=/^\s*('(?:[^']|'')*'|[A-Za-z_][A-Za-z0-9_.]*|[0-9]+|>=|<=|<>|=|>|<|\(|\)|,)/.exec(rest)
  if(!match)fail()
  tokens.push(match![1]);rest=rest.slice(match![0].length)
 }
 let i=0
 const peek=(token:string)=>tokens[i]?.toLowerCase()===token
 const literal=():string=>{
  const token=tokens[i++]
  if(!token||!/^(?:[0-9]+|'(?:[^']|'')*')$/.test(token))fail()
  return token.startsWith("'")?token.slice(1,-1).replace(/''/g,"'"):token
 }
 const expression=(depth:number):boolean=>{
  if(depth>32)fail()
  const term=()=>{
   if(peek('(')){i++;const scoped=expression(depth+1);if(!peek(')'))fail();i++;return scoped}
   const field=tokens[i++]?.toLowerCase()
   // These are the fields present in the four published query responses.
   if(!['org','org.id','org.number','hzkj_billtype.number','modifytime','createtime','1'].includes(field))fail()
   const op=tokens[i++]?.toLowerCase();let values:string[]
   if(op==='in'){
    if(!peek('('))fail();i++;values=[literal()]
    while(peek(',')){i++;values.push(literal())}
    if(!peek(')'))fail();i++
   }else{if(!['=','>=','<=','>','<','<>'].includes(op))fail();values=[literal()]}
   if(field==='org'||field==='org.id'){
    if(!['=','in'].includes(op)||values.length!==1||values[0]!==companyId)fail()
    return true
   }
   if(field==='org.number'&&(!['=','in'].includes(op)||values.length!==1||![orgNumber,verifiedOrgNumber].includes(values[0])))fail()
   if(field==='1'&&(op!=='='||values.length!==1||values[0]!=='1'))fail()
   return false
  }
  const conjunction=()=>{
   let scoped=term()
   while(peek('and')){i++;scoped=term()||scoped}
   return scoped
  }
  let scoped=conjunction()
  while(peek('or')){i++;scoped=conjunction()&&scoped}
  return scoped
 }
 const proven=expression(0)
 if(i!==tokens.length||!proven)fail()
}
/** Uses the existing bounded/paused OpenAPI transport. Tenant is configuration context, not a fabricated server proof. */
export class TimestampPagedSource implements TimestampNumberedSource {
 private get billType(){return this.profile.useBillIds===false?undefined:billTypes[this.profile.entityCode]}
 get selectsCreationAndModification(){return this.profile.includeCreated===true&&this.selectsById}
 get selectsById(){return this.ordering==='id'}
 get ordering():'modified'|'id'{return this.profile.entityCode==='hzkj_orders'||this.billType?'id':'modified'}
 private directory:{key:string;ids:string[]}|null=null
 constructor(private readonly profile:TimestampPagedProfile,private readonly paused:()=>boolean,private readonly query:QueryTransport,private readonly identityBasis?:Record<string,unknown>){}
 captureIdentityBasis(){return this.identityBasis??null}
 assertReady(scope:TimestampScope){
  if(this.paused())throw Error('fop_queries_paused')
  const p=this.profile
  if(p?.version!==2||p.protocol!=='ordinary_modified_pages'||p.packageVersion!=='2026-11-16'||p.readOnly!==true||p.acknowledgeEventualConsistency!==true||!Object.prototype.hasOwnProperty.call(TIMESTAMP_PAGED_OPERATIONS,p.entityCode))throw Error('timestamp_profile_unverified')
  if(!this.billType&&!legacyEntities.includes(p.entityCode)||p.useBillIds===true&&!this.billType)throw Error('timestamp_profile_unverified')
  if(!sameTimestampScope({...p,batchId:scope.batchId},scope)||!/^[A-Za-z0-9_.-]{1,100}$/.test(p.tenantId)||!/^[1-9]\d{0,18}$/.test(p.companyId)||!/^[A-Za-z0-9_.-]{1,100}$/.test(p.orgNumber))throw Error('timestamp_profile_scope_mismatch')
 }
 private time(value:unknown):string|null{
  if(value===null||value===undefined||value==='')return null
  if(typeof value!=='string')throw Error('timestamp_invalid_time')
  let time=value.replace(' ','T');if(!/(Z|[+-]\d\d:\d\d)$/.test(time))time+='+08:00'
  sourceTime(time);return time
 }
 async page(scope:TimestampScope,q:TimestampNumberedQuery){
  this.assertReady(scope)
  if(!Number.isInteger(q.pageNo)||q.pageNo<1||q.pageNo>1000||!Number.isInteger(q.pageSize)||q.pageSize<1||q.pageSize>(q.byCreation&&scope.entityCode==='hzkj_orders'?200:100)||sourceTime(q.from)>=sourceTime(q.to))throw Error('timestamp_page_invalid')
  const definition=TIMESTAMP_PAGED_OPERATIONS[this.profile.entityCode as keyof typeof TIMESTAMP_PAGED_OPERATIONS]
  // DTS DateTime examples use UTC+8 wall-clock seconds; the persisted W uses the exact same instant.
  const wall=(v:string)=>{const t=sourceTime(v);if(t%1000000000n!==0n)throw Error('timestamp_window_precision');return new Date(Number(t/1000000n)+8*3600000).toISOString().slice(0,19).replace('T',' ')}
  const billType=this.billType??(q.byCreation&&this.profile.includeCreated&&scope.entityCode==='hzkj_orders'?'platformOrder':undefined)
  if(billType||this.profile.entityCode==='hzkj_orders'&&!q.byCreation){
   const key=JSON.stringify([scope,q.from,q.to,q.pageSize])
   if(q.pageNo===1){
    this.directory=null
    const window=q.byCreation?{startCreatetime:wall(q.from),endCreatetime:wall(q.to)}:{startModifytime:wall(q.from),endModifytime:wall(q.to)}
    const result=await this.query({operation:billType?'bill-ids':'fulfillment-ids',...(billType?{billType}:{}),orgNumber:this.profile.orgNumber,...window,saveResponse:true})
    this.assertReady(scope)
    if(result.report.errorCategory==='response-too-large')throw Error('timestamp_directory_response_too_large')
    if(!result.report.success||!result.raw)throw Error('timestamp_source_rejected')
    const d=JSON.parse(result.raw).data
    if(d?.orgNumber!==this.profile.orgNumber||(billType?d.billType!==billType:d.tenantId!==scope.tenantId||d.organizationId!==scope.companyId||d.formId!=='hzkj_orders')||!Array.isArray(d.ids)||!/^\d+$/.test(String(d.total))||BigInt(d.total)!==BigInt(d.ids.length))throw Error('timestamp_directory_scope_invalid')
    if(d.ids.length>100000)throw Error('timestamp_directory_response_too_large')
    const ids=d.ids.map(sourceId)
    if(ids.some((id:string,i:number)=>i>0&&BigInt(id)<=BigInt(ids[i-1])))throw Error('timestamp_directory_invalid')
    if(!q.byCreation&&this.selectsCreationAndModification){
     const creationType=billType??'platformOrder'
     const created=await this.query({operation:'bill-ids',billType:creationType,orgNumber:this.profile.orgNumber,startCreatetime:wall(q.from),endCreatetime:wall(q.to),saveResponse:true})
     this.assertReady(scope)
     if(created.report.errorCategory==='response-too-large')throw Error('timestamp_directory_response_too_large')
     if(!created.report.success||!created.raw)throw Error('timestamp_source_rejected')
     const c=JSON.parse(created.raw).data
     if(c?.orgNumber!==this.profile.orgNumber||c.billType!==creationType||!Array.isArray(c.ids)||String(c.total)!==String(c.ids.length))throw Error('timestamp_directory_scope_invalid')
     const createdIds=c.ids.map(sourceId)
     if(createdIds.some((id:string,i:number)=>i>0&&BigInt(id)<=BigInt(createdIds[i-1])))throw Error('timestamp_directory_invalid')
     ids.push(...createdIds)
    }
    const union=[...new Set<string>(ids)].sort((a,b)=>BigInt(a)<BigInt(b)?-1:1)
    if(union.length>100000)throw Error('timestamp_directory_response_too_large')
    this.directory={key,ids:union}
   }
   if(!this.directory||this.directory.key!==key)throw Error('timestamp_directory_required')
   const ids=this.directory.ids.slice((q.pageNo-1)*q.pageSize,q.pageNo*q.pageSize),totalCount=this.directory.ids.length
   if(!ids.length){if(q.pageNo!==1||totalCount!==0)throw Error('timestamp_page_invalid');return {scope,rows:[],totalCount,lastPage:true}}
   const skippedOversizedIds=ids.filter(id=>q.deferredPurchaseIds?.has(id))
   const remainingIds=ids.filter(id=>!q.deferredPurchaseIds?.has(id))
   const fetchDetails=async(batch:string[],pageSize:number):Promise<TimestampDocument[]>=>{
    const result=await this.query({operation:definition.operation,orgNumber:this.profile.orgNumber,ids:batch,pageNo:1,pageSize,saveResponse:true,
     ...(!q.byCreation&&['shipment','allocation','deliveryNotice'].includes(billType??'')?{startModifytime:this.selectsCreationAndModification?'1970-01-01 00:00:00':wall(q.from),endModifytime:wall(q.to)}:{}),
     ...(['order-list','purchase','stock','purchase-requisition','delivery-notice'].includes(definition.operation)?{startTime:'1970-01-01 00:00:00',endTime:wall(q.to)}:{})})
    this.assertReady(scope)
    if(result.report.errorCategory==='response-too-large'){
     if(batch.length===1){
      if(definition.operation!=='purchase')throw Error('timestamp_detail_response_too_large')
      skippedOversizedIds.push(batch[0])
      return []
     }
     const middle=Math.ceil(batch.length/2)
     return [...await fetchDetails(batch.slice(0,middle),middle),...await fetchDetails(batch.slice(middle),batch.length-middle)]
    }
    if(!result.report.success||!result.raw)throw Error('timestamp_source_rejected')
    const data=JSON.parse(result.raw).data
    if(!data||data.totalCount!==batch.length||data.lastPage!==true||data.pageNo!==1||data.pageSize!==pageSize||!Array.isArray(data.rows)||data.rows.length!==batch.length)throw Error('timestamp_id_batch_incomplete')
    const requested=new Set(batch)
    const byId=new Map<string,any>()
    for(const raw of data.rows){if(!raw||typeof raw.id!=='string'||!requested.has(raw.id)||byId.has(raw.id)||raw.org_id!==undefined&&raw.org_id!==scope.companyId||raw.org_number!==undefined&&raw.org_number!==this.profile.orgNumber)throw Error('timestamp_document_scope_invalid');byId.set(raw.id,raw)}
    return batch.map(id=>{
     const raw=byId.get(id)
     for(const entry of definition.entries)if(raw[entry]!==null&&!Array.isArray(raw[entry]))throw Error('timestamp_partial_details')
     const row={id,companyId:scope.companyId,createdAt:this.time(raw.createtime),modifiedAt:this.time(raw.modifytime),raw}
     validateTimestampDocument(row,scope)
     const selectedTime=q.byCreation?row.createdAt:row.modifiedAt
     const newlyCreated=!q.byCreation&&this.selectsCreationAndModification&&row.createdAt&&sourceTime(row.createdAt)>=sourceTime(q.from)&&sourceTime(row.createdAt)<sourceTime(q.to)
     if(!newlyCreated&&(!selectedTime||sourceTime(selectedTime)<sourceTime(q.from)||q.byCreation&&sourceTime(selectedTime)>=sourceTime(q.to)))throw Error('timestamp_row_outside_window')
     return row
    })
   }
   const rows=remainingIds.length?await fetchDetails(remainingIds,q.pageSize):[]
   return {scope,rows,totalCount,lastPage:q.pageNo*q.pageSize>=totalCount,...(skippedOversizedIds.length?{skippedOversizedIds}:{})}
  }
  const result=await this.query({operation:definition.operation,orgNumber:this.profile.orgNumber,...(q.byCreation?{createtime:wall(q.to)}:{startModifytime:wall(q.from),endModifytime:wall(q.to)}),pageNo:q.pageNo,pageSize:q.pageSize,saveResponse:true})
  this.assertReady(scope)
  if(!result?.report?.success||!result.raw)throw Error('timestamp_source_rejected')
  let envelope:any;try{envelope=JSON.parse(result.raw)}catch{throw Error('timestamp_page_invalid')}
  const data=envelope.data
  if(envelope.status!==true||!['0',0].includes(envelope.errorCode)||!data||data.pageNo!==q.pageNo||data.pageSize!==q.pageSize||!Array.isArray(data.rows)||!Number.isSafeInteger(data.totalCount)||data.totalCount<0||typeof data.lastPage!=='boolean')throw Error('timestamp_page_invalid')
  // Existing queries expose applied filters. This checks requested company binding only;
  // it does not certify integration-account coverage, tenant scope or a snapshot.
  const verifiedOrgNumber=this.identityBasis?.organizationNumber
  const responseOrgNumber=typeof verifiedOrgNumber==='string'?verifiedOrgNumber:this.profile.orgNumber
  assertCompanyConjunction(data.filter,scope.companyId,this.profile.orgNumber,responseOrgNumber)
  const rows:TimestampDocument[]=data.rows.map((raw:any)=>{
   if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('timestamp_document_invalid')
   if(raw.org_id!==undefined&&raw.org_id!==scope.companyId||raw.org_number!==undefined&&![this.profile.orgNumber,responseOrgNumber].includes(raw.org_number))throw Error('timestamp_document_scope_invalid')
   // Native API serializes empty collections as explicit null; omission is still incomplete.
   for(const key of definition.entries)if(raw[key]!==null&&!Array.isArray(raw[key]))throw Error('timestamp_partial_details')
   const row={id:sourceId(raw.id),companyId:scope.companyId,createdAt:this.time(raw.createtime),modifiedAt:this.time(raw.modifytime),raw}
   validateTimestampDocument(row,scope);return row
  })
  return {scope,rows,totalCount:data.totalCount,lastPage:data.lastPage}
 }
}
