import { workbenchListQuery } from '@/utils/workbench-list-cache'
import { hasDispatchException } from '@/utils/order-dispatch-status'
import { matchesCollectedAllocation } from '@/utils/collected-allocation'
import type { WorkbenchDataAvailability, WorkbenchReplicaSnapshot } from './workbench-replica'
import { beginWorkbenchCount } from '@/utils/workbench-counts'
import { isProcurementReady } from '@/utils/workbench-queue-rules'
import { matchesCompletedQueue } from '@/utils/completed-orders'
import { canFilterTaskStatus, type TaskStatus } from '@/utils/workbench-status'
import { canFilterProcurementStage, type ProcurementStage } from '@/utils/procurement-stage'
export const FOP_EXCEPTION_TYPES = ['logistics_exception', 'dispatch_exception', 'allocation_exception', 'procurement_exception', 'outbound_exception', 'delivery_exception'] as const
export type FopExceptionType = typeof FOP_EXCEPTION_TYPES[number]
export const fopOrderQueues = ['unpaid', 'review', 'procurement', 'procurement_shipping', 'allocation', 'allocation_review', 'dispatch', 'shipping', 'exceptions'] as const
export type FopOrderQueue = typeof fopOrderQueues[number]
export type ProcurementSourceFilter = 'full_payment' | 'deposit' | 'direct'
export interface ProcurementSourceRecord {
  stockId: string
  stockNumber?: string | null
  recordId: string
  orderNumber: string
  skuId: string
  skuNumber: string | null
  stockType: '1' | '2' | null
  /** Native purchase status of this stock order, independent of the fulfillment product line. */
  stockPurchaseStatus?: string | null
  status: '0' | '1' | null
  quantity: string | null
  usedAt: string | null
}
/** Verified order+SKU aggregate; attached only to the first matching product row. */
export interface ProcurementSource {
  skuId: string
  sku: string | null
  lineIds: string[]
  demandQuantity: string
  fullPaymentQuantity: string | null
  depositQuantity: string | null
  directQuantity: string | null
  fullPaymentReserved: string | null
  fullPaymentUsed: string | null
  depositReserved: string | null
  depositUsed: string | null
  complete: boolean
  records: ProcurementSourceRecord[]
  /** Same-company, same-SKU document references read from the local replica. */
  documentGroups?: { source: ProcurementSourceFilter; documents: { id: string; number: string }[]; unresolved: boolean }[]
}
export interface FopOrderItem {
  englishPickingName?: string | null
  procurementSource?: ProcurementSource | null
  /** Verified FOP virtual-product classification; null/absent remains unknown. */
  isVirtual?: boolean | null
  purchaseState?: string
  id?: string
  parentId?: string
  rowType?: number
  productId?: string
  sku: string
  name: string
  imageUrl: string | null
  variant: string
  quantity: number | null
}
/** Independent, normalized FOP facts; unknown must never be inferred as pending. */
export interface FulfillmentProgress {
  /** Effective allocation document exists; missing/null cannot enter allocation or warehouse queues. */
  allocationCreated?: boolean | null
  shopifySync: 'pending' | 'synced' | 'not_required' | 'unknown'
  supplierShipment: 'pending' | 'partial' | 'shipped' | 'not_required' | 'unknown'
  stockReadiness: 'incomplete' | 'ready' | 'unknown'
  allocationReview: 'pending' | 'approved' | 'unknown'
  outbound: 'pending' | 'partial' | 'completed' | 'not_required' | 'unknown'
}

/** Aggregated over effective linked purchases; independent of customer payment. */
export interface ProcurementProgress {
  /** Missing on older adapters means unknown; a known unfinished 1688 push remains a procurement task. */
  purchaseApplication?: 'not_created' | 'partial' | 'created' | 'not_required' | 'unknown'
  alibabaOrder?: 'not_pushed' | 'partial' | 'pushed' | 'not_required' | 'unknown'
  /** Logistics prerequisite for the actual 1688 push only, not permission/readiness to purchase. */
  logisticsGate?: 'pending_dispatch' | 'pending_logistics' | 'satisfied' | 'not_required' | 'unknown'
  purchaseOrder: 'not_ordered' | 'partial' | 'ordered' | 'cancelled' | 'not_required' | 'unknown'
  supplierPayment: 'unpaid' | 'partial' | 'paid' | 'refunded' | 'partially_refunded' | 'not_required' | 'unknown'
}

