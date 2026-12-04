import { matchesQueue } from './workbench-queue-rules'
import { isStageCompleted } from './completed-orders'
import { collectedWhere } from '../workbench-replica/collected-workbench-query'
import { buildLocalOrderQuery } from '../workbench-replica/local-workbench-query'
import { normalizeCollectedOrder } from './collected-order-normalizer'
import { taskStatusOptions, taskStatusLabel } from './workbench-status'
import type { FopOrder } from './fop-data.types'

describe('native fulfillment queue scope',()=>{
 it.each(['hzkj_orders_BT','hzkj_orders_BT_Sample'])('keeps %s unpaid despite contradictory auxiliary facts',type=>{
  for(const status of ['no','1']){
   const normalized=normalizeCollectedOrder({id:'1',billno:'TO1',hzkj_org:{id:'100'},hzkj_billtype:{number:type},billstatus:'C',hzkj_orderstatus:status,hzkj_receipt_status:'1',hzkj_fulfillment_status:'fulfilled',hzkj_sourcepayststus:'refunded',hzkj_orders_billentry:[]},{companyId:'100'})
   const row={...normalized.display,businessStatus:{order:status==='no'?'sku_unlinked':'unpaid'}} as FopOrder
   expect(matchesQueue(row,'unpaid')).toBe(true)
  }
 })
 it.each(['paid','processing','partial_fulfilled','fulfilled','fulfillment_cancelled'])('has disjoint pending/completed dispatch for %s',state=>{
  const row={reviewStatus:'approved',paymentStatus:'unknown',businessStatus:{order:state}} as unknown as FopOrder
  expect(matchesQueue(row,'dispatch')).toBe(['paid','processing','partial_fulfilled'].includes(state))
  expect(isStageCompleted(row,'dispatch')).toBe(state==='fulfilled')
 })
 it('exposes only the two pending dispatch filters',()=>{
  expect(taskStatusOptions('dispatch')).toEqual(['unfulfilled','partial_fulfilled'])
  expect(taskStatusLabel('unfulfilled','dispatch')[0]).toBe('待履约')
 })
 it('uses order state alone for unpaid and does not silently exclude undated or old records',()=>{
  for(const skuAssociation of ['linked','unlinked']){
   const q=collectedWhere('b',['employee'],{queue:'unpaid',skuAssociation})
   expect(q.where).toContain(skuAssociation==='unlinked'?"raw_order_status='no'":"raw_order_status='1'")
   expect(q.where).not.toMatch(/sourcepay|salesSource|hzkj_fulfillment_status|raw_payment_status|consumer_paid_at >=/)
   expect(q.where).toContain('owner_employee_id = ANY')
  }
  expect(buildLocalOrderQuery([],{queue:'unpaid'}).where).not.toContain('consumer_paid_at >=')
 })
 it('uses identical dispatch state boundaries in collected and formal local SQL',()=>{
  for(const completed of [false,true]){
   const c=collectedWhere('b',null,{queue:'dispatch',completed,timeRange:'all'})
   const l=buildLocalOrderQuery([],{queue:'dispatch',completed,timeRange:'all'})
   expect(c.where).toContain(completed?"raw_order_status='4'":"raw_order_status IN ('2','3','5')")
   expect(l.where).toContain(completed?"native.raw_order_status='4'":"native.raw_order_status IN ('2','3','5')")
  }
 })
})
