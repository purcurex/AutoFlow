/** Fulfillment display is derived only from the fulfillment order's header state. */
export const orderFulfillmentStatuses = ['unfulfilled', 'partial_fulfilled', 'fulfilled', 'fulfillment_cancelled'] as const
export type OrderFulfillmentStatus = typeof orderFulfillmentStatuses[number]
export function orderFulfillmentStatus(order: { businessStatus?: { order?: string | null } }): OrderFulfillmentStatus {
  const state = order.businessStatus?.order
  return state === 'partial_fulfilled' || state === 'fulfilled' || state === 'fulfillment_cancelled' ? state : 'unfulfilled'
}

/** SQL counterpart for captured native header codes; no downstream joins are needed. */
export function orderFulfillmentStatusSql(column: string): string {
  return `(CASE ${column} WHEN '5' THEN 'partial_fulfilled' WHEN '4' THEN 'fulfilled' WHEN '6' THEN 'fulfillment_cancelled' ELSE 'unfulfilled' END)`
}