/** Effective linked dispatch documents; never inferred from customer payment or Shopify sync. */
export interface DispatchDocument {
  trackingNumbers?: LogisticsTrackingNumber[] | null
  rawInterceptStatus?: string | null
  association?: { state: string }
  deliveryStatus?: string | null
  id: string
  number: string
  status: 'draft' | 'submitted' | 'approved' | 'unknown'
}

/** Shipping recipient on this fulfillment order, never the customer account profile. */
export interface ShippingRecipient {
  name: string | null
  phone: string | null
  email: string | null
  state: string | null
  city: string | null
  postalCode: string | null
  addressLine1: string | null
  addressLine2: string | null
}

export interface LogisticsChannel { name: string | null; code: string | null }

export interface LogisticsTrackingNumber { type: 'full' | 'first_mile' | 'last_mile'; number: string }
export interface LogisticsInfo {
  /** FOP fulfillment-package tracking; independent of local Shopify selection evidence. */
  packageTrackingNumber?: string | null
  packageNumber?: string | null
  /** Actual channel for this same package; never inferred by array position. */
  channelName?: string | null
  channelCode?: string | null
  carrierName: string | null
  /** Explicit FOP selection for Shopify; never chosen from raw candidate numbers by this app. */
  shopifyTracking?: LogisticsTrackingNumber | null
  /** Dispatch full/last-mile facts. Other queues must not infer Shopify selection from this array. */
  trackingNumbers?: LogisticsTrackingNumber[]
}

export interface AllocationDocumentReference { id: string; number: string; rawBillStatus?: 'A' | 'B' | 'C' | 'D' | null; rawAllocationStatus?: 'pending' | 'available' | 'completed' | 'error' | 'voided' | null; association?: { state: string } }

export interface FopOrder {
  /** Native fulfillment bill type; used only for the sample-order label. */
  orderTypeCode?: string | null
  orderTypeName?: string | null
  /** 履约订单 hzkj_note，由本地采集库提供。 */
  orderRemark?: string | null
  orderRemarkProvided?: boolean
  /** Display-only manual label; never written back as an upstream order number. */
  documentKind?: 'stock_order'
  sourceDocumentId?: string
  sourceOrderNumberIsManual?: boolean
  nativeFactsCaptured?: boolean
  procurementQueueFlags?: {pending:boolean;shipping:boolean;completed:boolean}
  nativeProcurementCaptured?: boolean
  /** Supplier shipment across both direct purchases and stock orders, independent of pending purchase work. */
  nativeSupplierShipment?: FulfillmentProgress['supplierShipment']
  nativeShippingReady?: boolean
  procurementStage?: string

