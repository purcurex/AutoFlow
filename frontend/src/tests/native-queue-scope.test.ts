import { describe,it,expect } from 'vitest'
import { matchesFopQueue,type FopOrder } from '@/api/fop-orders'
import { matchesCompletedQueue } from '@/utils/completed-orders'
import { taskStatusOptions,taskStatusLabel } from '@/utils/workbench-status'
describe('native fulfillment queue scope',()=>{
 it.each(['hzkj_orders_BT','hzkj_orders_BT_Sample'])('keeps %s unpaid from native state alone',orderTypeCode=>{
  for(const order of ['sku_unlinked','unpaid']) {
   const row={orderTypeCode,businessStatus:{order,sourceShipment:'fulfilled'},paymentStatus:'paid',sourcePaymentStatus:'refunded'} as unknown as FopOrder
   expect(matchesFopQueue(row,'unpaid')).toBe(true)
  }
  expect(matchesFopQueue({businessStatus:{order:'paid'},paymentStatus:'unpaid'} as FopOrder,'unpaid')).toBe(false)
 })
 it.each(['paid','processing','partial_fulfilled','fulfilled','fulfillment_cancelled'])('partitions %s without source shipment dependence',order=>{
  const row={businessStatus:{order,sourceShipment:'fulfilled'},reviewStatus:'approved',paymentStatus:'unknown'} as unknown as FopOrder
  expect(matchesFopQueue(row,'dispatch')).toBe(['paid','processing','partial_fulfilled'].includes(order))
  expect(matchesFopQueue(row,'dispatch',undefined,true)).toBe(order==='fulfilled')
  expect(matchesCompletedQueue(row,'dispatch')).toBe(order==='fulfilled')
 })
 it('shows just pending and partial in dispatch filters',()=>{
  expect(taskStatusOptions('dispatch')).toEqual(['unfulfilled','partial_fulfilled'])
  expect(taskStatusLabel('unfulfilled','dispatch')[0]).toBe('待履约')
 })
})
