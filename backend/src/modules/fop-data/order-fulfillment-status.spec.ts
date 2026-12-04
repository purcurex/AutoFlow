import { orderBusinessStatus } from './order-business-status'
import { getTaskStatus, taskStatusLabel } from './workbench-status'
import { matchesQueue } from './workbench-queue-rules'
import { isStageCompleted } from './completed-orders'
import { compareFulfillmentOrders } from './fop-order-sort'
import type { FopOrder } from './fop-data.types'

describe('fulfillment header status contract', () => {
  const row = (state: string | null) => ({ id: String(state), reviewStatus: 'approved', paymentStatus: 'paid',
    businessStatus: orderBusinessStatus({ hzkj_orderstatus: state, hzkj_fulfillment_status: '' }),
    dispatchTaskStatus: 'unknown', dispatchDocuments: null, fulfillmentProgress: { shopifySync: 'unknown' },
  } as unknown as FopOrder)
  it.each([
    ['4', 'fulfilled', '已履约'], ['5', 'partial_fulfilled', '部分履约'], ['6', 'fulfillment_cancelled', '履约取消'],
    ...['0', 'no', '1', '2', '3', '', null, 'future'].map(value => [value, 'unfulfilled', '待履约']),
  ])('maps order state %s without source shipment or dispatch facts', (state, expected, label) => {
    const order = row(state)
    expect(getTaskStatus(order, 'dispatch')).toBe(expected)
    expect(taskStatusLabel(getTaskStatus(order, 'dispatch'), 'dispatch')[0]).toBe(label)
  })
  it.each(['', 'unfulfilled', 'partial', 'fulfilled'])('partitions lists by the header despite conflicting source shipment %s', sourceShipment => {
    for (const state of ['0', 'no', '1', '2', '3', '4', '5', '6']) {
      const order = row(state); order.businessStatus!.sourceShipment = sourceShipment
      expect(matchesQueue(order, 'dispatch')).toBe(['2','3','5'].includes(state))
      expect(isStageCompleted(order, 'dispatch')).toBe(state === '4')
    }
  })
  it('sorts by the four visible fulfillment states', () => {
    const orders = ['6','4','2','5'].map(row)
    orders.sort((a,b) => compareFulfillmentOrders(a,b,{ queue:'dispatch',sortBy:'dispatchDocumentStatus',sortOrder:'asc' }))
    expect(orders.map(order => order.id)).toEqual(['2','5','4','6'])
  })
})
