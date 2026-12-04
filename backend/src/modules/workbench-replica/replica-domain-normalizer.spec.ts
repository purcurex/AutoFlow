import { normalizeReplicaGroup, sourceEntityIdentity } from './replica-domain-normalizer'
import { completeFulfillmentDomainFixture } from './replica-domain.fixture'
const scope = {connectionId:'00000000-0000-4000-a000-000000000001',companyId:'00000000-0000-4000-a000-000000000002',datasetId:'00000000-0000-4000-a000-000000000003'}
const doc = (): any => ({eventId:'evt-1',entityCode:'hzkj_orders',sourceId:'90071992547409931',sourceVersion:'999999999999999999999',operation:'upsert',documentNumber:'TO-1',linesComplete:true,relationsComplete:true,sourceFields:{rawBillStatus:'C'},header:{rawPurchaseStatus:'0',rawDeliveryStatus:'0',totalAmount:'1.00000001',customerPaidAt:'2026-11-11T01:00:00+08:00'},packages:[],entries:[{entryEntity:'entry',sourceEntryId:'90071992547409933',skuCode:'SKU',quantity:'1.00000001'}],relations:[],workbench:{ownerEmployeeIds:['large-id'],ownershipVerifiedAt:'2026-11-11T01:00:00+08:00',ownershipVersion:'v1',customerName:'Customer',customerPaymentState:'paid',cancelled:false}})
const group = (document=doc()): any => ({schemaVersion:'fop-replica-domain/1',groupKey:'group-1',afterCursor:null,endCursor:'opaque-1',committedAt:'2026-11-11T01:00:00+08:00',expectedCount:1,documents:[document]})
it('normalizes domain facts with scope-isolated deterministic ids and exact decimal/source identity strings',()=>{
 const a=normalizeReplicaGroup(scope,group()),b=normalizeReplicaGroup(scope,group())
 expect(a).toEqual(b);expect(a.events[0].sourceId).toBe('90071992547409931');expect(a.events[0].sourceVersion).toBe('999999999999999999999')
 expect(a.events[0].localDocumentId).toBe(sourceEntityIdentity(scope,'hzkj_orders','90071992547409931'))
 expect(normalizeReplicaGroup({...scope,datasetId:'00000000-0000-4000-a000-000000000004'},group()).events[0].localDocumentId).not.toBe(a.events[0].localDocumentId)
 expect(a.events[0].rows.find(r=>r.table==='hz_fop_source_lines')?.values.quantity).toBe('1.00000001')
 const projection=a.projections[0].rows.find(r=>r.table==='hz_fop_workbench_orders')!.values
 expect(projection.customer_paid_at).toBe('2026-11-11T01:00:00+08:00');expect(projection.consumer_paid_at).toBe(doc().header.consumerPaidAt??null)
 expect(projection.order_review_state).toBe('approved');expect(projection.supplier_payment_state).toBe('unknown');expect(projection.readiness).toBe('incomplete')
})
it('rejects SQL/table injection, numeric IDs/versions, incomplete entries and unsupported entities',()=>{
 for(const edit of [(d:any)=>d.rows=[],(d:any)=>d.sourceId=9007199254740991,(d:any)=>d.sourceVersion=1,(d:any)=>d.linesComplete=false,(d:any)=>d.relationsComplete=false,(d:any)=>d.header.table='users',(d:any)=>d.entityCode='unknown_entity']){const d=doc();edit(d);expect(()=>normalizeReplicaGroup(scope,group(d))).toThrow()}
})
it('publishes receipt notice independently with exact complete inbound quantities and source ownership',()=>{
 const d=doc();d.entityCode='hzkj_receiptnotice';delete d.packages;d.header={warehouseId:'warehouse',supplierId:'supplier',rawWmsStatus:'10',supplierShippedAt:'2026-11-11T01:00:00Z',trackingNumber:'SF1'};d.entries[0].inboundQuantity='0.00000001';d.workbench={ownerEmployeeIds:['owner'],ownershipVerifiedAt:'2026-11-11T01:00:00Z',ownershipVersion:'v1',shipmentState:'shipped',carrierName:'顺丰'}
 const result=normalizeReplicaGroup(scope,group(d));expect(result.projections).toHaveLength(0);const p=result.receiptNotices![0]
 expect(p.rows[0].values).toMatchObject({quantity:'1.00000001',inbound_quantity:'0.00000001',carrier_name:'顺丰',owner_employee_ids:['owner']})
 delete d.entries[0].inboundQuantity;expect(()=>normalizeReplicaGroup(scope,group(d))).toThrow('inboundQuantity')
})
it('derives relation endpoints and tombstone publications without accepting local IDs',()=>{
 const d=doc();d.operation='delete';delete d.header;delete d.workbench;d.entries=[]
 const out=normalizeReplicaGroup(scope,group(d));expect(out.events[0].rows).toEqual([]);expect(out.projections[0]).toMatchObject({deleted:true,rows:[]})
 const relation=doc();relation.relations=[{sourceRelationId:'r-1',relationType:'dispatch',from:{entityCode:'hzkj_orders',sourceId:relation.sourceId},to:{entityCode:'hzkj_deliver_bill',sourceId:'dispatch-1'}}]
 const r=normalizeReplicaGroup(scope,group(relation)).events[0].rows.find(r=>r.table==='hz_fop_document_relations')!
 expect(r.values.from_document_id).toBe(sourceEntityIdentity(scope,relation.entityCode,relation.sourceId));expect(r.values.removed_at).toBeNull();expect(r.values.holder_document_id).toBe(r.values.from_document_id)
})
it('requires complete entity-specific collections and does not infer unknown bill statuses',()=>{
 const d=doc();d.sourceFields.rawBillStatus='mystery';const out=normalizeReplicaGroup(scope,group(d));expect(out.projections[0].rows[0].values.order_review_state).toBe('unknown')
 for(const [entity,collection]of [['hzkj_orders','packages'],['hzkj_deliver_bill','trackingNumbers'],['hzkj_purorderbill','platformOrders']]){const d=doc();d.entityCode=entity;d.header={};delete d.packages;delete d[collection];expect(()=>normalizeReplicaGroup(scope,group(d))).toThrow('complete')}
})
it('adds relation-derived affected orders to require their same-group publication',()=>{
 const d=doc();d.entityCode='hzkj_deliver_bill';delete d.packages;d.header={};d.trackingNumbers=[];d.relations=[{sourceRelationId:'r',relationType:'dispatch',from:{entityCode:'hzkj_orders',sourceId:'order-2'},to:{entityCode:'hzkj_deliver_bill',sourceId:d.sourceId}}]
 expect(()=>normalizeReplicaGroup(scope,group(d))).toThrow('Missing affected order projection')
})
it('publishes explicit procurement demand and allocation facts with stable source line references',()=>{
 const d=doc();const orderLine={entityCode:d.entityCode,sourceId:d.sourceId,entryEntity:'entry',sourceEntryId:d.entries[0].sourceEntryId}
 d.workbench.procurementDemands=[{line:orderLine,effectiveOrderQuantity:'1',stockCoveredQuantity:'0',requiredQuantity:'1',allocatedQuantity:'1',unassignedQuantity:'0',unitCode:'piece'}]
 d.workbench.purchaseAllocations=[{sourceAllocationId:'allocation-1',line:orderLine,purchaseLine:{entityCode:'hzkj_purorderbill',sourceId:'purchase-1',entryEntity:'entry',sourceEntryId:'purchase-line-1'},allocatedRequirementQuantity:'1',purchasedQuantity:'1',supplierShippedQuantity:'0',inboundQuantity:'0',cancelledQuantity:'0',returnedQuantity:'0',remainingSupplyQuantity:'1'}]
 const out=normalizeReplicaGroup(scope,group(d));expect(out.projections[0].rows.find(r=>r.table==='hz_fop_workbench_procurement_demands')?.values).toMatchObject({calculation_state:'known',required_quantity:'1'})
 expect(out.projections[0].rows.find(r=>r.table==='hz_fop_workbench_purchase_allocations')?.values).toMatchObject({allocation_state:'known',purchase_document_id:sourceEntityIdentity(scope,'hzkj_purorderbill','purchase-1'),supplier_shipped_quantity:'0'})
})
it('provides an explicit complete synthetic unpaid fixture that is ready and has correct queue membership',()=>{
 const fixture=completeFulfillmentDomainFixture();fixture.documents[0].header!.rawOrderStatus='1';fixture.documents[0].workbench!.outboundState='pending';const out=normalizeReplicaGroup(scope,fixture);expect(out.projections[0].rows[0].values).toMatchObject({readiness:'ready',total_amount:'10',currency_code:'USD'})
 expect(out.projections[0].rows.find(r=>r.table==='hz_fop_workbench_memberships'&&r.values.queue_code==='unpaid')?.values.classification_state).toBe('member')
})
it('classifies complete current related documents locally instead of leaving RMA permanently unknown',()=>{
 const g=completeFulfillmentDomainFixture() as any
 g.documents[0].workbench.relatedDocuments=[]
 let out=normalizeReplicaGroup(scope,g);expect(out.projections[0].rows.find(r=>r.table==='hz_fop_workbench_memberships'&&r.values.queue_code==='rma')?.values.classification_state).toBe('non_member')
 g.documents[0].workbench.relatedDocuments=[{entityCode:'hzkj_after_sale_orders',sourceId:'rma-1',sourceVersion:'2',relationRevision:'0'}]
 out=normalizeReplicaGroup(scope,g);expect(out.projections[0].rows.find(r=>r.table==='hz_fop_workbench_memberships'&&r.values.queue_code==='rma')?.values.classification_state).toBe('member')
 expect(out.projections[0].rows.some(r=>r.table==='hz_fop_projection_dependencies'&&r.values.source_document_id===sourceEntityIdentity(scope,'hzkj_after_sale_orders','rma-1'))).toBe(true)
})
it('allows stock projections with explicit applicable facts and keeps inapplicable outbound unknown',()=>{
 const g=completeFulfillmentDomainFixture() as any,d=g.documents[0]
 d.entityCode='hzkj_stock_order_new';d.header={customerId:'customer',ownerEmployeeId:'owner',warehouseId:'warehouse',stockType:'full_payment',totalAmount:'10',settlementCurrency:'USD',businessCreatedAt:'2026-11-11T01:00:00Z',rawPurchaseStatus:'0'};d.workbench={ownerEmployeeIds:['owner'],ownershipVersion:'v1',ownershipVerifiedAt:'2026-11-11T01:00:00Z',cancelled:false,customerPaymentState:'unpaid',purchaseCoverageState:'not_ordered',platformOrderState:'not_pushed',supplierPaymentState:'unpaid',supplierShipmentState:'pending'}
 const out=normalizeReplicaGroup(scope,g);expect(out.projections[0].rows[0].values).toMatchObject({readiness:'ready',outbound_state:'unknown',stock_type:'full_payment'})
})