  dataQuality?: { mode: 'collected'; readOnly: true; missingFields: string[]; reasons: string[] }
  /** 服务端按未完成期望包裹聚合，避免缺包裹被已有发运单掩盖。 */
  dispatchTaskStatus?: 'dispatch_pending' | 'dispatch_tracking' | 'dispatch_updating' | 'dispatch_cancelled' | 'dispatch_missing' | 'dispatch_draft' | 'dispatch_submitted' | 'dispatch_approved' | 'dispatch_synced' | 'unknown'
  shipmentInterceptStatus?: 'intercepted' | 'released' | null
  /** Unique effective FOP allocation for this order; null/omitted = unavailable or not yet created. */
  allocationDocuments?: AllocationDocumentReference[]
  allocationDocument?: AllocationDocumentReference | null
  /** Shopify-selected tracking grouped by shipment/carrier; raw legacy fields do not prove selection. */
  logisticsInfo?: LogisticsInfo[] | null
  /** FOP-maintained English custom channel name, independent of UI language; never actual channels or carriers. */
  customLogisticsChannelName?: string | null
  /** Actual fulfillment channels, never carrier categories or customer-facing custom channels. */
  logisticsChannels?: LogisticsChannel[] | null
  /** Actual phase completion timestamps supplied by the trusted gateway; no fallbacks. */
  shopifySyncedAt?: string | null
  /** 当前有效发运单的最大审核时间，用于阶段时间展示及手动排序。 */
  dispatchApprovedAt?: string | null
  procurementCompletedAt?: string | null
  allocationApprovedAt?: string | null
  outboundCompletedAt?: string | null
  reviewedAt?: string | null
  /** 旧接口兼容别名，等同 paidAt（FOP 收款日期）；不得作为 C 端付款时间使用。 */
  consumerPaidAt?: string | null
  /** C端客户付款时间：履约订单源单付款时间 hzkj_datetimefield；与收款日期独立。 */
  sourceOrderPaidAt?: string | null
  /** FOP源单付款状态hzkj_sourcepayststus，与本公司收款状态独立。 */
  sourcePaymentStatus?: string | null
  /** Earliest actual payment among effective paid purchase obligations still awaiting supplier shipment. */
  procurementPaidAt?: string | null
  /** Current existing allocation completion time; cleared when allocation becomes incomplete. */
  allocationReadyAt?: string | null
  /** Successful delivery-notice push to WMS; distinct from order creation. Missing = null. */
  wmsCreatedAt?: string | null
  shippingRecipient?: ShippingRecipient | null
  /** Order delivery destination ISO alpha2, not customer profile country; null/omitted when unavailable. */
  shippingCountryCode?: string | null
  /** null/omitted = unavailable; [] = confirmed no effective dispatch document. */
  dispatchDocuments?: DispatchDocument[] | null
  /** Optional for rolling upgrades; missing facts display as unknown. */
  procurementProgress?: ProcurementProgress
  fulfillmentProgress: FulfillmentProgress
  departmentPathIds?: string[]
  salesDepartmentCode?: 'sales1' | 'sales2' | 'sales3' | 'sales4'
  organization?: { id: string; name: string }
  department?: { id: string; name: string }
  owner?: { id: string; name: string }
  id: string
  orderNumber: string
  shopifyOrderNumber: string
  customerId?: string
  customerCode?: string
  warehouseCode?: string
  carrierCode?: string
  customerName: string
  storeName: string
  items: FopOrderItem[]
  amount: number | null
  /** Stored FOP amounts in the order currency; absent details are unknown, never derived. */
  amountBreakdown?: FopOrderAmountBreakdown | null
  currency: string | null
  paymentStatus: 'paid' | 'unpaid' | 'refunded' | 'unknown'
  rawBillStatus?: string | null
  reviewStatus: 'pending' | 'approved' | 'unknown'
  /** FOP fulfillment header hzkj_purchase_status / hzkj_delivery_status; null means unknown. */
  businessStatus?: { version: number; order: string; purchase: string; outbound: string; sourceShipment: string; missingFields: string[] }
  sourcePurchaseStatusName?: string | null
  sourcePurchaseStatus?: '0' | '1' | '2' | '3' | '4' | null
  sourceOutboundStatus?: '0' | '1' | '2' | null
  procurementStatus: 'pending' | 'purchased' | 'not_required' | 'unknown'
  allocationStatus: 'pending' | 'allocated' | 'not_ready' | 'unknown'
  dispatchStatus: 'pending' | 'dispatched' | 'not_ready' | 'unknown'
  shippingStatus: 'pending' | 'shipped' | 'not_ready' | 'unknown'
  warehouse: string
  carrier: string | null
  trackingNumber: string | null
  salesperson: string
  createdAt: string | null
  paidAt: string | null
  cancelled: boolean | null
  exception: { type: FopExceptionType | null; reason: string | null; hours: number | null } | null
}
export const warehouseStages = ['all', 'pending_review', 'pending_outbound'] as const
export type WarehouseStage = typeof warehouseStages[number]
export function isWarehouseStage(value: unknown): value is WarehouseStage {
  return typeof value === 'string' && (warehouseStages as readonly string[]).includes(value)
}
export const fopOrderSortFields = ['completedAt', 'paidAt', 'reviewedAt', 'consumerPaidAt', 'dispatchDocumentStatus', 'allocationDocumentStatus', 'stockReadiness', 'allocationReviewStatus', 'outboundStatus'] as const
export type FopOrderSortBy = typeof fopOrderSortFields[number]
export function isFopOrderSortBy(value: unknown): value is FopOrderSortBy {
  return typeof value === 'string' && (fopOrderSortFields as readonly string[]).includes(value)
}
export function canSortFopQueue(queue: FopOrderQueue, field: FopOrderSortBy): boolean {
  const queues: Record<Exclude<FopOrderSortBy, 'paidAt'>, readonly FopOrderQueue[]> = {
    completedAt: ['review', 'dispatch', 'procurement', 'allocation_review', 'shipping'],
    reviewedAt: ['procurement'],
    consumerPaidAt: ['unpaid', 'review', 'exceptions', 'dispatch', 'procurement', 'procurement_shipping', 'allocation', 'allocation_review', 'shipping'],
    dispatchDocumentStatus: ['dispatch', 'allocation', 'allocation_review'],
    allocationDocumentStatus: ['allocation', 'allocation_review', 'shipping'],
    stockReadiness: ['allocation', 'allocation_review'],
    allocationReviewStatus: ['allocation', 'allocation_review'],
    outboundStatus: ['shipping'],
  }
  return field === 'paidAt' || !!queues[field]?.includes(queue)
}
export interface FopOrderQuery {
  refresh?: boolean
  projection?: 'count'
  completed?: boolean
  /** Customer completed payment time; completed lists default to the last week. */
  fulfillmentStage?: string
  billStatus?: 'A' | 'B'
  skuAssociation?: 'linked' | 'unlinked'
  timeRange?: 'all' | '1w' | '1m' | '3m'
  shippingCountryCode?: string
  warehouseCode?: 'HZ' | 'SZ'
  taskStatus?: TaskStatus
  procurementStage?: ProcurementStage
  procurementSource?: ProcurementSourceFilter
  sortBy?: FopOrderSortBy
  sortOrder?: 'asc' | 'desc'
  warehouseStage?: WarehouseStage
  queue: FopOrderQueue
  search?: string
  orderNumber?: string
  departmentId?: string
  ownerId?: string
  paidAtOrder?: 'asc' | 'desc'
  page: number
  pageSize: number
}
/** Full authorized filter scope, independent of the requested page. */
export interface FopOrderTotals {
  orderCount: number
  itemQuantity: number | null
  complete?: boolean
  amountsByCurrency: { currency: string; amount: number }[]
}
export interface FopOrderPage {
  dataAvailability?: WorkbenchDataAvailability
  replica?: WorkbenchReplicaSnapshot

  source: 'mock' | 'fop'
  items: FopOrder[]
  total: number
  totals: FopOrderTotals
  page: number
  pageSize: number
}

export interface FopQueuePage extends FopOrderPage {
  /** Authorized review destinations after other filters, before country selection and pagination. */
  shippingCountries?: string[]
  /** BFF query completion time, not an upstream FOP synchronization watermark. */
  refreshedAt: string
  /** Departments from permitted orders, independent of queue/search/page filters. */
  departments: { id: string; name: string }[]
  /** Authorized order owners in the selected department, independent of queue/search/page. */
  salespeople?: { id: string; name: string }[]
}

/** Partial rows are accepted only in an explicitly labelled, immutable collection. */
export function isFopOrderPageDataValid(page: { items: unknown[]; replica?: WorkbenchReplicaSnapshot; dataAvailability?: WorkbenchDataAvailability }): boolean {
  const collected = page.replica?.dataMode === 'collected' && page.replica.readMode === 'local'
    && page.replica.complete === false && page.dataAvailability?.mode === 'collected' && page.dataAvailability.complete === false
  return page.items.every(value => {
    if (!value || typeof value !== 'object') return false
    const row = value as FopOrder
    const partial = collected && row.dataQuality?.mode === 'collected' && row.dataQuality.readOnly === true
      && Array.isArray(row.dataQuality.missingFields) && Array.isArray(row.dataQuality.reasons)
    if (row.dataQuality && !partial) return false
    const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v) || partial && v == null
    return number(row.amount) && (typeof row.currency === 'string' && !!row.currency || partial && row.currency == null)
      && Array.isArray(row.items) && row.items.every(item => number(item.quantity))
      && (row.paymentStatus !== 'unknown' && row.reviewStatus !== 'unknown' || partial)
  })
}

/** One unknown line makes the quantity total unknown. */
export function orderItemQuantity(items: readonly Pick<FopOrderItem, 'quantity'>[]): number | null {
  if (!items.length || items.some(item => typeof item.quantity !== 'number' || !Number.isFinite(item.quantity))) return null
  return items.reduce((sum, item) => sum + item.quantity!, 0)
}

export function isFopOrderQueue(value: unknown): value is FopOrderQueue {
  return typeof value === 'string' && (fopOrderQueues as readonly string[]).includes(value)
}