it.each(['2','3','4','5','6'])('uses native header %s for exclusive fulfillment memberships',status=>{
 const g=completeFulfillmentDomainFixture() as any
 g.documents[0].sourceFields.rawBillStatus='C';g.documents[0].header.rawOrderStatus=status
 const memberships=normalizeReplicaGroup(scope,g).projections[0].rows.filter(r=>r.table==='hz_fop_workbench_memberships')
 for(const [queue,expected] of [['dispatch',['2','3','5'].includes(status)],['dispatch_completed',status==='4']] as const)
  expect(memberships.find(r=>r.values.queue_code===queue)?.values.classification_state).toBe(expected?'member':'non_member')
})

it('never overwrites physical service-feed outbound with a header that includes virtual products',()=>{
 const fixture=completeFulfillmentDomainFixture();fixture.documents[0].workbench!.outboundState='pending';fixture.documents[0].header!.rawDeliveryStatus='2'
 const projection=normalizeReplicaGroup(scope,fixture).projections[0]
 expect(projection.rows[0].values.outbound_state).toBe('pending')
 expect(projection.rows.find(r=>r.table==='hz_fop_workbench_memberships'&&r.values.queue_code==='warehouse_completed')?.values.classification_state).toBe('non_member')
})

describe('formal memberships preserve current queue boundaries', () => {
 const membership = (g: any, queue: string) => normalizeReplicaGroup(scope,g).projections[0].rows.find(r=>r.table==='hz_fop_workbench_memberships'&&r.values.queue_code===queue)?.values.classification_state
 const ready = () => {
  const g=completeFulfillmentDomainFixture() as any,d=g.documents[0]
  d.sourceFields.rawBillStatus='C';d.header.rawOrderStatus='2';d.workbench.outboundState='pending'
  return g
 }
 it.each([['allocation','incomplete'],['allocation_review','ready']])('does not require payment or unfinished outbound for %s', (queue, readiness) => {
  const g=ready(),w=g.documents[0].workbench
  Object.assign(w,{allocationCreated:true,stockReadinessState:readiness,allocationReviewState:'pending',customerPaymentState:'unpaid',outboundState:'completed'})
  expect(membership(g,queue)).toBe('member')
  g.documents[0].sourceFields.rawBillStatus='B'
  expect(membership(g,queue)).toBe('non_member')
 })
 it('requires approved fulfillment and an allocation for allocation completion', () => {
  const g=ready(),w=g.documents[0].workbench
  Object.assign(w,{allocationCreated:false,stockReadinessState:'ready',allocationReviewState:'approved'})
  expect(membership(g,'allocation_completed')).toBe('non_member')
  w.allocationCreated=true
  expect(membership(g,'allocation_completed')).toBe('member')
  g.documents[0].sourceFields.rawBillStatus='B'
  expect(membership(g,'allocation_completed')).toBe('non_member')
 })
 it('does not turn an intercepted pending shipment into a missing warehouse task', () => {
  const g=ready()
  Object.assign(g.documents[0].workbench,{allocationCreated:true,customerPaymentState:'paid',stockReadinessState:'ready',allocationReviewState:'approved',interceptStatus:'intercepted'})
  expect(membership(g,'shipping')).toBe('member')
 })
 it.each(['refunded','partially_refunded'])('excludes %s procurement from pending payment', status => {
  const g=ready()
  Object.assign(g.documents[0].workbench,{customerPaymentState:'paid',purchaseCoverageState:'ordered',platformOrderState:'not_pushed',supplierPaymentState:status})
  expect(membership(g,'procurement')).toBe('non_member')
 })
 it('excludes cancelled or unpaid procurement completion', () => {
  const g=ready(),w=g.documents[0].workbench
  Object.assign(w,{purchaseCoverageState:'ordered',supplierShipmentState:'shipped',customerPaymentState:'unpaid'})
  expect(membership(g,'procurement_completed')).toBe('non_member')
  w.customerPaymentState='paid';w.cancelled=true
  expect(membership(g,'procurement_completed')).toBe('non_member')
 })
 it('requires paid, approved and active stock before procurement membership', () => {
  const g=ready(),d=g.documents[0]
  d.entityCode='hzkj_stock_order_new';d.header={customerId:'customer',ownerEmployeeId:'fixture-employee',warehouseId:'warehouse',stockType:'full_payment',totalAmount:'10',settlementCurrency:'USD',businessCreatedAt:'2026-11-11T01:00:00Z',rawPurchaseStatus:'0'}
  expect(membership(g,'stock_procurement')).toBe('non_member')
  d.workbench.customerPaymentState='paid'
  expect(membership(g,'stock_procurement')).toBe('member')
  d.sourceFields.rawBillStatus='B'
  expect(membership(g,'stock_procurement')).toBe('non_member')
  d.sourceFields.rawBillStatus='C';d.workbench.cancelled=true
  expect(membership(g,'stock_procurement')).toBe('non_member')
 })
})

it.each(['no','1'])('uses raw order state %s for unpaid membership despite collected receipt state',status=>{
 const g=completeFulfillmentDomainFixture() as any
 g.documents[0].header.rawOrderStatus=status;g.documents[0].workbench.customerPaymentState='paid'
 const rows=normalizeReplicaGroup(scope,g).projections[0].rows
 expect(rows.find(r=>r.table==='hz_fop_workbench_memberships'&&r.values.queue_code==='unpaid')?.values.classification_state).toBe('member')
})