function validateQuery(query: FopOrderQuery) {
  if (query.completed && (!['review', 'dispatch', 'procurement', 'allocation_review', 'shipping'].includes(query.queue) || query.timeRange === 'all' || query.taskStatus || query.procurementStage || query.warehouseStage)) throw new Error('Invalid completed list filters')
  if (query.sortBy === 'completedAt' && !query.completed) throw new Error('Completion sorting requires a completed list')
  if (query.timeRange !== undefined && (!query.completed && query.queue !== 'unpaid' || !['all', '1w', '1m', '3m'].includes(query.timeRange))) throw new Error('Invalid payment time range')
  if (query.shippingCountryCode !== undefined && (query.queue !== 'review' || !/^[A-Z]{2}$/.test(query.shippingCountryCode))) throw new Error('Invalid destination country')
  if (query.fulfillmentStage && (!(query.queue === 'review' || query.queue === 'dispatch' && ['unshipped','shipped'].includes(query.fulfillmentStage)) || !query.completed || !['unfulfilled','fulfilled','unpurchased','purchased','unallocated','allocated','unshipped','shipped'].includes(query.fulfillmentStage))) throw new Error('Invalid fulfillment progress filter')
  if (query.taskStatus !== undefined && !canFilterTaskStatus(query.queue, query.taskStatus)) throw new Error('Invalid task status')
  if (query.procurementStage !== undefined && !canFilterProcurementStage(query.queue, query.procurementStage)) throw new Error('Invalid procurement stage')
  if (query.procurementSource !== undefined && (!['procurement', 'procurement_shipping'].includes(query.queue) || !['full_payment', 'deposit', 'direct'].includes(query.procurementSource))) throw new Error('Invalid procurement source')
  if (query.sortBy !== undefined && (!isFopOrderSortBy(query.sortBy) || !canSortFopQueue(query.queue, query.sortBy))) throw new Error('Invalid sort field')
  if (query.sortOrder !== undefined && !['asc', 'desc'].includes(query.sortOrder)) throw new Error('Invalid sort direction')
  if (query.warehouseStage !== undefined && (query.queue !== 'shipping' || !isWarehouseStage(query.warehouseStage))) throw new Error('Invalid warehouse stage')
  if (!isFopOrderQueue(query.queue)) throw new Error('Invalid fulfillment queue')
  if (query.paidAtOrder !== undefined && !['asc', 'desc'].includes(query.paidAtOrder)) throw new Error('Invalid payment sort order')
  if (query.departmentId !== undefined && (typeof query.departmentId !== 'string' || query.departmentId.length > 128)) throw new Error('Invalid department')
  if (query.ownerId !== undefined && (typeof query.ownerId !== 'string' || query.ownerId.length > 128)) throw new Error('Invalid salesperson')
  if (!Number.isInteger(query.page) || query.page < 1 || !Number.isInteger(query.pageSize) || query.pageSize < 1 || query.pageSize > 2000) {
    throw new Error('Invalid pagination')
  }
}

export function matchesFopQueue(order: FopOrder, queue: FopOrderQueue, warehouseStage?: WarehouseStage, completed = false): boolean {
  if (queue === 'exceptions' && order.businessStatus?.order === 'fulfillment_cancelled') return true
  if (queue === 'exceptions' && hasDispatchException(order)) return true
  if (queue === 'dispatch' && order.businessStatus) return order.reviewStatus === 'approved' && (completed ? order.businessStatus.order === 'fulfilled' : !order.cancelled && ['paid','processing','partial_fulfilled'].includes(order.businessStatus.order))
  if (completed) return matchesCompletedQueue(order, queue)
  if (queue === 'exceptions' && order.dataQuality?.mode === 'collected' && order.dataQuality.readOnly === true && order.dataQuality.reasons.length > 0) return true
  if (['allocation','allocation_review'].includes(queue) && order.dataQuality?.mode === 'collected' && order.dataQuality.readOnly) return matchesCollectedAllocation(order, queue)
  if (queue === 'unpaid' && order.businessStatus) return ['sku_unlinked','unpaid'].includes(order.businessStatus.order)
  if (order.cancelled) return false
  if (queue === 'exceptions') return order.exception != null
  if (queue === 'unpaid') return order.paymentStatus === 'unpaid'
  if (order.paymentStatus !== 'paid') return false
  // Receipt state alone cannot move a pre-payment order into procurement.
  if (queue === 'procurement' && order.businessStatus && !['paid','processing','fulfilled','partial_fulfilled'].includes(order.businessStatus.order)) return false
  if (queue === 'review') return order.reviewStatus === 'pending'
  if (order.dataQuality?.mode === 'collected' && order.dataQuality.readOnly) {
    if (queue === 'dispatch' && order.nativeFactsCaptured) return ['dispatch_missing','dispatch_pending','dispatch_tracking','dispatch_updating','dispatch_cancelled'].includes(order.dispatchTaskStatus ?? '')
    if (queue === 'shipping' && order.nativeFactsCaptured) return warehouseStage !== 'pending_review' && order.nativeShippingReady === true && (order.businessStatus && order.businessStatus.outbound !== 'unknown' ? ['pending','partial'].includes(order.businessStatus.outbound) : ['0','1'].includes(order.sourceOutboundStatus ?? ''))
    if (order.procurementQueueFlags && queue === 'procurement') return order.procurementQueueFlags.pending
    if (order.procurementQueueFlags && queue === 'procurement_shipping') return order.procurementQueueFlags.shipping
    if (order.nativeProcurementCaptured && queue === 'procurement') return ['purchase_order_pending','dispatch_preparation','payment_pending'].includes(order.procurementStage ?? '')
    if (order.nativeProcurementCaptured && queue === 'procurement_shipping') return ['supplier_pending','supplier_partial'].includes(order.procurementStage ?? '')
  }
  const progress = order.fulfillmentProgress
  if (!progress) return false
  // Customer payment and the actual Shopify sync result determine pending fulfillment.
  if (queue === 'dispatch') return order.reviewStatus === 'approved' && progress.shopifySync === 'pending'
  if (queue === 'procurement' || queue === 'procurement_shipping') {
    if (order.sourcePurchaseStatus !== undefined && !['0','1','2'].includes(order.sourcePurchaseStatus ?? '')) return false
    const purchase = order.procurementProgress
    if (!purchase || purchase.purchaseOrder === 'not_required' || (order.sourcePurchaseStatus === undefined && progress.supplierShipment === 'shipped')) return false
    const pendingPush = purchase.alibabaOrder === 'not_pushed' || purchase.alibabaOrder === 'partial'
    if (queue === 'procurement_shipping') return isProcurementReady(purchase)
      && (progress.supplierShipment === 'pending' || progress.supplierShipment === 'partial')
    // Remaining unplaced demand is not fully paid; unknown facts are not unpaid facts.
    return purchase.purchaseOrder === 'not_ordered' || purchase.purchaseOrder === 'partial'
      || purchase.purchaseOrder === 'ordered' && (pendingPush || ['unpaid', 'partial', 'refunded'].includes(purchase.supplierPayment))
  }
  if (order.reviewStatus !== 'approved' || progress.allocationCreated !== true) return false
  switch (queue) {
    case 'allocation': return progress.stockReadiness === 'incomplete' && progress.allocationReview === 'pending'
    case 'allocation_review': return progress.stockReadiness === 'ready' && progress.allocationReview === 'pending'
    // Pending allocation approval belongs only to allocation; legacy pending_review queries stay empty.
    case 'shipping': return warehouseStage !== 'pending_review' && progress.stockReadiness === 'ready'
      && progress.allocationReview === 'approved' && (progress.outbound === 'pending' || progress.outbound === 'partial')
  }
}

/** User identity and data scope are derived exclusively by the authenticated backend. */
export async function getFopOrders(query: FopOrderQuery, signal?: AbortSignal): Promise<FopQueuePage> {
  validateQuery(query)
  const { default: api } = await import('./index')
  const { queue, projection, completed, refresh, billStatus, skuAssociation, timeRange, shippingCountryCode, search, orderNumber, departmentId, ownerId, warehouseCode, paidAtOrder, sortBy, sortOrder, warehouseStage, procurementStage, procurementSource, fulfillmentStage, taskStatus, page, pageSize } = query
  const remember = beginWorkbenchCount(query)
  const result: FopQueuePage = await workbenchListQuery('/autoflow/integrations/fop/fulfillment-orders', query, async (signal, headers) => {
    const responsePage: FopQueuePage = await api.get('/autoflow/integrations/fop/fulfillment-orders', { headers, params: { queue, projection, ...(refresh ? { refresh } : {}), ...(completed ? { completed } : {}), billStatus, skuAssociation, timeRange, shippingCountryCode, search, orderNumber, departmentId, ownerId, warehouseCode, paidAtOrder, sortBy, sortOrder, warehouseStage, procurementStage, procurementSource, fulfillmentStage, taskStatus, page, pageSize }, ...(signal ? { signal } : {}) })
    return responsePage
  }, signal, page => { if (!isFopOrderPageDataValid(page)) throw new Error('Unexpected partial data') })
  if (!isFopOrderPageDataValid(result)) throw new Error('Unexpected partial data')
  if (!result.dataAvailability?.missingDatasets?.length) remember?.(result.total)
  return result
}

export interface FopOrderAmountBreakdown {
  productAmount: number | null
  shippingFee: number | null
  /** FOP hzkj_fixed_tax_fee; optional for older gateways. */
  taxAmount?: number | null
  discountAmount: number | null
}
