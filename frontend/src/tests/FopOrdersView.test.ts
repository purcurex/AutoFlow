import StockInventoryDialog from '@/components/autoflow/StockInventoryDialog.vue'
vi.mock('@/api/workbench-replica', () => ({ getWorkbenchQueryVersion: vi.fn().mockResolvedValue({available:false,pollAfterMs:5000}), getWorkbenchReplicaStatus: vi.fn().mockResolvedValue({ readMode: 'live' }), requestWorkbenchReplicaSync: vi.fn(), getWorkbenchReplicaJob: vi.fn() }))
import { useWorkbenchAccess, clearWorkbenchAccess } from '@/composables/useWorkbenchAccess'
import { matchesTaskStatus } from '@/utils/workbench-status'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import FopOrdersView from '@/views/autoflow/FopOrdersView.vue'
import * as orders from '@/api/fop-orders'
import api from '@/api'
import { mockFopOrders } from '@/api/fop-order-fixtures'
import * as exporter from '@/api/fop-order-export'
import * as downloads from '@/utils/export'
import { invalidateSession } from '@/utils/session'
import OrderApprovalDialog from '@/components/autoflow/OrderApprovalDialog.vue'
import WorkbenchTaskHeading from '@/components/autoflow/WorkbenchTaskHeading.vue'
import { previewOrderApproval, submitOrderApproval } from '@/api/fop-approvals'
vi.mock('@/api/allocation-inventory', () => ({ getAllocationInventory: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 50, asOf: '2026-10-28T01:00:00Z', source: 'mock' })) }))
vi.mock('@/api/fop-stock', () => ({ getStockInventory: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 50, refreshedAt: '2026-12-06T00:00:00Z', source: 'fop' })) }))
vi.mock('@/api/fop-approvals', () => ({ previewOrderApproval: vi.fn(), submitOrderApproval: vi.fn() }))

vi.mock('@/components/layout', () => ({ AppLayout: { template: '<div><slot /></div>' } }))
async function exportNow(wrapper: Pick<VueWrapper, 'get'>) {
  await wrapper.get('[data-testid="export-orders"]').trigger('click'); await flushPromises()
}
const mounted: VueWrapper[] = []

async function setup(query = '?queue=allocation', role = 'allocation') {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/workbench/:role', name: 'RoleWorkbench', component: FopOrdersView },
    { path: '/dashboard', name: 'FopDashboard', component: { template: '<div />' } },
  ] })
  await router.push(`/workbench/${role}${query}`)
  await router.isReady()
  const wrapper = mount(FopOrdersView, { global: { plugins: [router, createI18n({ legacy: false, locale: 'zh-CN', messages: {} })] } })
  mounted.push(wrapper)
  await vi.dynamicImportSettled()
  await flushPromises()
  return { wrapper, router }
}

vi.mock('@/api/index', () => ({ default: { get: vi.fn(async (_path, { params: query }) => {
  const search = query.search?.toLowerCase() || ''
  const filtered = mockFopOrders.filter(order => orders.matchesFopQueue(order, query.queue, query.warehouseStage) && (!query.taskStatus || matchesTaskStatus(order, query.queue, query.taskStatus)) && (!search || order.orderNumber.toLowerCase().includes(search)))
  return { source: 'fop', departments: [{ id: 'd1', name: '业务一部' }, { id: 'd2', name: '业务二部' }], items: filtered.slice((query.page - 1) * query.pageSize, query.page * query.pageSize), total: filtered.length, page: query.page, pageSize: query.pageSize }
}) } }))

describe('fulfillment order list', () => {
  it('places outbound status beneath the order number and removes only the customer name column in pending outbound',async()=>{
    const {wrapper}=await setup('?queue=shipping','warehouse')
    expect(wrapper.find('th').exists()).toBe(true)
    expect(wrapper.findAll('thead th').map(th=>th.text())).not.toContain('客户名称')
    expect(wrapper.findAll('thead th').map(th=>th.text())).not.toContain('出库进度')
    expect(wrapper.findAll('thead th').map(th=>th.text())).toContain('店铺')
    expect(wrapper.find('.order-identity .identity-outbound-status').exists()).toBe(true)
    const count=wrapper.findAll('thead th').length
    expect(wrapper.get('tbody tr.order-record').findAll('td')).toHaveLength(count)
  })

  it('shows the locally supplied order remark in pending sales review', async () => {
    const order = { ...mockFopOrders.find(o => orders.matchesFopQueue(o, 'review'))!, orderRemark: '请合并包装，注意防潮' }
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'fop', items: [order], total: 1, page: 1, pageSize: 100, totals: { orderCount: 1, itemQuantity: null, amountsByCurrency: [] }, departments: [], refreshedAt: new Date().toISOString() } as orders.FopQueuePage)
    const { wrapper } = await setup('?queue=review', 'sales')
    expect(wrapper.findAll('th').some(th => th.text() === '订单备注')).toBe(true)
    expect(wrapper.get('[data-label="订单备注"]').text()).toBe('请合并包装，注意防潮')
  })

  it.each([
    ['sales','unpaid'], ['sales','review'], ['sales','completed'], ['sales','exceptions'],
    ['dispatch','dispatch'], ['dispatch','completed'], ['procurement','procurement'],
    ['procurement','procurement_shipping'], ['procurement','completed'],
    ['allocation','allocation'], ['allocation','allocation_review'], ['allocation','completed'],
    ['warehouse','shipping'], ['warehouse','completed'],
  ])('preserves %s/%s headers and controls from initial loading to empty response', async (role, queue) => {
    let resolve!: (page: orders.FopQueuePage) => void
    vi.spyOn(orders, 'getFopOrders').mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const { wrapper } = await setup(`?queue=${queue}`, role)
    const header = wrapper.get('thead').element
    const refresh = wrapper.get('.workbench-refresh').element
    const controls = wrapper.get('.workbench-list-actions').element
    expect(wrapper.get('.workbench-table-state').text()).toContain('正在查询')
    resolve({ source:'fop', items:[], total:0, totals:{orderCount:0,itemQuantity:0,amountsByCurrency:[]}, page:1, pageSize:100, departments:[], refreshedAt:'2026-11-18T08:00:00Z' })
    await flushPromises()
    expect(wrapper.get('thead').element).toBe(header)
    expect(wrapper.get('.workbench-refresh').element).toBe(refresh)
    expect(wrapper.get('.workbench-list-actions').element).toBe(controls)
    expect(wrapper.get('.workbench-table-state').text()).toContain('暂无符合条件')
  })
  it('defaults SKU association to linked and switches to unlinked before payment time', async () => {
    const { wrapper } = await setup('?queue=unpaid', 'sales')
    const select = wrapper.get('select[aria-label="关联SKU"]')
    expect((select.element as HTMLSelectElement).value).toBe('linked')
    expect(select.element.compareDocumentPosition(wrapper.get('select[aria-label="C端付款时间范围"]').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(api.get).toHaveBeenLastCalledWith('/autoflow/integrations/fop/fulfillment-orders', expect.objectContaining({params:expect.objectContaining({skuAssociation:'linked'})}))
    await select.setValue('unlinked'); await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith('/autoflow/integrations/fop/fulfillment-orders', expect.objectContaining({params:expect.objectContaining({skuAssociation:'unlinked',page:1})}))
  })
  it('keeps collected fields read-only while allowing a separate realtime audit precheck', async () => {
    const row = { ...mockFopOrders[0]!, id: 'collected', rawBillStatus: 'B', paymentStatus: 'paid', reviewStatus: 'pending', cancelled: false, amount: null, currency: null,
      items: [{ ...mockFopOrders[0]!.items[0]!, quantity: null }], dataQuality: { mode: 'collected', readOnly: true, missingFields: ['amount','currency','quantity'], reasons: ['关联配货单未采集'] } } as orders.FopOrder
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'fop', items: [row], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '',
      totals: { orderCount: 1, itemQuantity: null, amountsByCurrency: [], complete: false }, dataAvailability: { mode: 'collected', complete: false },
      replica: { readMode: 'local', datasetId: 'real-batch', revision: '1', sourceSyncedAt: '2026-11-12T01:00:00Z', dataMode: 'collected', complete: false } })
    const { wrapper } = await setup('?queue=review', 'sales')
    expect(wrapper.get('td[data-label="订单金额"]').text()).toBe('—')
    expect(wrapper.get('.product-quantity').text()).toBe('× —')
    expect(wrapper.get('.quantity-total').text()).toBe('— 件')
    await wrapper.get('tbody input[type="checkbox"]').setValue(true)
    expect(wrapper.get('[data-testid="open-approval"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).not.toContain('只读')
  })
  it('makes known product amount inspectable on collected exception rows without inventing a total', async () => {
    const row = { ...mockFopOrders[0]!, cancelled: true, amount: null, currency: null,
      amountBreakdown: { productAmount: 32.5, shippingFee: null, taxAmount: null, discountAmount: null },
      dataQuality: { mode: 'collected', readOnly: true, missingFields: ['amount', 'currency'], reasons: ['linked_workbench_facts_not_provided'] } } as orders.FopOrder
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'fop', items: [row], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '',
      totals: { orderCount: 1, itemQuantity: null, amountsByCurrency: [], complete: false }, dataAvailability: { mode: 'collected', complete: false },
      replica: { readMode: 'local', datasetId: 'real-batch', revision: '1', sourceSyncedAt: null, dataMode: 'collected', complete: false } })
    const { wrapper } = await setup('?queue=exceptions', 'sales')
    const cell = wrapper.get('td[data-label="订单金额"]')
    expect(cell.text()).toBe('—')
    await cell.get('button').trigger('focus'); await flushPromises()
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('产品32.50')
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('总金额—')
    expect(document.querySelector('[role="tooltip"]')?.textContent).not.toContain('$')
  })
  it('distinguishes uncollected fulfillment queues from confirmed empty results', async () => {
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'fop', items: [], total: 0, page: 1, pageSize: 50, departments: [], refreshedAt: '',
      totals: { orderCount: 0, itemQuantity: null, amountsByCurrency: [], complete: false }, dataAvailability: { mode: 'collected', complete: false, missingDatasets: ['allocation'] },
      replica: { readMode: 'local', datasetId: 'real-batch', revision: '1', sourceSyncedAt: null, dataMode: 'collected', complete: false } })
    const { wrapper } = await setup()
    expect(wrapper.get('.result-count').text()).toBe('—')
    expect(wrapper.text()).not.toContain('本清单业务数据尚未接入')
    expect(wrapper.get('tbody [role="status"]').text()).toContain('清单所需的单据数据尚未齐全')
    expect(wrapper.get('tbody [role="status"]').text()).toContain('暂时无法查询')
    expect(wrapper.text()).not.toContain('暂无符合条件')
    expect(wrapper.get('tfoot').text()).not.toContain('0 笔订单')
  })
  it('keeps uncollected tracking unknown on approved sales rows', async () => {
    const row = { ...mockFopOrders[0]!, reviewStatus: 'approved', logisticsInfo: null, logisticsChannels: null,
      dataQuality: { mode: 'collected', readOnly: true, missingFields: ['dispatchDocuments'], reasons: ['发运单未采集'] } } as orders.FopOrder
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'fop', items: [row], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '',
      totals: { orderCount: 1, itemQuantity: null, amountsByCurrency: [], complete: false }, dataAvailability: { mode: 'collected', complete: false },
      replica: { readMode: 'local', datasetId: 'real-batch', revision: '1', sourceSyncedAt: null, dataMode: 'collected', complete: false } })
    const { wrapper } = await setup('?queue=completed', 'sales')
    expect(wrapper.get('td[data-label="物流信息"]').text()).not.toContain('尚未获取')
    expect(wrapper.get('td[data-label="物流信息"]').text()).toContain('—')
  })
  it('shows collected coverage reasons as checks without inventing exception duration', async () => {
    const row = { ...mockFopOrders[0]!, id: 'collected-exception', cancelled: true, exception: null,
      dataQuality: { mode: 'collected', readOnly: true, missingFields: ['allocationDocuments'], reasons: ['legacy_capture_not_consistent_snapshot', 'linked_workbench_facts_not_provided'] } } as orders.FopOrder
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'fop', items: [row], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '',
      totals: { orderCount: 1, itemQuantity: null, amountsByCurrency: [], complete: false }, dataAvailability: { mode: 'collected', complete: false },
      replica: { readMode: 'local', datasetId: 'real-batch', revision: '1', sourceSyncedAt: null, dataMode: 'collected', complete: false } })
    const { wrapper } = await setup('?queue=exceptions', 'sales')
    expect(wrapper.get('td[data-label="异常原因"]').text()).not.toContain('关联业务单据尚未采集')
    expect(wrapper.get('td[data-label="异常类型"]').text()).toBe('待核查')
    expect(wrapper.get('td[data-label="异常时长"]').text()).toBe('—')
  })

  it('closes a stale approval preview and reloads when source sync completes during review', async () => {
    vi.mocked(previewOrderApproval).mockResolvedValue({ source: 'mock', queue: 'review', items: [] })
    vi.mocked(api.get).mockResolvedValueOnce({ source: 'fop', items: [{ ...mockFopOrders[0]!, rawBillStatus: 'B' }], total: 1, page: 1, pageSize: 100, departments: [] })
    const { wrapper } = await setup('?queue=review', 'sales')
    await wrapper.get('tbody input[type="checkbox"]').setValue(true)
    await wrapper.get('[data-testid="open-approval"]').trigger('click'); await flushPromises()
    expect(wrapper.findComponent(OrderApprovalDialog).exists()).toBe(true)
    const reads = vi.mocked(api.get).mock.calls.length
    wrapper.getComponent(WorkbenchTaskHeading).vm.$emit('replica-synced'); await flushPromises()
    expect(wrapper.findComponent(OrderApprovalDialog).exists()).toBe(false)
    expect(api.get).toHaveBeenCalledTimes(reads + 1)
  })
  it('offers interception filters, accepts matching server rows and migrates retired partial-outbound links', async () => {
    const row = { ...mockFopOrders[0]!, id: 'intercepted', orderNumber: 'OUT-TEST', shipmentInterceptStatus: 'intercepted', paymentStatus: 'paid', reviewStatus: 'approved', cancelled: false, fulfillmentProgress: { allocationCreated: true, shopifySync: 'pending', supplierShipment: 'shipped', stockReadiness: 'ready', allocationReview: 'approved', outbound: 'pending' } } as orders.FopOrder
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items: [row], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '', totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] } })
    const { wrapper, router } = await setup('?queue=shipping&taskStatus=shipment_intercepted', 'warehouse')
    expect(wrapper.get('select[aria-label="出库进度筛选"]').findAll('option').map(option => option.text())).toEqual(['全部状态', '待出库', '拦截发货', '取消拦截'])
    expect(wrapper.get('tbody .order-cell').text()).toContain('OUT-TEST')
    await router.replace('/workbench/warehouse?queue=shipping&taskStatus=outbound_partial'); await flushPromises()
    expect(router.currentRoute.value.query.taskStatus).toBe('outbound_pending')
    expect(wrapper.text()).not.toContain('部分出库')
  })

  it('shows explicit interception facts below outbound order numbers without treating missing facts as released', async () => {
    const items = ['intercepted', 'released', null].map((shipmentInterceptStatus, index) => ({ ...mockFopOrders[0]!, id: `intercept-${index}`, orderNumber: `OUT-${index}`, shipmentInterceptStatus, paymentStatus: 'paid', reviewStatus: 'approved', cancelled: false, fulfillmentProgress: { allocationCreated: true, shopifySync: 'pending', supplierShipment: 'shipped', stockReadiness: 'ready', allocationReview: 'approved', outbound: 'pending' } })) as orders.FopOrder[]
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items, total: 3, page: 1, pageSize: 50, departments: [], refreshedAt: '', totals: { orderCount: 3, itemQuantity: 3, amountsByCurrency: [] } })
    const { wrapper, router } = await setup('?queue=shipping', 'warehouse')
    const cells = wrapper.findAll('tbody .order-cell')
    expect(cells[0]!.get('.shipment-intercept-status').text()).toBe('拦截发货')
    expect(cells[0]!.get('.shipment-intercept-status .workbench-status-badge').attributes('data-tone')).toBe('danger')
    expect(cells[1]!.get('.shipment-intercept-status').text()).toBe('取消拦截')
    expect(cells[1]!.get('.shipment-intercept-status .workbench-status-badge').attributes('data-tone')).toBe('success')
    expect(cells[2]!.find('.shipment-intercept-status').exists()).toBe(false)
    await router.push('/workbench/sales?queue=review'); await flushPromises()
    expect(wrapper.find('.shipment-intercept-status').exists()).toBe(false)
  })
  it('filters exceptions by business type and renders the independent reason as plain text', async () => {
    const source = { ...mockFopOrders[0]!, exception: { type: 'logistics_exception', reason: '<img src=x onerror=alert(1)> 轨迹连续三日未更新', hours: 28 } } as unknown as orders.FopOrder
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items: [source], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '', totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] } })
    const { wrapper, router } = await setup('?queue=exceptions', 'sales')
    const select = wrapper.get('select[aria-label="异常类型筛选"]')
    expect(select.findAll('option').map(option => option.text())).toEqual(['全部状态', '订单异常', '履约异常', '配货异常', '采购异常', '出库异常', '妥投异常'])
    expect(wrapper.get('td[data-label="异常类型"]').text()).toBe('订单异常')
    expect(wrapper.get('td[data-label="异常原因"]').text()).toBe('<img src=x onerror=alert(1)> 轨迹连续三日未更新')
    expect(wrapper.get('td[data-label="异常原因"]').find('img').exists()).toBe(false)
    await select.setValue('logistics_exception'); await flushPromises()
    expect(router.currentRoute.value.query.taskStatus).toBe('logistics_exception')
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ queue: 'exceptions', taskStatus: 'logistics_exception' }), expect.any(AbortSignal))
  })
  it('keeps shipped delivery exceptions in the exception list without changing their main workflow', () => {
    const source = { ...mockFopOrders[0]!, paymentStatus: 'paid', reviewStatus: 'approved', shippingStatus: 'shipped', exception: { type: 'delivery_exception', reason: null, hours: 3 } } as unknown as orders.FopOrder
    expect(orders.matchesFopQueue(source, 'exceptions')).toBe(true)
    const main = { ...source, shippingStatus: 'pending', procurementProgress: { purchaseOrder: 'not_ordered', supplierPayment: 'unpaid', alibabaOrder: 'not_required' }, fulfillmentProgress: { allocationCreated: true, shopifySync: 'pending', supplierShipment: 'pending', stockReadiness: 'incomplete', allocationReview: 'pending', outbound: 'pending' } } as orders.FopOrder
    for (const queue of ['exceptions', 'procurement', 'dispatch', 'allocation'] as const) expect(orders.matchesFopQueue(main, queue)).toBe(true)
  })

  it.each([
    ['sales', '已审核清单', 'review'], ['dispatch', '已履约订单', 'dispatch'], ['procurement', '采购完成清单', 'procurement'],
    ['allocation', '配货完成清单', 'allocation_review'], ['warehouse', '已出库清单', 'shipping'],
  ])('reuses the %s list for completed records with its default time range and no pending actions', async (role, heading, queue) => {
    const item: orders.FopOrder = { ...mockFopOrders[0]!, orderNumber: 'COMPLETED-ORDER', logisticsInfo: [{ carrierName: null, packageTrackingNumber:'TRACK'}], reviewedAt: '2026-10-28T00:00:00Z', dispatchApprovedAt: '2026-10-28T00:00:00Z', shopifySyncedAt: '2026-10-28T00:00:00Z', procurementCompletedAt: '2026-10-28T00:00:00Z', allocationApprovedAt: '2026-10-28T00:00:00Z', outboundCompletedAt: '2026-10-28T00:00:00Z', paymentStatus: 'paid', reviewStatus: role === 'procurement' ? 'pending' : 'approved',
      allocationDocument: role === 'allocation' ? { id: 'completed-allocation', number: 'AO-COMPLETED', rawBillStatus: 'C', rawAllocationStatus: 'completed' } : null,
      procurementProgress: { purchaseOrder: 'ordered', supplierPayment: 'paid', alibabaOrder: 'pushed' },
      fulfillmentProgress: { allocationCreated: true, shopifySync: 'synced', supplierShipment: 'shipped', stockReadiness: 'ready', allocationReview: 'approved', outbound: 'completed' } }
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items: [item], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '', totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] } })
    const { wrapper, router } = await setup('?queue=completed', role)
    expect(wrapper.get('tbody').text()).toContain('COMPLETED-ORDER')
    if (role !== 'dispatch') expect(wrapper.get('tbody').text()).toContain('2026/10/28 08:00')
    expect(wrapper.get('h2').text()).toBe(heading)
    if (role === 'allocation') { expect(wrapper.findAll('thead th').map(th => th.text())).toContain('审核状态'); expect(wrapper.get('td[data-label="审核状态"]').text()).toBe('已审核') }
    expect(wrapper.get('thead button[aria-label^="客户付款时间："]').element.closest('th')?.getAttribute('aria-sort')).toBe('descending')
    const rangeLabel = '客户付款时间范围'
    expect(wrapper.get(`select[aria-label="${rangeLabel}"]`).element).toHaveProperty('value', '3m')
    if (role === 'dispatch') {
      expect(wrapper.get('thead').text()).not.toContain('发运单审核时间')
      expect(wrapper.get('thead').text()).not.toContain('Shopify同步时间')
      expect(wrapper.find('td[data-label="发运单审核时间"]').exists()).toBe(false)
      expect(wrapper.find('.compact-consumer-sort').exists()).toBe(false)
      expect(wrapper.find('col.event-time-column').exists()).toBe(false)
    }
    const columnCount = wrapper.findAll('thead th').length
    expect(wrapper.findAll('colgroup col')).toHaveLength(columnCount)
    expect(wrapper.get('tbody tr').findAll('td')).toHaveLength(columnCount)
    expect(wrapper.findAll('tfoot th,tfoot td').reduce((sum,cell)=>sum+Number(cell.attributes('colspan')||1),0)).toBe(columnCount)
    expect(wrapper.find('[data-testid="open-approval"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="open-reserved-inventory"]').exists()).toBe(true)
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ queue, completed: true, timeRange: '3m', sortBy: 'consumerPaidAt', sortOrder: 'desc' }), expect.any(AbortSignal))
    await wrapper.get(`select[aria-label="${rangeLabel}"]`).setValue('1m'); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ queue: 'completed', timeRange: '1m' })
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ completed: true, timeRange: '1m' }), expect.any(AbortSignal))
    await router.push({ query: { ...router.currentRoute.value.query, page: '99' } }); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ queue: 'completed', timeRange: '1m', page: '1' })
    await wrapper.get('button.sort-payment').trigger('click'); await flushPromises()
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ completed: true, sortBy: 'paidAt', sortOrder: 'asc' }), expect.any(AbortSignal))
    if (role !== 'dispatch') {
      await wrapper.get('button.sort-consumer').trigger('click'); await flushPromises()
      expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ completed: true, sortBy: 'completedAt', sortOrder: 'desc' }), expect.any(AbortSignal))
    }
  })
  it.each(['unpaid', 'review'] as const)('shows only the total until hovering the amount in %s', async queue => {
    const source = mockFopOrders.find(o => orders.matchesFopQueue(o, queue))!
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items: [{ ...source, amount: 109.5, currency: 'USD', amountBreakdown: { productAmount: 100, shippingFee: 12, taxAmount: 2.5, discountAmount: 5 } }], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '', totals: { orderCount: 1, itemQuantity: source.items.reduce((sum, item) => sum + item.quantity!, 0), amountsByCurrency: [{ currency: 'USD', amount: 109.5 }] } })
    const { wrapper } = await setup(`?queue=${queue}`, 'sales')
    const cell = wrapper.get('tbody .amount-cell')
    expect(cell.text()).toBe('$109.50') // Authoritative total can include tax; never reconstruct it.
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
    await cell.get('button').trigger('mouseenter'); await flushPromises()
    const tooltip = document.querySelector('[role="tooltip"]')!
    expect(tooltip.textContent).toContain('产品$100.00')
    expect(tooltip.textContent).toContain('运费$12.00')
    expect(tooltip.textContent).toContain('税费$2.50')
    expect(tooltip.textContent).toContain('优惠−$5.00')
    expect(tooltip.textContent).toContain('总金额$109.50')
    await cell.get('button').trigger('mouseleave')
    await vi.waitFor(() => expect(document.querySelector('[role="tooltip"]')).toBeNull())
  })
  it('distinguishes zero and missing detail amounts without adding the sales detail layout to other queues', async () => {
    const source = mockFopOrders.find(o => orders.matchesFopQueue(o, 'review'))!
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items: [{ ...source, amount: 25, currency: 'EUR', amountBreakdown: { productAmount: null, shippingFee: 0, taxAmount: 0, discountAmount: 0 } }], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '', totals: { orderCount: 1, itemQuantity: source.items.reduce((sum, item) => sum + item.quantity!, 0), amountsByCurrency: [{ currency: 'EUR', amount: 25 }] } })
    const { wrapper, router } = await setup('?queue=review', 'sales')
    expect(wrapper.get('tbody .amount-cell').text()).toBe('€25.00')
    await wrapper.get('tbody .amount-cell button').trigger('focus'); await flushPromises()
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('产品—运费€0.00税费€0.00优惠€0.00')
    await router.push('/workbench/sales?queue=exceptions'); await flushPromises()
    expect(wrapper.get('tbody .amount-cell').text()).toBe('€25.00')
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
  })
  it('leaves unavailable detail amounts empty rather than deriving them from the total', async () => {
    const { wrapper } = await setup('?queue=unpaid', 'sales')
    await wrapper.get('tbody .amount-cell button').trigger('click'); await flushPromises()
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('产品—运费—税费—优惠—')
  })
  it('passes only selected fulfillment orders to reserved inventory', async () => {
    const { wrapper } = await setup('?queue=allocation', 'allocation')
    await wrapper.findAll('tbody input.order-checkbox')[0]!.setValue(true)
    await wrapper.get('[data-testid="open-reserved-inventory"]').trigger('click')
    const dialog = wrapper.findComponent({ name: 'StockInventoryDialog' })
    expect(dialog.props('orderSource')).toBe('fulfillment')
    expect(dialog.props('orderIds')).toEqual([mockFopOrders.find(o => orders.matchesFopQueue(o, 'allocation'))!.id])
  })
  it.each([['allocation', 'allocation'], ['shipping', 'warehouse']] as const)('opens inventory from %s with selected orders and clears it on navigation', async (queue, role) => {
    const { wrapper, router } = await setup(`?queue=${queue}`, role)
    await wrapper.get('[data-testid="open-reserved-inventory"]').trigger('click')
    expect(wrapper.getComponent(StockInventoryDialog).props()).toMatchObject({ orderIds: undefined, orderSource: 'fulfillment' })
    wrapper.getComponent(StockInventoryDialog).vm.$emit('close'); await flushPromises()
    const row = mockFopOrders.find(o => orders.matchesFopQueue(o, queue))!
    await wrapper.findAll('tbody input.order-checkbox')[0]!.setValue(true)
    await wrapper.get('[data-testid="open-reserved-inventory"]').trigger('click')
    expect(wrapper.getComponent(StockInventoryDialog).props()).toMatchObject({ orderIds: [row.id], orderSource: 'fulfillment' })
    await router.push(`/workbench/${role}?queue=${queue}&warehouseCode=SZ`); await flushPromises()
    expect(wrapper.findComponent(StockInventoryDialog).exists()).toBe(false)
  })
  it.each([['unpaid', 'sales'], ['review', 'sales'], ['exceptions', 'sales'], ['dispatch', 'dispatch'], ['procurement', 'procurement'], ['procurement_shipping', 'procurement'], ['allocation', 'allocation'], ['allocation_review', 'allocation'], ['shipping', 'warehouse']] as const)('clears an applied search in %s automatically while retaining other filters', async (queue, role) => {
    const source = mockFopOrders.find(o => orders.matchesFopQueue(o, queue))!
    const get = vi.spyOn(orders, 'getFopOrders').mockImplementation(async query => ({ source: 'mock', items: [source], total: 101, page: query.page!, pageSize: query.pageSize!, departments: [{ id: 'd1', name: '业务一部' }], refreshedAt: '', totals: { orderCount: 101, itemQuantity: 101, amountsByCurrency: [] } }))
    const { wrapper, router } = await setup(`?queue=${queue}&search=applied&page=2&pageSize=100&departmentId=d1&warehouseCode=HZ&paidAtOrder=desc`, role)
    const input = wrapper.get('input[type="search"]')
    const calls = get.mock.calls.length
    await input.setValue('editing'); await flushPromises()
    expect(get.mock.calls.length).toBe(calls)
    await input.setValue('   '); await flushPromises()
    expect(router.currentRoute.value.query.search).toBeUndefined()
    expect(router.currentRoute.value.query).toMatchObject({ queue, page: '1', pageSize: '100', departmentId: 'd1', warehouseCode: 'HZ', paidAtOrder: 'desc' })
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ search: '', page: 1, pageSize: 100, departmentId: 'd1', warehouseCode: 'HZ', paidAtOrder: 'desc' }), expect.any(AbortSignal))
    const after = get.mock.calls.length
    await input.setValue(''); await flushPromises()
    expect(get.mock.calls.length).toBe(after)
    await router.back(); await flushPromises()
    expect(router.currentRoute.value.query.search).toBe('applied')
    expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('applied')
  })
  it('does not let a stale search overwrite results after clearing the query', async () => {
    const row = mockFopOrders.find(o => orders.matchesFopQueue(o, 'review'))!
    const page = { source: 'mock' as const, items: [row], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '', totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] } }
    let resolveOld!: (value: orders.FopQueuePage) => void
    vi.spyOn(orders, 'getFopOrders').mockImplementation(query => query.search ? new Promise(resolve => { resolveOld = resolve }) : Promise.resolve(page))
    const { wrapper } = await setup('?queue=review&search=old', 'sales')
    await wrapper.get('input[type="search"]').setValue(''); await flushPromises()
    expect(wrapper.text()).toContain(row.orderNumber)
    resolveOld({ ...page, items: [], total: 0 }); await flushPromises()
    expect(wrapper.text()).toContain(row.orderNumber)
  })
  it('shows WMS creation time independently from order creation and receipts', async () => {
    const source = mockFopOrders.find(o => orders.matchesFopQueue(o, 'shipping'))!
    const items = ['2026-10-28T12:30:00+08:00', undefined, '2026-02-30T00:00:00Z', '2026-10-28T12:30:00'].map((wmsCreatedAt, i) => ({ ...source, id: String(i), wmsCreatedAt }))
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items, total: 4, page: 1, pageSize: 50, departments: [], refreshedAt: '', totals: { orderCount: 4, itemQuantity: 4, amountsByCurrency: [] } })
    const { wrapper } = await setup('?queue=shipping', 'warehouse')
    expect(wrapper.findAll('td[data-label="WMS创建时间"]').map(c => c.text())).toEqual(['2026/10/28 12:30', '—', '—', '—'])
    expect(wrapper.find('td[data-label="创建时间"]').exists()).toBe(false)
  })

  it('displays current allocation completion time without a creation-time fallback', async () => {
    const source = mockFopOrders.find(o => orders.matchesFopQueue(o, 'allocation_review'))!
    const items = ['2026-10-27T04:30:00Z', undefined, '2026-02-30T00:00:00Z'].map((allocationReadyAt, i) => ({ ...source, id: String(i), allocationReadyAt }))
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items, total: 3, page: 1, pageSize: 50, departments: [], refreshedAt: '', totals: { orderCount: 3, itemQuantity: 3, amountsByCurrency: [] } })
    const { wrapper } = await setup('?queue=allocation_review', 'allocation')
    expect(wrapper.findAll('td[data-label="齐套时间"]').map(c => c.text())).toEqual(['2026/10/27 12:30', '—', '—'])
    expect(wrapper.find('td[data-label="创建时间"]').exists()).toBe(false)
  })

  it.each([
    [0, 'normal'], [24, 'normal'], [24 + 1 / 3600000, 'warning'], [48, 'warning'], [48 + 1 / 3600000, 'danger'], [72, 'danger'], [-1, 'normal'],
  ] as const)('uses procurement payment age %s hours for shipment reminder %s', async (hours, tone) => {
    const now = Date.parse('2026-10-28T04:00:00Z')
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const source = mockFopOrders.find(o => orders.matchesFopQueue(o, 'procurement_shipping'))!
    const row = { ...source, createdAt: '2026-10-01T00:00:00Z', paidAt: '2026-10-02T00:00:00Z', procurementPaidAt: new Date(now - hours * 3600000).toISOString() }
    const page = { source: 'mock' as const, items: [row], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: new Date(now).toISOString(), totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] } }
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue(page)
    const { wrapper } = await setup('?queue=procurement_shipping', 'procurement')
    expect(wrapper.findAll('th').map(c => c.text())).toContain('采购付款时间')
    expect(wrapper.find('td[data-label="创建时间"]').exists()).toBe(false)
    expect(wrapper.get('td[data-label="采购付款时间"]').text()).not.toContain('2026/10/01')
    expect(wrapper.get('.supplier-shipment-pill').attributes('data-aging')).toBe(tone)
    expect(wrapper.get('.supplier-shipment-pill').attributes('data-tone')).toBe(tone === 'normal' ? 'success' : tone)
    for (const value of [undefined, null, 'invalid', '2026-02-30T00:00:00Z', '2026-10-01T00:00:00']) {
      get.mockResolvedValue({ ...page, items: [{ ...row, procurementPaidAt: value }] })
      await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
      expect(wrapper.get('td[data-label="采购付款时间"]').text()).toBe('—')
      expect(wrapper.get('.supplier-shipment-pill').attributes('data-aging')).toBe('normal')
    }
  })

  it('updates shipment urgency while open without requiring a successful data reload', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-10-28T04:00:00Z'))
    const source = mockFopOrders.find(o => orders.matchesFopQueue(o, 'procurement_shipping'))!
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items: [{ ...source, procurementPaidAt: '2026-10-27T04:00:00Z' }], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: new Date().toISOString(), totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] } })
    const { wrapper } = await setup('?queue=procurement_shipping', 'procurement')
    expect(wrapper.get('.supplier-shipment-pill').attributes('data-aging')).toBe('normal')
    vi.stubGlobal('navigator', { onLine: false })
    window.dispatchEvent(new Event('offline')); await flushPromises()
    await vi.advanceTimersByTimeAsync(30000); window.dispatchEvent(new Event('focus')); await flushPromises()
    expect(wrapper.get('.supplier-shipment-pill').attributes('data-aging')).toBe('warning')
    vi.setSystemTime(new Date('2026-10-29T04:00:01Z'))
    window.dispatchEvent(new Event('focus')); await flushPromises()
    expect(wrapper.get('.supplier-shipment-pill').attributes('data-aging')).toBe('danger')
    wrapper.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([['unpaid', 'sales'], ['review', 'sales'], ['exceptions', 'sales'], ['dispatch', 'dispatch'], ['procurement', 'procurement'], ['procurement_shipping', 'procurement'], ['allocation', 'allocation'], ['allocation_review', 'allocation'], ['completed', 'allocation'], ['shipping', 'warehouse']] as const)('copies raw identifiers and each SKU in %s without selecting the order', async (queue, role) => {
    const copy = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } })
    const base = mockFopOrders.find(o => orders.matchesFopQueue(o, queue === 'completed' ? 'allocation_review' : queue, undefined, queue === 'completed'))!
    const row = { ...base, shopifyOrderNumber: '#000123', allocationDocument: { id: 'ao-1', number: 'AO261028000404' },
      dispatchDocuments: [{ id: 'fy-1', number: 'FY000123', status: 'draft' as const }, { id: 'fy-2', number: 'FY000456', status: 'submitted' as const }],
      items: [{ ...base.items[0]!, sku: '000SKU-A', quantity: 3 }, { ...base.items[0]!, sku: '000SKU-B', quantity: 7 }] }
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items: [row], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: new Date().toISOString(), totals: { orderCount: 1, itemQuantity: 10, amountsByCurrency: [] } })
    const { wrapper } = await setup(`?queue=${queue}`, role)
    const values = [['Shopify 单号', '#000123'], ['SKU', '000SKU-A'], ['SKU', '000SKU-B']]
    if (queue === 'completed') values.push(['配货单号', 'AO261028000404'])
    if (['dispatch', 'allocation', 'allocation_review', 'completed'].includes(queue)) values.push(['发运单编号', 'FY000123'], ['发运单编号', 'FY000456'])
    for (const [label, value] of values) {
      await wrapper.get(`button[aria-label="复制${label} ${value}"]`).trigger('click'); await flushPromises()
      expect(copy).toHaveBeenLastCalledWith(value)
    }
    expect((wrapper.get('tbody input.order-checkbox').element as HTMLInputElement).checked).toBe(false)
    expect(wrapper.findComponent(OrderApprovalDialog).exists()).toBe(false)
  })

  it.each([
    ['allocation', false, 'pending', 'A'],
    ['allocation_review', false, 'completed', 'B'],
    ['allocation_review', true, 'completed', 'C'],
  ] as const)('accepts backend-classified collected allocation %s completed=%s through the real API parser', async (queue, completed, rawAllocationStatus, rawBillStatus) => {
    const row = { ...mockFopOrders[0]!, id: 'native-allocation', reviewStatus: 'approved', paymentStatus: 'unknown', cancelled: true,
      sourceOutboundStatus: null, allocationDocument: null,
      allocationDocuments: [{ id: 'a-real', number: 'AO-REAL', rawBillStatus, rawAllocationStatus }, ...(completed ? [] : [{ id: 'a-approved', number: 'AO-APPROVED', rawBillStatus: 'C', rawAllocationStatus: null }])],
      fulfillmentProgress: { ...mockFopOrders[0]!.fulfillmentProgress, allocationCreated: true, allocationReview: completed ? 'approved' : 'pending', stockReadiness: completed || queue === 'allocation_review' ? 'ready' : 'incomplete' },
      dataQuality: { mode: 'collected', readOnly: true, missingFields: ['payment'], reasons: ['non_consistent_capture'] } } as orders.FopOrder
    vi.mocked(api.get).mockResolvedValueOnce({ source: 'fop', items: [row], total: 1, page: 1, pageSize: 50, departments: [], refreshedAt: '',
      totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] }, dataAvailability: { mode: 'collected', complete: false, queueAvailable: true },
      replica: { readMode: 'local', dataMode: 'collected', complete: false, datasetId: 'captured', revision: '1', sourceSyncedAt: null } })
    const { wrapper } = await setup(completed ? '?queue=completed' : `?queue=${queue}`, 'allocation')
    expect(wrapper.find('.error-message').exists()).toBe(false)
    expect(wrapper.text()).toContain(row.orderNumber)
    if (queue === 'allocation_review') expect(wrapper.text()).toContain('AO-REAL')
    expect(orders.matchesFopQueue({ ...row, dataQuality: undefined }, queue, undefined, completed)).toBe(false)
    expect(orders.matchesFopQueue({ ...row, allocationDocuments: [] }, queue, undefined, completed)).toBe(false)
  })

  it.each(['allocation', 'allocation_review'])('shows allocation numbers and own bill statuses under order identity without copy in %s', async (queue) => {
    const base = mockFopOrders.find(row => orders.matchesFopQueue(row, queue as orders.FopOrderQueue))!
    const rows = [{ ...base, id: 'multiple', allocationDocument: null, allocationDocuments: [
      { id: 'a1', number: 'AO-001', rawBillStatus: 'A' as const },
      { id: 'a2', number: 'AO-002', rawBillStatus: 'B' as const },
    ] }]
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items: rows, total: 1, page: 1, pageSize: 100, departments: [], refreshedAt: '', totals: { orderCount: 1, itemQuantity: 2, amountsByCurrency: [] } })
    const { wrapper } = await setup(`?queue=${queue}`, 'allocation')
    const identity = wrapper.get('.order-identity')
    expect(identity.text()).toContain('AO-001')
    expect(identity.text()).toContain('AO-002')
    expect(identity.text()).toContain('暂存')
    expect(identity.text()).toContain('已提交')
    expect(identity.find('.allocation-references button').exists()).toBe(false)
    expect(wrapper.find('td[data-label="配货单号"]').exists()).toBe(false)
  })

  it('sorts procurement by actual order approval time and preserves newest receipt default and filters', async () => {
    const { wrapper, router } = await setup('?queue=procurement&departmentId=d1', 'procurement')
    expect(wrapper.get('thead').text()).not.toContain('创建时间')
    expect(wrapper.get('button.sort-payment').element.closest('th')?.getAttribute('aria-sort')).toBe('none')
    await wrapper.get('thead button[aria-label^="订单审核时间："]').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ sortBy: 'reviewedAt', sortOrder: 'asc', departmentId: 'd1', page: '1' })
    await wrapper.get('.compact-consumer-sort').trigger('click'); await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('fulfillment-orders'), { params: expect.objectContaining({ sortBy: 'reviewedAt', sortOrder: 'desc' }), signal: expect.any(AbortSignal) })
    expect(wrapper.get('thead button[aria-label^="订单审核时间："]').attributes('aria-label')).toContain('审核')
    await wrapper.get('button.sort-payment').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query.sortBy).toBe('paidAt')
  })

  it.each([['unpaid', 'sales'], ['review', 'sales'], ['exceptions', 'sales'], ['dispatch', 'dispatch'], ['allocation', 'allocation']] as const)('sorts consumer checkout time in %s and restores oldest receipt first', async (queue, role) => {
    const { wrapper, router } = await setup(`?queue=${queue}&departmentId=d1`, role)
    if (queue === 'unpaid') {
      expect(wrapper.find('button.sort-payment').exists()).toBe(false)
      expect(wrapper.find('.compact-payment-sort').exists()).toBe(false)
      expect(wrapper.find('td[data-label="收款日期"]').exists()).toBe(false)
      expect(wrapper.findAll('colgroup col')).toHaveLength(wrapper.findAll('thead th').length)
    } else expect(wrapper.get('button.sort-payment').element.closest('th')?.getAttribute('aria-sort')).toBe('none')
    expect(wrapper.get(`thead button[aria-label^="${queue === 'unpaid' ? 'C端付款时间' : '客户付款时间'}："]`).element.closest('th')?.getAttribute('aria-sort')).toBe('descending')
    await wrapper.get(`thead button[aria-label^="${queue === 'unpaid' ? 'C端付款时间' : '客户付款时间'}："]`).trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ sortBy: 'consumerPaidAt', sortOrder: 'asc', page: '1', departmentId: 'd1' })
    expect(wrapper.get(`thead button[aria-label^="${queue === 'unpaid' ? 'C端付款时间' : '客户付款时间'}："]`).element.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
    await wrapper.get('.compact-consumer-sort').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query.sortOrder).toBe('desc')
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith('/autoflow/integrations/fop/fulfillment-orders', { params: expect.objectContaining({ sortBy: 'consumerPaidAt', sortOrder: 'desc', departmentId: 'd1' }), signal: expect.any(AbortSignal) })
    if (queue === 'unpaid') return
    await wrapper.get('button.sort-payment').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query.sortBy).toBe('paidAt')
    expect(router.currentRoute.value.query.paidAtOrder).toBe('asc')
  })

  it.each([['dispatch_approved', 'dispatch_complete'], ['dispatch_synced', 'dispatch_complete'], ['dispatch_draft', 'dispatch_incomplete']])('migrates allocation review bookmark %s to a completion filter', async (previous, current) => {
    const { wrapper, router } = await setup(`?queue=allocation_review&departmentId=d1&page=2&taskStatus=${previous}`, 'allocation')
    expect(router.currentRoute.value.query).toMatchObject({ taskStatus: current, departmentId: 'd1', page: '1' })
    expect(wrapper.text()).not.toContain('状态筛选无效')
  })
  it.each([['dispatch_approved', 'dispatch_complete'], ['dispatch_synced', 'dispatch_complete'], ['dispatch_draft', 'dispatch_incomplete'], ['unknown', 'dispatch_incomplete']])('migrates incomplete allocation bookmark %s to binary status', async (previous, current) => {
    const { router } = await setup(`?queue=allocation&departmentId=d1&page=2&taskStatus=${previous}`, 'allocation')
    expect(router.currentRoute.value.query).toMatchObject({ taskStatus: current, departmentId: 'd1', page: '1' })
  })
  it('uses only incomplete/complete for incomplete allocation filters and rows', async () => {
    const source = mockFopOrders.find(o => orders.matchesFopQueue(o, 'allocation'))!
    const items = [
      { ...source, id: 'ready', dispatchDocuments: [{ id: 'fy1', number: 'FY-001', status: 'approved' as const }] },
      { ...source, id: 'waiting', dispatchDocuments: [] },
      { ...source, id: 'mixed', dispatchDocuments: [{ id: 'fy2', number: 'FY-002', status: 'approved' as const }, { id: 'fy3', number: 'FY-003', status: 'submitted' as const }] },
    ]
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items, total: 3, page: 1, pageSize: 50, departments: [], refreshedAt: new Date().toISOString(), totals: { orderCount: 3, itemQuantity: 3, amountsByCurrency: [] } })
    const { wrapper, router } = await setup('?queue=allocation', 'allocation')
    const filter = wrapper.get('select[aria-label="发运单状态筛选"]')
    expect(filter.findAll('option').map(o => o.text())).toEqual(['全部状态', '未完成', '已完成'])
    expect(wrapper.findAll('.dispatch-stage').map(c => c.text())).toEqual(['已完成', '未完成', '未完成'])
    await filter.setValue('dispatch_incomplete'); await flushPromises()
    expect(router.currentRoute.value.query.taskStatus).toBe('dispatch_incomplete')
  })
  it('shows allocation numbers and dispatch filters without an approval action', async () => {
    vi.mocked(previewOrderApproval).mockClear()
    vi.mocked(submitOrderApproval).mockClear()
    const source = mockFopOrders.find(o => orders.matchesFopQueue(o, 'allocation_review'))!
    const items = [
      { ...source, id: 'ready', allocationDocument: { id: 'ao1', number: 'AO261028000404', rawBillStatus: 'B' as const }, dispatchDocuments: [{ id: 'fy1', number: 'FY-001', status: 'approved' as const }] },
      { ...source, id: 'waiting', allocationDocument: { id: 'ao2', number: 'AO261028000405', rawBillStatus: 'B' as const }, dispatchDocuments: [] },
    ]
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items, total: 2, page: 1, pageSize: 50, departments: [], refreshedAt: new Date().toISOString(), totals: { orderCount: 2, itemQuantity: 2, amountsByCurrency: [] } })
    const { wrapper } = await setup('?queue=allocation_review', 'allocation')
    expect(wrapper.get('select[aria-label="发运单状态筛选"]').findAll('option').map(o => o.text())).toEqual(['全部状态', '未完成', '已完成'])
    expect(wrapper.findAll('.order-identity .allocation-reference-number').map(c => c.text())).toEqual(['AO261028000404', 'AO261028000405'])
    await wrapper.findAll('tbody input.order-checkbox')[0]!.setValue(true)
    expect(wrapper.find('[data-testid="open-approval"]').exists()).toBe(false)
    expect(wrapper.findComponent(OrderApprovalDialog).exists()).toBe(false)
    expect(previewOrderApproval).not.toHaveBeenCalled()
    expect(submitOrderApproval).not.toHaveBeenCalled()
  })
  it.each([
    ['taskStatus=dispatch_missing', 'taskStatus', 'dispatch_preparation'],
    ['taskStatus=logistics_pending', 'taskStatus', 'dispatch_preparation'],
    ['taskStatus=application_pending', 'taskStatus', 'purchase_order_pending'],
    ['taskStatus=unknown', 'taskStatus', undefined],
    ['procurementStage=application_pending', 'procurementStage', 'purchase_order_pending'],
    ['procurementStage=unknown', 'procurementStage', undefined],
  ])('updates an obsolete bookmarked filter %s without losing department scope', async (query, key, expected) => {
    const { router, wrapper } = await setup(`?queue=procurement&departmentId=d1&page=2&${query}`, 'procurement')
    expect(router.currentRoute.value.query[key!]).toBe(expected)
    expect(router.currentRoute.value.query.departmentId).toBe('d1')
    expect(router.currentRoute.value.query.page).toBe('1')
    expect(wrapper.text()).not.toContain('筛选无效')
  })
  it('places sales approval first in the action bar and previews selected orders', async () => {
    vi.mocked(previewOrderApproval).mockResolvedValue({ source: 'mock', queue: 'review', items: [] })
    const items = ['A', 'B', 'B', null].map((rawBillStatus, index) => ({ ...mockFopOrders[0]!, id: `review-${index}`, rawBillStatus }))
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'fop', items, total: items.length, page: 1, pageSize: 100, departments: [], refreshedAt: '', totals: { orderCount: items.length, itemQuantity: 4, amountsByCurrency: [] } })
    const { wrapper } = await setup('?queue=review', 'sales')
    const button = wrapper.get('.workbench-list-actions > [data-testid="open-approval"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(wrapper.get('.workbench-list-actions').element.firstElementChild).toBe(button.element)
    const rows = wrapper.findAll('tbody input.order-checkbox')
    expect(rows).toHaveLength(4)
    await rows[0]!.setValue(true)
    await rows[3]!.setValue(true)
    expect(button.attributes('disabled')).toBeDefined()
    await rows[1]!.setValue(true)
    await button.trigger('click'); await flushPromises()
    expect(previewOrderApproval).toHaveBeenLastCalledWith('review', ['review-1'])
    wrapper.getComponent(OrderApprovalDialog).vm.$emit('close'); await flushPromises()
    await rows[2]!.setValue(true)
    await button.trigger('click'); await flushPromises()
    expect(wrapper.getComponent(OrderApprovalDialog).props('orderIds')).toEqual(['review-1', 'review-2'])
    const calls = get.mock.calls.length
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(get).toHaveBeenCalledTimes(calls)
    wrapper.getComponent(OrderApprovalDialog).vm.$emit('completed'); await flushPromises()
    expect(wrapper.findComponent(OrderApprovalDialog).exists()).toBe(true)
    expect(get).toHaveBeenCalledTimes(calls + 1)
    wrapper.getComponent(OrderApprovalDialog).vm.$emit('close'); await flushPromises()
    expect(get).toHaveBeenCalledTimes(calls + 1)
    expect(wrapper.get('[data-testid="open-approval"]').attributes('disabled')).toBeDefined()
  })

  it.each([['?queue=dispatch','dispatch'],['?queue=shipping','warehouse'],['?queue=completed&timeRange=1w','warehouse']])('keeps shipment groups and typed tracking for %s / %s', async (query,role) => {
    const row = { ...mockFopOrders.find(o => orders.matchesFopQueue(o, 'dispatch'))!, logisticsInfo: [
      { carrierName: '云途YT', channelName: '云途标准专线', trackingNumbers: [{ type: 'full' as const, number: 'YT123' }] },
      { carrierName: '4PX', channelName: '4PX标准专线', trackingNumbers: [{ type: 'last_mile' as const, number: '9400' }] },
    ] }
    if(role==='warehouse') { row.reviewStatus='approved'; row.paymentStatus='paid'; row.fulfillmentProgress={...row.fulfillmentProgress,allocationCreated:true,stockReadiness:'ready',allocationReview:'approved',outbound:query.includes('completed')?'completed':'pending'}; row.cancelled=false; row.sourceOutboundStatus=query.includes('completed')?'2':'1' }
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', refreshedAt: new Date().toISOString(), departments: [], items: [row], total: 1, page: 1, pageSize: 50, totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] } })
    const { wrapper } = await setup(query, role)
    const headings = wrapper.findAll('thead th').map(cell => cell.text())
    if(role==='warehouse') expect(wrapper.get(query.includes('completed') ? 'td[data-label="出库状态"]' : '.order-identity .identity-outbound-status').text()).toBe(query.includes('completed')?'已出库':'部分出库')
    expect(headings).toContain('物流渠道 / 跟踪号')
    expect(headings).not.toContain('物流商')
    expect(headings).not.toContain('跟踪号')
    const groups = wrapper.get('td[data-label="物流渠道 / 跟踪号"]').findAll('.logistics-group')
    expect(groups.map(group => group.text())).toEqual(['云途标准专线YT123QC', '4PX标准专线9400WC'])
    expect(wrapper.findAll('tbody tr')[0]!.findAll('td')).toHaveLength(headings.length)
  })

  it('does not substitute an order channel for a missing actual dispatch channel', async () => {
    const row = { ...mockFopOrders.find(o => orders.matchesFopQueue(o, 'dispatch'))!, logisticsChannels: [{name:'报价渠道',code:'QUOTE'}], logisticsInfo: [{channelName:null,carrierName:'云途',trackingNumbers:[{type:'full' as const,number:'YT2631300715756067'}]}] }
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({source:'mock',refreshedAt:new Date().toISOString(),departments:[],items:[row],total:1,page:1,pageSize:50,totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[]}})
    const {wrapper}=await setup('?queue=dispatch','dispatch')
    expect(wrapper.get('td[data-label="物流渠道 / 跟踪号"]').text()).toBe('—YT2631300715756067QC')
  })

  it('shows the custom channel and queue-specific search hint for unpaid orders', async () => {
    const row = { ...mockFopOrders.find(order => orders.matchesFopQueue(order, 'unpaid'))!, customLogisticsChannelName: 'Priority Shipping' }
    const page = { source: 'mock' as const, refreshedAt: new Date().toISOString(), items: [row], total: 1, page: 1, pageSize: 50, totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] }, departments: [], salespeople: [] }
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue(page)
    const { wrapper, router } = await setup('?queue=unpaid', 'sales')
    expect(wrapper.get('td[data-label="自定义物流渠道"]').text()).toBe('Priority Shipping')
    expect(wrapper.get('input[type="search"]').attributes('placeholder')).toContain('自定义物流渠道')
    expect(wrapper.get('input[type="search"]').attributes('title')).not.toContain('物流服务商')
    expect(wrapper.findAll('thead th').map(cell => cell.text())).not.toContain('业务部门')
    expect(wrapper.find('.salesperson-name').exists()).toBe(true)
    expect(wrapper.find('.salesperson-department').exists()).toBe(true)
    expect(wrapper.findAll('tbody tr')[0]!.findAll('td')).toHaveLength(wrapper.findAll('thead th').length)
    await wrapper.get('input[type="search"]').setValue('pRiOrItY')
    await wrapper.get('form.search-form').trigger('submit'); await flushPromises()
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ queue: 'unpaid', search: 'pRiOrItY', page: 1 }), expect.any(AbortSignal))
    get.mockResolvedValue({ ...page, items: [{ ...row, customLogisticsChannelName: undefined }] })
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(wrapper.get('td[data-label="自定义物流渠道"]').text()).toBe('—')
    await router.push('/workbench/sales?queue=review'); await flushPromises()
    expect(wrapper.find('td[data-label="自定义物流渠道"]').exists()).toBe(false)
    expect(wrapper.get('input[type="search"]').attributes('placeholder')).toContain('物流服务商')
  })

  it('shows custom and actual channels but never tracking in review', async () => {
    const row={...mockFopOrders.find(order=>orders.matchesFopQueue(order,'review'))!,dispatchDocuments:[],customLogisticsChannelName:'Standard Shipping',logisticsChannels:[{name:'包裹实际渠道',code:'ACTUAL'}],logisticsInfo:[{carrierName:null,channelName:'包裹实际渠道',shopifyTracking:{type:'full' as const,number:'STALE-TRACKING'}}]}
    const page={source:'mock' as const,refreshedAt:new Date().toISOString(),items:[row],total:1,page:1,pageSize:50,totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[]},departments:[]}
    vi.spyOn(orders,'getFopOrders').mockResolvedValue(page)
    const {wrapper}=await setup('?queue=review','sales')
    expect(wrapper.get('td[data-label="物流信息"]').text()).toContain('Standard Shipping')
    expect(wrapper.get('td[data-label="物流信息"]').text()).toContain('包裹实际渠道')
    expect(wrapper.get('td[data-label="物流信息"]').text()).not.toContain('STALE-TRACKING')
    expect(wrapper.get('td[data-label="物流信息"]').find('.tracking-type').exists()).toBe(false)
    expect(wrapper.get('td[data-label="物流信息"]').text()).not.toMatch(/自定义|实际：/)
    const headings=wrapper.findAll('thead th').map(th=>th.text())
    expect(headings.slice(headings.indexOf('Customer')+1,headings.indexOf('Customer')+3)).toEqual(['物流信息','发货仓库'])
    const cells=wrapper.findAll('tr.order-record')[0]!.findAll('td').map(td=>td.attributes('data-label'))
    expect(cells.slice(cells.indexOf('Customer')+1,cells.indexOf('Customer')+3)).toEqual(['物流信息','发货仓库'])
  })
  it('shows tracking or not-yet-obtained in approved sales orders', async () => {
    const base={...mockFopOrders[0]!,reviewStatus:'approved' as const,customLogisticsChannelName:'Standard Shipping',logisticsChannels:[{name:'标准专线',code:'STD'}]}
    const items=[{...base,id:'with',logisticsInfo:[{carrierName:null,channelName:'标准专线',shopifyTracking:{type:'full' as const,number:'TRACK-NEW'}}]}, {...base,id:'without',logisticsInfo:[{carrierName:null,channelName:'标准专线',shopifyTracking:null}]}]
    vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'mock',refreshedAt:new Date().toISOString(),items,total:2,page:1,pageSize:50,totals:{orderCount:2,itemQuantity:2,amountsByCurrency:[]},departments:[]})
    const {wrapper}=await setup('?queue=completed','sales')
    expect(wrapper.text()).toContain('已审核清单')
    const cells=wrapper.findAll('td[data-label="物流信息"]')
    expect(cells[0]!.text()).toContain('TRACK-NEW')
    expect(cells[1]!.text()).toContain('尚未获取')
  })
  it.each([['unpaid', 'sales'], ['review', 'sales'], ['exceptions', 'sales'], ['dispatch', 'dispatch']] as const)('shows receipt date in %s without source-order or creation fallback', async (queue, role) => {
    const fixture = mockFopOrders.find(order => orders.matchesFopQueue(order, queue))!
    const row = { ...fixture, createdAt: '2026-09-10T00:00:00Z', paidAt: '2026-10-01T21:30:00.000Z', consumerPaidAt: '2026-09-01T00:00:00Z', sourceOrderPaidAt: '2026-09-02T00:00:00Z' }
    const page = { source: 'mock' as const, refreshedAt: new Date().toISOString(), items: [row], total: 1, page: 1, pageSize: 50, totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] }, departments: [], salespeople: [] }
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue(page)
    const { wrapper, router } = await setup(`?queue=${queue}`, role)
    const timeLabel = queue === 'unpaid' ? 'C端付款时间' : '客户付款时间'
    expect(wrapper.findAll('th').map(cell => cell.text())).toContain(timeLabel)
    expect(wrapper.get(`td[data-label="${timeLabel}"]`).text()).toBe(queue === 'unpaid' ? '2026/09/02 08:00' : '2026/10/02 05:30')
    if (queue === 'unpaid') {
      expect(wrapper.text()).toContain('按FOP订单状态分类：未关联SKU、待支付（已关联）')
    }
    if (queue === 'unpaid' || queue === 'review') expect(wrapper.get(`thead button[aria-label^="${timeLabel}："]`).attributes('title')).toContain(queue === 'unpaid' ? '源单付款时间' : '客户完成付款时间')
    expect(wrapper.find('td[data-label="创建时间"]').exists()).toBe(false)
    get.mockResolvedValue({ ...page, items: [{ ...row, ...(queue === 'unpaid' ? {sourceOrderPaidAt:null} : {paidAt:null}) }] })
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(wrapper.get(`td[data-label="${timeLabel}"]`).text()).toBe('—')
    get.mockResolvedValue({ ...page, items: [{ ...row, reviewedAt: undefined, fulfillmentProgress:{...row.fulfillmentProgress,supplierShipment:'pending'}, paymentStatus: 'paid', reviewStatus: 'pending', procurementProgress: { purchaseOrder: 'ordered', supplierPayment: 'unpaid' } }] })
    await router.push('/workbench/procurement?queue=procurement'); await flushPromises()
    expect(wrapper.get('td[data-label="订单审核时间"]').text()).toBe('—')
    expect(wrapper.get('td[data-label="客户付款时间"]').text()).toBe('2026/10/02 05:30')
  })
  it('renders the same authoritative procurement stage as its filter despite unknown legacy facts', async () => {
    const row = { ...mockFopOrders.find(order => orders.matchesFopQueue(order, 'procurement'))!, dataQuality: { mode: 'collected', readOnly: true, missingFields: [], reasons: [] }, nativeProcurementCaptured: true, procurementStage: 'purchase_order_pending', sourcePurchaseStatus: '0', procurementQueueFlags: { pending: true, shipping: false, completed: false }, procurementProgress: { purchaseOrder: 'unknown', supplierPayment: 'unknown', alibabaOrder: 'unknown' } } as orders.FopOrder
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'fop', refreshedAt: '', items: [row], total: 1, page: 1, pageSize: 50, departments: [], salespeople: [], totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] }, dataAvailability: { mode: 'collected', complete: false }, replica: { readMode: 'local', datasetId: 'batch', revision: '1', sourceSyncedAt: '', dataMode: 'collected', complete: false } })
    const { wrapper } = await setup('?queue=procurement&taskStatus=purchase_order_pending', 'procurement')
    expect(wrapper.get('td[data-label="采购状态"]').text()).toContain('待建采购订单')
    expect(wrapper.get('td[data-label="采购状态"]').text()).not.toContain('待确认')
  })

  it('uses Procurement progress and excludes nonexistent filter choices', async () => {
    const { wrapper } = await setup('?queue=procurement', 'procurement')
    const filter = wrapper.get('select[aria-label="采购进度筛选"]')
    const labels = filter.findAll('option').map(o => o.text())
    expect(labels).toEqual(['全部状态', '待建采购订单', '待制作发运单', '待支付采购款'])
    expect(labels.join(' ')).not.toContain('物流条件待确认')
    expect(labels.join(' ')).not.toContain('采购款部分支付')
    expect(wrapper.findAll('th').map(cell => cell.text())).toContain('采购状态')
    expect(wrapper.text()).not.toContain('采购订单状态')
  })

  it('opens the order recipient below its country, updates on refresh and closes on navigation/session reset', async () => {
    const row = { ...mockFopOrders.find(order => orders.matchesFopQueue(order, 'review'))!, shippingCountryCode: 'US', shippingRecipient: { name: 'Jane Recipient', phone: '+1 202-555-0147', email: 'jane@example.com', state: 'MA', city: 'Boston', postalCode: '02108', addressLine1: '18 Example Street', addressLine2: 'Unit 4' } }
    const page = { source: 'mock' as const, refreshedAt: new Date().toISOString(), items: [row], total: 1, page: 1, pageSize: 50, totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] }, departments: [], salespeople: [] }
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue(page)
    const { wrapper, router } = await setup('?queue=review', 'sales')
    expect(wrapper.get('.country-cell').text()).toContain('USJane Recipient')
    expect(wrapper.get('.country-cell .recipient-name').text()).not.toBe(row.customerName)
    await wrapper.get('.recipient-name').trigger('click'); await flushPromises()
    let dialog = document.querySelector('dialog')!
    for (const value of ['Jane Recipient', '+1 202-555-0147', 'jane@example.com', 'Boston', '02108', '18 Example Street', 'Unit 4']) expect(dialog.textContent).toContain(value)
    get.mockResolvedValue({ ...page, items: [{ ...row, shippingRecipient: { ...row.shippingRecipient, city: 'Cambridge' } }] })
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(dialog.textContent).toContain('Cambridge')
    await router.push('/workbench/sales?queue=review&search=test'); await flushPromises()
    expect(document.querySelector('dialog')).toBeNull()
    await wrapper.get('.recipient-name').trigger('click'); await flushPromises()
    dialog = document.querySelector('dialog')!
    dialog.dispatchEvent(new Event('cancel', { cancelable: true })); await flushPromises()
    expect(document.querySelector('dialog')).toBeNull()
    await wrapper.get('.recipient-name').trigger('click'); await flushPromises()
    invalidateSession(); await flushPromises()
    expect(document.querySelector('dialog')).toBeNull()
    expect(wrapper.find('.recipient-name').exists()).toBe(false)
  })

  it('clears recipient details when a refresh removes an order and handles older adapters', async () => {
    const row = { ...mockFopOrders.find(order => orders.matchesFopQueue(order, 'review'))!, shippingRecipient: { name: null, phone: null, email: null, state: null, city: null, postalCode: null, addressLine1: 'Example Road', addressLine2: null } }
    const page = { source: 'mock' as const, refreshedAt: new Date().toISOString(), items: [row], total: 1, page: 1, pageSize: 50, totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] }, departments: [], salespeople: [] }
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue(page)
    const { wrapper } = await setup('?queue=review', 'sales')
    expect(wrapper.get('.recipient-name').text()).toBe('查看收件人')
    await wrapper.get('.recipient-name').trigger('click'); await flushPromises()
    expect(document.querySelector('dialog')?.textContent).toContain('Example Road')
    expect(document.querySelector('dialog')?.textContent).toContain('—')
    get.mockResolvedValue({ ...page, items: [] })
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(document.querySelector('dialog')).toBeNull()
    get.mockResolvedValue({ ...page, items: [{ ...row, shippingRecipient: undefined }] })
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(wrapper.get('.recipient-empty').text()).toBe('—')
    expect(wrapper.find('.recipient-name').exists()).toBe(false)
  })
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  afterEach(() => { mounted.splice(0).forEach(w => { if (w.exists()) w.unmount() }); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard); else Reflect.deleteProperty(navigator, 'clipboard') })

  it.each(['all', '1w', '1m', '3m'])('shows C-end range %s only on unpaid and forwards it to queries and exports', async timeRange => {
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', refreshedAt: '', items: [], total: 100, page: 2, pageSize: 20, totals: { orderCount: 100, itemQuantity: 100, amountsByCurrency: [] }, departments: [] })
    const run = vi.spyOn(exporter, 'exportFopOrders').mockResolvedValue(new Blob(['xlsx']))
    vi.spyOn(downloads, 'downloadBlob').mockImplementation(() => {})
    const { wrapper, router } = await setup('?queue=unpaid&page=2&departmentId=d1', 'sales')
    const range = wrapper.get('select[aria-label="C端付款时间范围"]')
    expect(range.element).toHaveProperty('value', 'all')
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ timeRange: 'all' }), expect.any(AbortSignal))
    expect(range.findAll('option').map(o => o.text())).toEqual(['全部', '近一周', '近一月', '近三月'])
    await range.setValue(timeRange); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ timeRange, page: '1', departmentId: 'd1' })
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ queue: 'unpaid', timeRange, page: 1 }), expect.any(AbortSignal))
    await exportNow(wrapper)
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ timeRange, mode: 'filtered' }), expect.any(AbortSignal))
    for (const queue of ['review', 'exceptions']) {
      await router.push(`/workbench/sales?queue=${queue}&timeRange=1m`); await flushPromises()
      expect(wrapper.find('select[aria-label="C端付款时间范围"]').exists()).toBe(false)
      expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ queue, timeRange: undefined }), expect.any(AbortSignal))
    }
  })
  it('uses full authorized country facets instead of page rows and preserves selection in export', async () => {
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', refreshedAt: '', items: [], total: 100, page: 1, pageSize: 20, totals: { orderCount: 100, itemQuantity: 100, amountsByCurrency: [] }, departments: [], shippingCountries: ['GB', 'US'] })
    const run = vi.spyOn(exporter, 'exportFopOrders').mockResolvedValue(new Blob(['xlsx']))
    vi.spyOn(downloads, 'downloadBlob').mockImplementation(() => {})
    const { wrapper, router } = await setup('?queue=review', 'sales')
    const country = wrapper.get('select[aria-label="发货国家"]')
    expect(country.findAll('option').map(o => o.text())).toEqual(['全部', '🇬🇧 GB', '🇺🇸 US'])
    await country.setValue('US'); await flushPromises()
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ shippingCountryCode: 'US', page: 1 }), expect.any(AbortSignal))
    await exportNow(wrapper)
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ shippingCountryCode: 'US', mode: 'filtered' }), expect.any(AbortSignal))
    await router.push('/workbench/sales?queue=unpaid&shippingCountryCode=US'); await flushPromises()
    expect(wrapper.find('select[aria-label="发货国家"]').exists()).toBe(false)
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ shippingCountryCode: undefined }), expect.any(AbortSignal))
  })
  it('filters from the list toolbar and preserves the stage in search and export', async () => {
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', refreshedAt: new Date().toISOString(), items: [], total: 100, page: 2, pageSize: 20,
      totals: { orderCount: 100, itemQuantity: 100, amountsByCurrency: [] }, departments: [], salespeople: [] })
    const run = vi.spyOn(exporter, 'exportFopOrders').mockResolvedValue(new Blob(['xlsx']))
    vi.spyOn(downloads, 'downloadBlob').mockImplementation(() => {})
    const { wrapper, router } = await setup('?queue=procurement&departmentId=d1&ownerId=employee-1&page=2&pageSize=20', 'procurement')
    expect(wrapper.find('thead select').exists()).toBe(false)
    expect(wrapper.get('.query-controls').element.firstElementChild).toBe(wrapper.get('.search-form').element)
    for (const label of ['采购进度筛选', '业务部门', '发货仓库']) expect(wrapper.find(`.list-toolbar select[aria-label="${label}"]`).exists()).toBe(true)
    expect(wrapper.find('select[aria-label="采购来源"]').exists()).toBe(false)
    await wrapper.get('select[aria-label="采购进度筛选"]').setValue('payment_pending'); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ taskStatus: 'payment_pending', page: '1', departmentId: 'd1', ownerId: 'employee-1' })
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ taskStatus: 'payment_pending', page: 1 }), expect.any(AbortSignal))
    await wrapper.get('input[type="search"]').setValue('SKU-1')
    await wrapper.get('form.search-form').trigger('submit'); await flushPromises()
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ taskStatus: 'payment_pending', search: 'SKU-1' }), expect.any(AbortSignal))
    await exportNow(wrapper)
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ taskStatus: 'payment_pending', search: 'SKU-1', mode: 'filtered' }), expect.any(AbortSignal))
    await wrapper.get('select[aria-label="采购进度筛选"]').setValue(''); await flushPromises()
    expect(router.currentRoute.value.query.taskStatus).toBeUndefined()
  })
  it.each(['full_payment', 'deposit', 'direct'])('clears retired pending procurement source %s before querying or exporting', async source => {
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'fop', items: [], total: 1, page: 1, pageSize: 100, refreshedAt: '', departments: [], totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] } })
    const run = vi.spyOn(exporter, 'exportFopOrders').mockResolvedValue(new Blob(['xlsx']))
    vi.spyOn(downloads, 'downloadBlob').mockImplementation(() => {})
    const { wrapper, router } = await setup(`?queue=procurement&procurementSource=${source}&departmentId=d1&search=TO1&page=3`, 'procurement')
    expect(wrapper.find('select[aria-label="采购来源"]').exists()).toBe(false)
    expect(router.currentRoute.value.query).toMatchObject({ departmentId: 'd1', search: 'TO1', page: '1' })
    expect(router.currentRoute.value.query.procurementSource).toBeUndefined()
    expect(get).toHaveBeenCalled()
    expect(get.mock.calls.every(([query]) => query.procurementSource === undefined)).toBe(true)
    await exportNow(wrapper)
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ procurementSource: undefined, search: 'TO1', mode: 'filtered' }), expect.any(AbortSignal))
    await router.push(`/workbench/procurement?queue=procurement_shipping&procurementSource=${source}`); await flushPromises()
    expect(wrapper.get<HTMLSelectElement>('select[aria-label="采购来源"]').element.value).toBe(source)
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ queue: 'procurement_shipping', procurementSource: source }), expect.any(AbortSignal))
  })
  it('clears selected rows when changing the compact status and keeps filters usable for an empty result', async () => {
    const { wrapper, router } = await setup('?queue=allocation', 'allocation')
    await wrapper.findAll('tbody input.order-checkbox')[0]!.setValue(true)
    expect(wrapper.get('[data-testid="export-orders"]').attributes('title')).toContain('导出已选')
    await wrapper.get('select[aria-label="发运单状态筛选"]').setValue('dispatch_complete'); await flushPromises()
    expect(router.currentRoute.value.query.taskStatus).toBe('dispatch_complete')
    expect(wrapper.get('.workbench-list-actions').text()).toContain('已选 0 笔')
    expect(wrapper.get('select[aria-label="发运单状态筛选"]').findAll('option')).toHaveLength(3)
    expect(wrapper.find('thead select').exists()).toBe(false)
    for (const row of wrapper.findAll('tbody tr').filter(row => row.find('input.order-checkbox').exists())) expect(row.get('.dispatch-stage').text()).toBe('已完成')
  })

  it('shows and clears the legacy criterion when both status filters are present', async () => {
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', refreshedAt: new Date().toISOString(), items: [], total: 0, page: 1, pageSize: 50,
      totals: { orderCount: 0, itemQuantity: 0, amountsByCurrency: [] }, departments: [], salespeople: [] })
    const { wrapper, router } = await setup('?queue=procurement&taskStatus=payment_pending&procurementStage=purchase_order_pending', 'procurement')
    expect(wrapper.get('.legacy-status-filter').text()).toContain('待建采购订单')
    await wrapper.get('button[aria-label="清除原采购状态筛选"]').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query.procurementStage).toBeUndefined()
    expect(router.currentRoute.value.query.taskStatus).toBe('payment_pending')
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ taskStatus: 'payment_pending', procurementStage: undefined }), expect.any(AbortSignal))
  })

  it('filters warehouses without a salesperson dropdown and keeps name/carrier search', async () => {
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', refreshedAt: new Date().toISOString(), items: [], total: 100, page: 2, pageSize: 20,
      totals: { orderCount: 100, itemQuantity: 100, amountsByCurrency: [] }, departments: [{ id: 'd1', name: '业务一部' }, { id: 'd2', name: '业务二部' }, { id: 'ops', name: '物流管理' }], salespeople: [{ id: 'employee-1', name: 'Employee 1' }] })
    const { wrapper, router } = await setup('?queue=shipping&departmentId=d1&ownerId=employee-1&search=YT&page=2&pageSize=20&paidAtOrder=desc', 'warehouse')
    expect(wrapper.find('select[aria-label="业务员"]').exists()).toBe(false)
    expect(wrapper.get('.legacy-owner-filter').text()).toContain('Employee 1')
    expect(wrapper.get('input[type="search"]').attributes('placeholder')).toContain('物流服务商')
    expect(wrapper.get('input[type="search"]').attributes('placeholder')).toContain('业务员')
    await wrapper.get('select[aria-label="发货仓库"]').setValue('SZ'); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ warehouseCode: 'SZ', page: '1', departmentId: 'd1', search: 'YT', paidAtOrder: 'desc' })
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ warehouseCode: 'SZ', departmentId: 'd1', search: 'YT', page: 1 }), expect.any(AbortSignal))
    await wrapper.get('.legacy-owner-filter button').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query.ownerId).toBeUndefined()
    expect(wrapper.get('select[aria-label="业务部门"]').text()).not.toContain('物流管理')
    await wrapper.get('select[aria-label="业务部门"]').setValue('d2'); await flushPromises()
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ ownerId: undefined, warehouseCode: 'SZ', departmentId: 'd2', page: 1 }), expect.any(AbortSignal))
    await wrapper.get('select[aria-label="发货仓库"]').setValue(''); await flushPromises()
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ warehouseCode: undefined }), expect.any(AbortSignal))
  })

  it('exports selected orders or all filtered pages from a non-approval queue', async () => {
    const blob = new Blob(['xlsx'])
    const run = vi.spyOn(exporter, 'exportFopOrders').mockResolvedValue(blob)
    const download = vi.spyOn(downloads, 'downloadBlob').mockImplementation(() => {})
    const { wrapper } = await setup('?queue=shipping&warehouseCode=HZ&warehouseStage=pending_outbound&departmentId=d1&ownerId=employee-1&sortBy=outboundStatus&sortOrder=desc', 'warehouse')
    expect(wrapper.find('[data-testid="open-approval"]').exists()).toBe(false)
    expect(wrapper.get('.workbench-list-actions').text()).toContain('已选 0 笔')
    await wrapper.findAll('tbody input.order-checkbox')[0]!.setValue(true)
    await exportNow(wrapper)
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'selected', orderIds: [expect.any(String)], queue: 'shipping', warehouseCode: 'HZ', warehouseStage: 'pending_outbound', departmentId: 'd1', sortBy: 'outboundStatus', sortOrder: 'desc' }), expect.any(AbortSignal))
    expect(download).toHaveBeenCalledWith(blob, expect.stringMatching(/\.xlsx$/))
    await wrapper.findAll('tbody input.order-checkbox')[0]!.setValue(false)
    await wrapper.get('input[type="search"]').setValue('not-yet-submitted')
    await exportNow(wrapper)
    const query = run.mock.calls.at(-1)![0]
    expect(query).toMatchObject({ mode: 'filtered', search: '', ownerId: 'employee-1' })
    expect(run.mock.calls[0]![0]).toMatchObject({ mode: 'selected', ownerId: 'employee-1' })
    expect(query).not.toHaveProperty('page')
    expect(query).not.toHaveProperty('orderIds')
  })

  it.each(['navigation', 'session', 'unmount'])('discards a pending export after %s', async cause => {
    let resolve!: (blob: Blob) => void
    const run = vi.spyOn(exporter, 'exportFopOrders').mockImplementation(() => new Promise(r => { resolve = r }))
    const download = vi.spyOn(downloads, 'downloadBlob').mockImplementation(() => {})
    const { wrapper, router } = await setup('?queue=allocation', 'allocation')
    await exportNow(wrapper)
    expect(wrapper.get('[data-testid="export-orders"]').attributes('disabled')).toBeDefined()
    if (cause === 'navigation') await router.push('/workbench/allocation?queue=allocation_review')
    if (cause === 'session') invalidateSession()
    if (cause === 'unmount') wrapper.unmount()
    await flushPromises()
    expect(run.mock.calls[0]![1]?.aborted).toBe(true)
    resolve(new Blob(['xlsx'])); await flushPromises()
    expect(download).not.toHaveBeenCalled()
  })

  it('shows export failures without clearing the list and allows retry', async () => {
    vi.spyOn(exporter, 'exportFopOrders').mockRejectedValue({ code: 'export_selection_changed' })
    const { wrapper } = await setup('?queue=review', 'sales')
    await wrapper.get('thead input.order-checkbox').setValue(true)
    await exportNow(wrapper)
    expect(wrapper.get('.export-feedback').text()).toContain('刷新后重新选择')
    expect(wrapper.find('tbody tr').exists()).toBe(true)
    expect(wrapper.get('[data-testid="export-orders"]').attributes('title')).toContain('导出已选')
  })

  it('keeps selection for export or sales approval and clears it on navigation', async () => {
    const { wrapper, router } = await setup('?queue=review', 'sales')
    expect(wrapper.findAll('thead th')[1]!.text()).toBe('商品图片 / 商品信息')
    const rows = wrapper.findAll('tbody input.order-checkbox')
    expect(rows.length).toBeGreaterThan(0)
    await rows[0]!.setValue(true)
    expect(wrapper.get('.workbench-list-actions').text()).toContain('已选 1 笔')
    expect(wrapper.find('[data-testid="open-approval"]').exists()).toBe(true)
    await wrapper.get('thead input.order-checkbox').setValue(true)
    expect(wrapper.get('.workbench-list-actions').text()).toContain(`已选 ${rows.length} 笔`)
    await router.push('/workbench/sales?queue=review&pageSize=20'); await flushPromises()
    expect(wrapper.get('.workbench-list-actions').text()).toContain('已选 0 笔')
    await router.push('/workbench/allocation?queue=allocation_review'); await flushPromises()
    expect(wrapper.find('[data-testid="open-approval"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('业务处理请在 FOP 完成')
    expect(wrapper.get('.task-heading-description').text()).toContain('审核操作请在 FOP')
    expect(wrapper.find('.list-heading .info-tip-trigger').exists()).toBe(false)
    await router.push('/workbench/allocation?queue=allocation'); await flushPromises()
    expect(wrapper.find('[data-testid="open-approval"]').exists()).toBe(false)
  })

  it('offers supplier follow-up only for paid purchases awaiting shipment without changing table totals alignment', async () => {
    const { wrapper, router } = await setup('?queue=procurement_shipping', 'procurement')
    const headerCount = wrapper.findAll('thead th').length
    const row = wrapper.find('tbody tr')
    expect(row.find('button.follow-up-order').exists()).toBe(true)
    expect(row.findAll('td')).toHaveLength(headerCount)
    const footerColumns = wrapper.findAll('tfoot tr').at(-1)!.findAll('th,td').reduce((sum, cell) => sum + Number(cell.attributes('colspan') || 1), 0)
    expect(footerColumns).toBe(headerCount)
    await router.push('/workbench/procurement?queue=procurement'); await flushPromises()
    expect(wrapper.find('button.follow-up-order').exists()).toBe(false)
  })

  it('changes page sizes from 20 to 100, resets the page, preserves filters and selects every visible order', async () => {
    const original = mockFopOrders.find(order => orders.matchesFopQueue(order, 'review'))!
    const items = Array.from({ length: 121 }, (_, i) => ({ ...original, id: `page-${i}`, orderNumber: `PAGE-${i}` }))
    vi.spyOn(orders, 'getFopOrders').mockImplementation(async query => ({ source: 'mock', refreshedAt: '2026-10-24T05:30:00Z', departments: [{ id: 'd1', name: '业务一部' }], items: items.slice((query.page! - 1) * query.pageSize!, query.page! * query.pageSize!), total: 121, page: query.page!, pageSize: query.pageSize!, totals: { orderCount: 121, itemQuantity: 121, amountsByCurrency: [{ currency: 'USD', amount: 121 }] } }))
    const { wrapper, router } = await setup('?queue=review&departmentId=d1&search=PAGE', 'sales')
    const select = () => wrapper.get('select[aria-label="每页条数"]')
    expect(wrapper.findAll('tbody tr')).toHaveLength(100)
    expect((select().element as HTMLSelectElement).value).toBe('100')
    expect(select().findAll('option').map(option => option.text())).toEqual(['20', '50', '100', '200', '500', '1000', '2000'])
    await select().setValue('20'); await flushPromises()
    expect(wrapper.findAll('tbody tr')).toHaveLength(20)
    await wrapper.get('button[aria-label="下一页"]').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query.page).toBe('2')
    await select().setValue('100'); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ queue: 'review', departmentId: 'd1', search: 'PAGE', page: '1', pageSize: '100' })
    expect(wrapper.findAll('tbody tr')).toHaveLength(100)
    await wrapper.get('thead input.order-checkbox').setValue(true)
    expect(wrapper.findAll('tbody input.order-checkbox').every(input => (input.element as HTMLInputElement).checked)).toBe(true)
    await wrapper.get('button[aria-label="下一页"]').trigger('click'); await flushPromises()
    expect(wrapper.findAll('tbody tr')).toHaveLength(21)
    expect(wrapper.get('.workbench-list-actions').text()).toContain('已选 0 笔')
    await select().setValue('2000'); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ page: '1', pageSize: '2000' })
    expect(wrapper.findAll('tbody tr')).toHaveLength(121)
  })

  it('shows the fulfillment native purchase status alongside purchase actions', async () => {
    const row = { ...mockFopOrders.find(o => orders.matchesFopQueue(o, 'procurement'))!, sourcePurchaseStatus: '1' as const }
    vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', refreshedAt: new Date().toISOString(), departments: [], items: [row], total: 1, page: 1, pageSize: 50, totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [] } })
    const { wrapper } = await setup('?queue=procurement', 'procurement')
    expect(wrapper.get('td[data-label="采购状态"]').text()).toContain('部分采购')
    expect(wrapper.find('td[data-label="采购状态"] .native-status-detail').exists()).toBe(true)
    expect(wrapper.find('select[aria-label="采购进度筛选"]').exists()).toBe(true)
  })

  it('shows purchase stages instead of customer payment in procurement, and keeps payment in sales', async () => {
    const { wrapper, router } = await setup('?queue=procurement', 'procurement')
    const headers = () => wrapper.findAll('thead th').map(th => th.text())
    expect(wrapper.find('select[aria-label="采购进度筛选"]').exists()).toBe(true)
    expect(headers()).not.toContain('支付状态')
    expect(headers()).not.toContain('供应商发货状态')
    for (const label of ['待建采购订单', '待支付采购款', '采购退款待跟进']) expect(wrapper.text()).toContain(label)
    await router.push('/workbench/procurement?queue=procurement_shipping'); await flushPromises()
    expect(wrapper.find('tbody').text()).toContain('供应商待发货')
    expect(wrapper.find('tbody').text()).toContain('供应商部分发货')
    await router.push('/workbench/sales?queue=review'); await flushPromises()
    expect(headers()).not.toContain('支付状态')
    expect(headers()).not.toContain('采购状态')
  })

  it('shows each dispatch document status independently of payment and Shopify synchronization', async () => {
    const original = mockFopOrders.find(o => orders.matchesFopQueue(o, 'dispatch'))!
    const items = [
      { ...original, id: 'mixed', dispatchDocuments: [
        { id: 'd1', number: 'FY-001', status: 'draft' as const, deliveryStatus: 'PENDING' },
        { id: 'd2', number: 'FY-002', status: 'submitted' as const, deliveryStatus: 'UPDATING' },
        { id: 'd3', number: 'FY-003', status: 'approved' as const, deliveryStatus: 'TRACKING_OBTAINED', trackingNumbers: [{type:'full' as const,number:'TRACK-003'}] },
      ] },
      { ...original, id: 'none', dispatchDocuments: [] },
      { ...original, id: 'unknown', dispatchDocuments: undefined },
    ]
    vi.spyOn(orders, 'getFopOrders').mockResolvedValueOnce({ source: 'mock', refreshedAt: '2026-10-24T05:30:00Z', departments: [], items, total: 3, page: 1, pageSize: 10, totals: { orderCount: 3, itemQuantity: 3, amountsByCurrency: [{ currency: 'USD', amount: original.amount! * 3 }] } })
    const { wrapper, router } = await setup('?queue=dispatch', 'dispatch')
    const headers = () => wrapper.findAll('thead th').map(th => th.text())
    expect(headers()).toContain('履约状态')
    expect(headers()).not.toContain('支付状态')
    expect(headers()).not.toContain('Shopify 履约状态')
    const rows = wrapper.findAll('tbody tr')
    const statusCell = rows[0]!.findAll('td')[headers().indexOf('履约状态')]!
    const numberCell = rows[0]!.findAll('td')[headers().indexOf('发运单编号')]!
    for (const number of ['FY-001', 'FY-002', 'FY-003']) expect(numberCell.text()).toContain(number)
    expect(headers().indexOf('发运单编号')).toBe(headers().indexOf('履约状态') - 1)
    expect(statusCell.findAll('.dispatch-stage')).toHaveLength(1)
    expect(statusCell.get('.dispatch-stage').text()).toBe('待履约')
    expect(statusCell.find('details').exists()).toBe(false)
    expect(statusCell.text()).not.toContain('FY-')
    expect(wrapper.findAll('tfoot th, tfoot td').reduce((sum, cell) => sum + Number(cell.attributes('colspan') || 1), 0)).toBe(headers().length)
    expect(rows[1]!.text()).toContain('待履约')
    expect(rows[2]!.text()).toContain('待履约')
    expect(rows[0]!.findAll('td')).toHaveLength(headers().length)
    await router.push('/workbench/sales?queue=review'); await flushPromises()
    expect(headers()).not.toContain('支付状态')
    expect(headers()).not.toContain('履约状态')
  })

  it.each([['dispatch_missing', undefined], ['dispatch_pending', undefined], ['dispatch_tracking', undefined], ['dispatch_updating', undefined]])('preserves valid or clears retired dispatch filter %s', async (previous, current) => {
    const { router } = await setup(`?queue=dispatch&taskStatus=${previous}`, 'dispatch')
    expect(router.currentRoute.value.query.taskStatus).toBe(current)
  })

  it('offers approved unsynced follow-up and clears the obsolete completed-dispatch route', async () => {
    const original = mockFopOrders.find(o => orders.matchesFopQueue(o, 'dispatch'))!
    const pending = { ...original, dispatchDocuments: [{ id: 'd1', number: 'FY-PENDING', status: 'approved' as const, deliveryStatus: 'TRACKING_OBTAINED', trackingNumbers: [{type:'full' as const,number:'TRACK-PENDING'}] }], fulfillmentProgress: { ...original.fulfillmentProgress, shopifySync: 'pending' as const } }
    const page = { source: 'mock' as const, refreshedAt: new Date().toISOString(), departments: [], items: [pending], total: 1, page: 1, pageSize: 50, totals: { orderCount: 1, itemQuantity: 1, amountsByCurrency: [{ currency: 'USD', amount: original.amount! }] } }
    const get = vi.spyOn(orders, 'getFopOrders').mockResolvedValue(page)
    const { wrapper, router } = await setup('?queue=dispatch&taskStatus=dispatch_synced', 'dispatch')
    const filter = () => wrapper.get('select[aria-label="履约状态筛选"]')
    expect(router.currentRoute.value.query.taskStatus).toBeUndefined()
    expect(filter().findAll('option').map(o => o.text())).toEqual(['全部待履约', '待履约', '部分履约'])
    await filter().setValue('unfulfilled'); await flushPromises()
    expect(router.currentRoute.value.query.taskStatus).toBe('unfulfilled')
    expect(get).toHaveBeenLastCalledWith(expect.objectContaining({ taskStatus: 'unfulfilled' }), expect.any(AbortSignal))
    expect(wrapper.find('h2').text()).toContain('待履约清单')
    expect(wrapper.get('tbody .dispatch-stage').text()).toBe('待履约')
    expect(wrapper.get('tbody .dispatch-numbers').text()).toBe('FY-PENDING')
    expect(wrapper.find('tbody details').exists()).toBe(false)
    get.mockResolvedValue({ ...page, items: [], total: 0, totals: { orderCount: 0, itemQuantity: 0, amountsByCurrency: [] } })
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(wrapper.find('tbody .dispatch-stage').exists()).toBe(false)
  })

  it('puts products second, keeps multiple items in one order and copies only its order number', async () => {
    const copy = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } })
    const original = mockFopOrders.find(o => orders.matchesFopQueue(o, 'allocation'))!
    vi.spyOn(orders, 'getFopOrders').mockResolvedValueOnce({ source: 'mock', refreshedAt: '2026-10-24T05:30:00Z', departments: [], items: [{ ...original, shippingCountryCode: 'gb', items: [original.items[0]!, { ...original.items[0]!, sku: 'ANOTHER-SKU', name: 'Second product', variant: 'Blue / XL', quantity: 3 }] }], total: 1, page: 1, pageSize: 10, totals: { orderCount: 1, itemQuantity: 4, amountsByCurrency: [{ currency: 'USD', amount: original.amount! }] } })
    const { wrapper } = await setup()
    expect(wrapper.findAll('thead th').slice(0, 2).map(th => th.text())).toEqual(['订单编号', '商品图片 / 商品信息'])
    const row = wrapper.findAll('tbody tr').find(r => r.findAll('.product').length > 1)!
    expect(row.findAll('td')[1]!.findAll('.product').length).toBeGreaterThan(1)
    expect(row.findAll('.sku-item')).toHaveLength(0)
    const products = row.findAll('.product')
    expect(products[0]!.get('.product-sku').text()).toContain(original.items[0]!.sku)
    expect(products[1]!.get('.product-name').text()).toBe('Second product')
    expect(products[1]!.get('.product-sku').text()).toBe('SKU · ANOTHER-SKU')
    expect(products[1]!.find('.product-variant').exists()).toBe(false)
    expect(row.findAll('.quantity-item')).toHaveLength(0)
    expect(products[1]!.get('.product-quantity').text()).toBe('× 3')
    expect(row.findAll('td').every(cell => !!cell.attributes('data-label'))).toBe(true)
    const headers = wrapper.findAll('thead th').map(cell => cell.text())
    expect(headers.indexOf('订单金额')).toBe(headers.indexOf('Shopify 单号') + 1)
    expect(headers.indexOf('客户名称')).toBe(headers.indexOf('店铺') - 1)
    expect(headers).not.toContain('数量')
    expect(row.get('.country-code').text()).toBe('GB')
    const number = row.find('.order-cell strong').text()
    await row.get('button.copy-order').trigger('click'); await flushPromises()
    expect(copy).toHaveBeenCalledWith(number)
    expect(wrapper.text()).toContain('订单编号已复制')
    await row.get('button.copy-customer').trigger('click'); await flushPromises()
    expect(copy).toHaveBeenLastCalledWith(original.customerName)
    expect(wrapper.text()).toContain('客户名称已复制')
    expect(wrapper.get('.task-heading-description').text()).not.toBe('')
    expect(wrapper.find('.list-heading .info-tip-trigger').exists()).toBe(false)
    wrapper.unmount(); vi.unstubAllGlobals()
  })

  it('refreshes without clearing rows or an unsubmitted search, removes advanced orders and recovers the last page', async () => {
    const original = mockFopOrders.find(order => orders.matchesFopQueue(order, 'allocation'))!
    vi.spyOn(orders, 'getFopOrders').mockResolvedValueOnce({ source: 'mock', refreshedAt: '2026-10-24T05:30:00Z', departments: [{ id: 'd1', name: '业务一部' }], items: [original], total: 21, page: 2, pageSize: 20, totals: { orderCount: 21, itemQuantity: 21, amountsByCurrency: [{ currency: 'USD', amount: 210 }] } })
    const { wrapper, router } = await setup('?queue=allocation&page=2&pageSize=20&departmentId=d1')
    await wrapper.find('input[type=search]').setValue('not submitted')
    let finish!: (value: orders.FopQueuePage) => void
    const spy = vi.spyOn(orders, 'getFopOrders').mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const before = wrapper.find('tbody').text()
    await wrapper.get('button.refresh-orders').trigger('click')
    expect(wrapper.find('tbody').text()).toBe(before)
    expect((wrapper.get('input[type=search]').element as HTMLInputElement).value).toBe('not submitted')
    finish({ source: 'mock', items: [], departments: [{ id: 'd1', name: '业务一部' }], total: 1, totals: { orderCount: 1, itemQuantity: 2, amountsByCurrency: [{ currency: 'USD', amount: 10 }] }, page: 2, pageSize: 20, refreshedAt: '2026-10-24T05:30:00Z' })
    await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ page: '1', departmentId: 'd1' })
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, departmentId: 'd1' }), expect.any(AbortSignal))
    expect((wrapper.get('input[type=search]').element as HTMLInputElement).value).toBe('not submitted')
    wrapper.unmount()
  })

  it('never polls or queries on focus, visibility or reconnection; manual refresh still works', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const spy = vi.spyOn(orders, 'getFopOrders')
    const { wrapper } = await setup()
    const baseline = spy.mock.calls.length
    await vi.advanceTimersByTimeAsync(300_000)
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(baseline)
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(spy).toHaveBeenCalledTimes(baseline + 1)
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(spy).toHaveBeenCalledTimes(baseline + 1)
  })

  it('sends the department filter to the API, resets pagination and preserves search and browser history', async () => {
    const { wrapper, router } = await setup('?queue=allocation&page=2&pageSize=20&search=DEMO')
    const select = () => wrapper.get('select[aria-label="业务部门"]')
    expect(select().findAll('option').map(o => o.text())).toEqual(['营销中心', '业务一部', '业务二部'])
    await select().setValue('d2'); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ departmentId: 'd2', page: '1', search: 'DEMO' })
    expect(api.get).toHaveBeenLastCalledWith('/autoflow/integrations/fop/fulfillment-orders', { params: expect.objectContaining({ departmentId: 'd2', page: 1, search: 'DEMO' }), signal: expect.any(AbortSignal) })
    await wrapper.find('input[type=search]').setValue('another')
    await wrapper.find('form').trigger('submit'); await flushPromises()
    expect(router.currentRoute.value.query.departmentId).toBe('d2')
    expect(wrapper.get('th[aria-sort="descending"]').text()).toContain('客户付款时间')
    await router.push('/workbench/allocation?queue=allocation&departmentId=d1&page=2'); await flushPromises()
    expect((select().element as HTMLSelectElement).value).toBe('d1')
    await select().setValue(''); await flushPromises()
    expect(router.currentRoute.value.query.departmentId).toBeUndefined()
    expect(router.currentRoute.value.query.page).toBe('1')
    wrapper.unmount()
  })

  it('toggles payment sorting before pagination and preserves it on refresh and filtering', async () => {
    const { wrapper, router } = await setup('?queue=allocation&page=2&pageSize=20&departmentId=d1&search=DEMO')
    expect(wrapper.get('thead button[aria-label^="客户付款时间："]').element.closest('th')?.getAttribute('aria-sort')).toBe('descending')
    await wrapper.get('button.sort-payment').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ paidAtOrder: 'asc', page: '1', departmentId: 'd1', search: 'DEMO' })
    expect(wrapper.get('th[aria-sort]').attributes('aria-sort')).toBe('ascending')
    expect(api.get).toHaveBeenLastCalledWith('/autoflow/integrations/fop/fulfillment-orders', { params: expect.objectContaining({ paidAtOrder: 'asc', page: 1 }), signal: expect.any(AbortSignal) })
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith('/autoflow/integrations/fop/fulfillment-orders', { params: expect.objectContaining({ paidAtOrder: 'asc' }), signal: expect.any(AbortSignal) })
    expect(wrapper.get('select[aria-label="业务部门"]').text()).not.toContain('物流管理')
    await wrapper.get('select[aria-label="业务部门"]').setValue('d2'); await flushPromises()
    expect(router.currentRoute.value.query.paidAtOrder).toBe('asc')
    await wrapper.get('button.sort-payment').trigger('click'); await flushPromises()
    expect(wrapper.get('th[aria-sort]').attributes('aria-sort')).toBe('descending')
    expect(api.get).toHaveBeenLastCalledWith('/autoflow/integrations/fop/fulfillment-orders', { params: expect.objectContaining({ paidAtOrder: 'desc' }), signal: expect.any(AbortSignal) })
    await router.push('/workbench/allocation?queue=allocation&paidAtOrder=invalid'); await flushPromises()
    expect(wrapper.find('tbody tr.order-record').exists()).toBe(false)
    expect(wrapper.get('[role=alert]').text()).toContain('排序')
  })

  it.each([
    ['allocation', 'allocation', '发运单状态', 'dispatchDocumentStatus'],
    ['allocation', 'allocation_review', '发运单状态', 'dispatchDocumentStatus'],
    ['dispatch', 'dispatch', '履约状态', 'dispatchDocumentStatus'],
    ['warehouse', 'shipping', '出库状态', 'outboundStatus'],
  ])('sorts %s/%s %s and retains filters across refresh', async (role, queue, label, field) => {
    const { wrapper, router } = await setup(`?queue=${queue}&departmentId=d1&search=DEMO`, role)
    const firstHeading = wrapper.get('thead th')
    expect(firstHeading.text()).toBe('订单编号')
    expect(firstHeading.find('button').exists()).toBe(false)
    expect(firstHeading.attributes('aria-sort')).toBeUndefined()
    const button = () => queue === 'shipping' ? wrapper.get('.compact-status-sort') : wrapper.get(`thead button[aria-label^="${label}："]`)
    await button().trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ sortBy: field, sortOrder: 'asc', page: '1', departmentId: 'd1', search: 'DEMO' })
    if (queue !== 'shipping') expect(button().element.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
    expect(wrapper.get('button.sort-payment').element.closest('th')?.getAttribute('aria-sort')).toBe('none')
    expect(wrapper.get('.compact-status-sort').attributes('aria-label')).toContain('当前升序')
    await wrapper.get('.compact-status-sort').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query.sortOrder).toBe('desc')
    if (queue !== 'shipping') expect(button().element.closest('th')?.getAttribute('aria-sort')).toBe('descending')
    await wrapper.get('button.refresh-orders').trigger('click'); await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith('/autoflow/integrations/fop/fulfillment-orders', { params: expect.objectContaining({ sortBy: field, sortOrder: 'desc', departmentId: 'd1', search: 'DEMO' }), signal: expect.any(AbortSignal) })
    if (queue === 'shipping') {
      expect(wrapper.find('select[aria-label="配货单状态"]').exists()).toBe(false)
    }
    await wrapper.get('button.sort-payment').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query.sortBy).toBe('paidAt')
    expect(router.currentRoute.value.query.sortOrder).toBe('asc')
    expect(wrapper.get('button.sort-payment').element.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
    await router.push(`/workbench/${role}?queue=${queue}&sortBy=invalid`); await flushPromises()
    expect(wrapper.find('tbody tr.order-record').exists()).toBe(false)
    expect(wrapper.get('[role=alert]').text()).toContain('排序')
  })

  it('keeps an unavailable department selected rather than silently querying all departments', async () => {
    const { wrapper, router } = await setup('?queue=allocation&departmentId=unknown')
    expect((wrapper.get('select[aria-label="业务部门"]').element as HTMLSelectElement).value).toBe('unknown')
    expect(router.currentRoute.value.query.departmentId).toBe('unknown')
    expect(api.get).toHaveBeenLastCalledWith('/autoflow/integrations/fop/fulfillment-orders', { params: expect.objectContaining({ departmentId: 'unknown' }), signal: expect.any(AbortSignal) })
    wrapper.unmount()
  })

  it('shows server totals for all pages, separates currencies and keeps zero totals visible', async () => {
    const spy = vi.spyOn(orders, 'getFopOrders').mockResolvedValueOnce({
      refreshedAt: '2026-10-24T05:30:00Z', source: 'mock', total: 123, page: 1, pageSize: 10, departments: [],
      items: mockFopOrders.filter(o => orders.matchesFopQueue(o, 'allocation')).slice(0, 1),
      totals: { orderCount: 123, itemQuantity: 456, amountsByCurrency: [{ currency: 'USD', amount: 100.2 }, { currency: 'EUR', amount: 9.8 }] },
    })
    const { wrapper, router } = await setup()
    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.find('tfoot th').text()).toContain('123 笔订单')
    expect(wrapper.find('tfoot .quantity-total').text()).toBe('456 件')
    const headerCells = wrapper.findAll('thead th')
    const totalCells = wrapper.findAll('tfoot th, tfoot td')
    const quantityCell = totalCells.findIndex(cell => cell.classes().includes('quantity-total'))
    expect(totalCells.slice(0, quantityCell).reduce((sum, cell) => sum + Number(cell.attributes('colspan') || 1), 0)).toBe(headerCells.findIndex(cell => cell.text() === '商品图片 / 商品信息'))
    expect(totalCells.reduce((sum, cell) => sum + Number(cell.attributes('colspan') || 1), 0)).toBe(headerCells.length)
    expect(wrapper.findAll('.order-currency-total').map(cell => cell.text())).toEqual(['$100.20', '€9.80'])
    spy.mockResolvedValueOnce({ refreshedAt: '2026-10-24T05:30:00Z', source: 'mock', total: 0, page: 1, pageSize: 10, items: [], departments: [], totals: { orderCount: 0, itemQuantity: 0, amountsByCurrency: [] } })
    await router.push('/workbench/allocation?queue=allocation&search=empty'); await flushPromises()
    expect(Number(wrapper.get('tbody tr td').attributes('colspan'))).toBe(wrapper.findAll('thead th').length)
    expect(wrapper.find('tfoot').text()).toContain('0 笔订单')
    expect(wrapper.find('tfoot').text()).toContain('$0.00')
    wrapper.unmount(); spy.mockRestore()
  })
  it('shows the required fields and only the selected business status, retaining its queue while searching', async () => {
    const { wrapper, router } = await setup()
    expect(wrapper.find('h2').text()).toContain('未齐套')
    const headers = wrapper.find('thead').text()
    for (const label of ['订单编号', 'Shopify 单号', '客户名称', '商品', '发运单状态']) expect(headers).toContain(label)
    expect(headers).toContain('发运单状态')
    for (const label of ['支付状态', '审核状态', '发运状态', '发货状态']) expect(wrapper.findAll('thead th').map(th => th.text())).not.toContain(label)
    expect(wrapper.findAll('tbody tr')).toHaveLength(6)
    expect((wrapper.get('select[aria-label="每页条数"]').element as HTMLSelectElement).value).toBe('100')
    expect(api.get).toHaveBeenLastCalledWith('/autoflow/integrations/fop/fulfillment-orders', { params: expect.objectContaining({ page: 1, pageSize: 100 }), signal: expect.any(AbortSignal) })
    expect(wrapper.findAll('tbody img').length).toBeGreaterThan(0)
    expect(wrapper.find('thead').text()).not.toContain('配货状态')
    expect(wrapper.find('tbody').text()).not.toContain('未齐套，未配货')
    expect(wrapper.find('tbody').text()).not.toContain('已齐套未审核')
    await wrapper.find('input[type=search]').setValue('TO261015036100')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value.query.queue).toBe('allocation')
    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.find('tbody').text()).toContain('TO261015036100')
    await router.push('/workbench/dispatch?queue=dispatch')
    await flushPromises()
    expect(wrapper.find('thead').text()).not.toContain('Shopify 履约状态')
    expect(wrapper.find('thead').text()).not.toContain('配货单状态')
    // Paid, unsynced orders may belong to both allocation and pending fulfillment.
    expect(wrapper.find('tbody').text()).toContain('TO261015036100')
    await router.push('/workbench/warehouse?queue=shipping'); await flushPromises()
    const warehouseHeaders = wrapper.findAll('thead th').map(th => th.text())
    expect(warehouseHeaders).not.toContain('出库状态')
    expect(warehouseHeaders).not.toContain('出库进度')
    expect(warehouseHeaders).not.toContain('支付状态')
    expect(wrapper.findAll('tfoot th, tfoot td').reduce((sum, cell) => sum + Number(cell.attributes('colspan') || 1), 0)).toBe(warehouseHeaders.length)
    for (const row of wrapper.findAll('tbody tr')) {
      expect(row.findAll('td')).toHaveLength(warehouseHeaders.length)
      expect(row.get('.order-identity .identity-outbound-status').text()).toBe('待出库')
    }
    expect(wrapper.find('tbody').text()).not.toContain('已齐套未审核')
    expect(wrapper.find('thead').text()).not.toContain('配货单状态')
    expect(wrapper.find('tbody').text()).not.toContain('待配货审核')
    wrapper.unmount()
  })

  it('keeps readiness and audit facts independent, with aligned rows and totals in both allocation tabs', async () => {
    const base = mockFopOrders.find(o => orders.matchesFopQueue(o, 'allocation'))!
    const spy = vi.spyOn(orders, 'getFopOrders').mockImplementation(async query => ({
      source: 'mock', refreshedAt: new Date().toISOString(), departments: [], page: 1, pageSize: 50, total: 2,
      totals: { orderCount: 2, itemQuantity: 2, amountsByCurrency: [{ currency: 'USD', amount: 30 }] },
      items: [0, 1].map(i => ({ ...base, id: `split-${i}`, fulfillmentProgress: { ...base.fulfillmentProgress, stockReadiness: query.queue === 'allocation' ? 'incomplete' : 'ready', allocationReview: 'pending' } })),
    }))
    const { wrapper, router } = await setup()
    for (const queue of ['allocation', 'allocation_review']) {
      await router.push(`/workbench/allocation?queue=${queue}`); await flushPromises()
      const headers = wrapper.findAll('thead th').map(th => th.text())
      expect(headers.slice(headers.indexOf('发运单编号'), headers.indexOf('发运单编号') + 4)).toEqual(['发运单编号', '发运单状态', '客户名称', '店铺'])
      expect(wrapper.find('details').exists()).toBe(false)
      expect(headers).toContain('Customer')
      expect(headers).not.toContain('本地 SKU / 规格')
      const rows = wrapper.findAll('tbody tr')
      rows.forEach(row => {
        const cells = row.findAll('td')
        expect(cells).toHaveLength(headers.length)
        expect(headers).not.toContain('配货状态')
        expect(headers).not.toContain('配货单状态')
      })
      expect(wrapper.findAll('tfoot tr').at(-1)!.findAll('th,td').reduce((sum, cell) => sum + Number(cell.attributes('colspan') || 1), 0)).toBe(headers.length)
    }
    wrapper.unmount(); spy.mockRestore()
  })

  it('keeps legacy pending-review warehouse links empty and offers an explicit reset', async () => {
    const { wrapper, router } = await setup('?queue=shipping&departmentId=d1&warehouseStage=pending_review', 'warehouse')
    expect(wrapper.find('select[aria-label="配货单状态"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('已齐套未审核已归入配货工作台')
    expect(wrapper.find('tbody').text()).toContain('暂无符合条件的订单')
    await wrapper.get('.read-only-note button').trigger('click'); await flushPromises()
    expect(router.currentRoute.value.query.warehouseStage).toBeUndefined()
    expect(wrapper.find('thead').text()).not.toContain('配货单状态')
    await router.push('/workbench/warehouse?queue=shipping&warehouseStage=bad'); await flushPromises()
    expect(wrapper.get('[role=alert]').text()).toContain('配货单状态筛选无效')
  })

  it('shows an empty state and rejects unsupported queue links', async () => {
    const { wrapper, router } = await setup('?queue=allocation&search=no-such-order')
    expect(wrapper.text()).toContain('暂无符合条件的订单')
    await router.push('/workbench/allocation?queue=unknown')
    await flushPromises()
    expect(wrapper.find('[role=alert]').text()).toContain('无效的清单类型')
    expect(wrapper.find('tbody tr.order-record').exists()).toBe(false)
    wrapper.unmount()
  })

  it('removes prior records when refreshed permissions reject access', async () => {
    const { wrapper } = await setup()
    expect(wrapper.find('tbody').exists()).toBe(true)
    const spy = vi.spyOn(orders, 'getFopOrders').mockRejectedValueOnce({ code: 'fop_binding_required' })
    await wrapper.find('button.refresh-orders').trigger('click')
    await flushPromises()
    expect(wrapper.find('tbody tr.order-record').exists()).toBe(false)
    expect(wrapper.find('[role=alert]').text()).toContain('业务数据暂不可查看')
    wrapper.unmount()
    spy.mockRestore()
  })

  it('discards a slow previous queue response after navigation', async () => {
    const real = orders.getFopOrders
    let resolve!: (value: orders.FopQueuePage) => void
    const spy = vi.spyOn(orders, 'getFopOrders').mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const { wrapper, router } = await setup()
    await router.push('/workbench/dispatch?queue=dispatch')
    await flushPromises()
    const stale = await real({ queue: 'allocation', page: 1, pageSize: 10 })
    resolve({ ...stale, items: stale.items.map(row => ({ ...row, orderNumber: 'STALE-ALLOCATION-RESPONSE' })) })
    await flushPromises()
    expect(wrapper.find('h2').text()).toContain('待履约')
    expect(wrapper.find('tbody').text()).not.toContain('STALE-ALLOCATION-RESPONSE')
    wrapper.unmount()
    spy.mockRestore()
  })
})


it.each([['unpaid', 'sales'], ['review', 'sales'], ['exceptions', 'sales'], ['dispatch', 'dispatch'], ['procurement', 'procurement'], ['procurement_shipping', 'procurement'], ['allocation', 'allocation'], ['allocation_review', 'allocation'], ['shipping', 'warehouse']])('shows the account department on %s without changing query scope', async (queue, role) => {
  useWorkbenchAccess().access.value = { roles: [], isAdmin: false, businessRole: 'salesperson', businessDepartment: { id: 'd1', name: '业务一部' } }
  vi.spyOn(orders, 'getFopOrders').mockResolvedValue({ source: 'mock', items: [], total: 0, page: 1, pageSize: 50, departments: [], refreshedAt: '', totals: { orderCount: 0, itemQuantity: 0, amountsByCurrency: [] } })
  try {
    const { wrapper, router } = await setup(`?queue=${queue}`, role)
    expect(wrapper.get('select[aria-label="业务部门"] option[value=""]').text()).toBe('业务一部')
    expect(router.currentRoute.value.query.departmentId).toBeUndefined()
    expect(orders.getFopOrders).toHaveBeenLastCalledWith(expect.objectContaining({ departmentId: undefined }), expect.any(AbortSignal))
  } finally { mounted.splice(0).forEach(wrapper => wrapper.unmount()); vi.restoreAllMocks(); clearWorkbenchAccess() }
})

it('cancels the previous fulfillment read when filters change and on unmount', async () => {
  const { wrapper, router } = await setup('?queue=review', 'sales')
  const first = vi.mocked(api.get).mock.calls.at(-1)![1]?.signal
  expect(first).toBeInstanceOf(AbortSignal)
  await router.replace('/workbench/sales?queue=review&shippingCountryCode=GB'); await flushPromises()
  expect(first!.aborted).toBe(true)
  const latest = vi.mocked(api.get).mock.calls.at(-1)![1]!.signal!
  wrapper.unmount()
  expect(latest.aborted).toBe(true)
})
it('collapses loaded fulfillment source lines without new requests and leaves selection independent', async () => {
 const row={...mockFopOrders[0]!,paymentStatus:'paid',reviewStatus:'pending',cancelled:false,items:[1,2,3].map(i=>({...mockFopOrders[0]!.items[0]!,name:`Fulfillment line ${i}`}))} as orders.FopOrder
 const query=vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:3,amountsByCurrency:[]}})
 const {wrapper}=await setup('?queue=review','sales')
 expect(wrapper.findAll('.product')).toHaveLength(1)
 await wrapper.get('tbody input[type=checkbox]').setValue(true)
 expect(wrapper.findAll('.product')).toHaveLength(1)
 await wrapper.get('.product-lines-toggle').trigger('click')
 expect(wrapper.findAll('.product')).toHaveLength(3)
 expect(wrapper.get('[data-testid=toggle-all-products]').text()).toContain('全部收起')
 await wrapper.get('[data-testid=toggle-all-products]').trigger('click')
 expect(wrapper.findAll('.product')).toHaveLength(1)
 expect(wrapper.get('[data-testid=toggle-all-products]').text()).toContain('全部展开')
 await wrapper.get('[data-testid=toggle-all-products]').trigger('click')
 expect(wrapper.findAll('.product')).toHaveLength(3)

 expect(wrapper.get('tbody input[type=checkbox]').element).toHaveProperty('checked',true)
 expect(query).toHaveBeenCalledTimes(1)
})
it('does not repeat payment, purchase or source shipment statuses in pending sales review',async()=>{
 const row={...mockFopOrders[0]!,paymentStatus:'paid',reviewStatus:'pending',cancelled:false,
  businessStatus:{version:1,order:'paid',purchase:'unpurchased',outbound:'pending',sourceShipment:'unknown',missingFields:[]},
  items:[{...mockFopOrders[0]!.items[0]!,purchaseState:'unpurchased'}]} as orders.FopOrder
 const get=vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[],complete:false}})
 const {wrapper}=await setup('?queue=review','sales')
 expect(get).toHaveBeenCalledWith(expect.objectContaining({queue:'review'}),expect.any(AbortSignal))
 expect(wrapper.get('tbody').text()).toContain(row.orderNumber)
 expect(wrapper.get('td.shopify-cell').text()).toContain(row.shopifyOrderNumber)
 expect(wrapper.get('.product-details').text()).toContain(row.items[0]!.name)
 expect(wrapper.find('.business-status-summary').exists()).toBe(false)
 expect(wrapper.find('.product-purchase-status').exists()).toBe(false)
 expect(wrapper.find('.source-shipment-status').exists()).toBe(false)
 expect(wrapper.get('tbody').text()).not.toMatch(/已支付|未采购|待确认/)
 expect(wrapper.find('[data-testid="open-approval"]').exists()).toBe(true)
})
it.each([
 ['unpaid','sales'], ['review','sales'], ['exceptions','sales'],
 ['dispatch','dispatch'], ['procurement','procurement'], ['procurement_shipping','procurement'],
 ['allocation','allocation'], ['allocation_review','allocation'], ['shipping','warehouse'],
] as const)('does not repeat native purchase labels in product cells in %s / %s',async(queue,role)=>{
 const base=mockFopOrders.find(order=>orders.matchesFopQueue(order,queue))!
 expect(base).toBeDefined()
 const row:orders.FopOrder={...base,
  businessStatus:{version:1,order:queue==='unpaid'?'unpaid':'paid',purchase:'partial_purchased',outbound:'pending',sourceShipment:queue==='dispatch'?'unfulfilled':'unknown',missingFields:[]},
  items:base.items.map(item=>({...item,purchaseState:'unpurchased'}))}
 vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[],complete:false}})
 const {wrapper}=await setup(`?queue=${queue}`,role)
 expect(wrapper.get('td.order-cell').text()).toContain(row.orderNumber)
 expect(wrapper.get('td.shopify-cell').text()).toContain(row.shopifyOrderNumber)
 for(const cell of wrapper.findAll(role==='procurement'?'td.order-cell, td.shopify-cell':'td.order-cell, td.product-cell, td.shopify-cell')) {
  expect(cell.text()).not.toMatch(/已支付|待支付|采购：|未采购|部分采购|待确认/)
 }
 expect(wrapper.find('.business-status-summary').exists()).toBe(false)
 expect(wrapper.find('.product-purchase-status').exists()).toBe(false)
 if(role==='procurement') {
  expect(wrapper.get('td.product-cell').text()).not.toMatch(/已支付|待支付|采购：|部分采购|待确认/)
 }
 expect(wrapper.find('.source-shipment-status').exists()).toBe(false)
 if(queue==='procurement' || queue==='procurement_shipping') expect(wrapper.findComponent({name:queue==='procurement'?'ProcurementStatus':'SupplierShipmentStatus'}).exists()).toBe(true)
 if(queue==='dispatch' || queue==='allocation' || queue==='allocation_review') expect(wrapper.findComponent({name:'DispatchStatus'}).exists()).toBe(true)
})
it('preserves native order purchase and source statuses while removing the old product status on completed sales rows',async()=>{
 const row={...mockFopOrders[0]!,reviewStatus:'approved' as const,sourcePurchaseStatus:'1' as const,businessStatus:{version:1,order:'processing',purchase:'partial_received',outbound:'unknown',sourceShipment:'manual',missingFields:['lineOutboundStatus']},items:[{...mockFopOrders[0]!.items[0]!,purchaseState:'received'}]}
 vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[],complete:false}})
 const {wrapper}=await setup('?queue=completed','sales')
 expect(wrapper.get('.business-status-summary').text()).toContain('处理中')
 expect(wrapper.get('.business-status-summary').findAll('span').map(span => span.text())).toEqual(['处理中', '部分采购'])
 expect(wrapper.find('.product-purchase-status').exists()).toBe(false)
 expect(wrapper.get('.source-shipment-status').text()).toBe('手工订单')
})
it.each([
 ['0',null,'unknown','未采购'],
 ['2','采购中','partial_received','采购中'],
 [null,null,'purchased',''],
] as const)('approved sales uses purchase header %s even when line aggregation differs',async(sourcePurchaseStatus,sourcePurchaseStatusName,purchase,label)=>{
 const row={...mockFopOrders[0]!,reviewStatus:'approved' as const,sourcePurchaseStatus,sourcePurchaseStatusName,businessStatus:{version:1,order:'paid',purchase,outbound:'unknown',sourceShipment:'unknown',missingFields:[]}}
 vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[],complete:false}})
 const {wrapper}=await setup('?queue=completed','sales')
 expect(wrapper.get('.order-cell .business-status-summary').findAll('span').map(span => span.text())).toEqual(['已支付', label])
})
it.each([['3','已入库'],['1','采购中'],[null,'']] as const)('completed dispatch uses native purchase header %s without redundant fulfilled label',async(sourcePurchaseStatus,label)=>{
 const row={...mockFopOrders[0]!,reviewStatus:'approved' as const,logisticsInfo: [{ carrierName: null, packageTrackingNumber:'TRACK'}],sourcePurchaseStatus,sourcePurchaseStatusName:sourcePurchaseStatus==='1'?'采购中':null,businessStatus:{version:1,order:'fulfilled',purchase:'unknown',outbound:'completed',sourceShipment:'fulfilled',missingFields:[]}}
 vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[],complete:false}})
 const {wrapper}=await setup('?queue=completed','dispatch')
 expect(wrapper.get('.order-cell .business-status-summary').text()).toBe(label)
 expect(wrapper.get('.order-cell').text()).not.toContain('已履约')
})

it('shows a Shopify sync failure as dispatch exception with the supplied recovery reason',async()=>{
 const row={...mockFopOrders[0]!,reviewStatus:'approved' as const,businessStatus:{version:1,order:'paid',purchase:'unknown',outbound:'pending',sourceShipment:'unfulfilled',missingFields:[]},exception:{type:'dispatch_exception' as const,reason:'Shopify跟踪号同步失败，请重新同步',hours:null},dispatchDocuments:[{id:'d',number:'FY-FAILED',status:'approved' as const,deliveryStatus:'SYNC_FAILED',trackingNumbers:[{type:'full' as const,number:'TRACK'}]}]}
 vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[],complete:false}})
 const {wrapper}=await setup('?queue=exceptions&taskStatus=dispatch_exception','sales')
 expect(wrapper.get('tbody').text()).toContain('履约异常')
 expect(wrapper.get('tbody').text()).toContain('Shopify跟踪号同步失败')
})
it.each([['unpaid','sales'],['review','sales'],['completed','sales'],['dispatch','dispatch'],['completed','dispatch'],['procurement','procurement'],['allocation','allocation'],['allocation_review','allocation'],['shipping','warehouse']] as const)('automatically reloads %s / %s with the warehouse and resets its page',async(queue,role)=>{
 const get=vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[],total:0,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:0,itemQuantity:0,amountsByCurrency:[],complete:true}})
 const {wrapper,router}=await setup(`?queue=${queue}`,role)
 const select=wrapper.get('[aria-label="发货仓库"]')
 expect(select.text()).toContain('HangZhou');expect(select.text()).toContain('ShenZhen')
 await select.setValue('SZ');await flushPromises()
 expect(get.mock.lastCall?.[0]).toMatchObject({warehouseCode:'SZ',page:1})
 expect(router.currentRoute.value.query.warehouseCode).toBe('SZ')
 await select.setValue('HZ');await flushPromises()
 expect(get.mock.lastCall?.[0]).toMatchObject({warehouseCode:'HZ',page:1})
})

it('renders missing fulfilled tracking in dispatch exceptions with its reason',async()=>{
 const row={...mockFopOrders[0]!,reviewStatus:'approved' as const,businessStatus:{version:1,order:'fulfilled',purchase:'unknown',outbound:'completed',sourceShipment:'fulfilled',missingFields:[]},logisticsInfo: [{ carrierName: null, packageTrackingNumber:null}],exception:{type:'dispatch_exception' as const,reason:'已履约订单缺少物流跟踪号',hours:null}}
 vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[],complete:false}})
 const {wrapper}=await setup('?queue=exceptions&taskStatus=dispatch_exception','sales')
 expect(wrapper.get('tbody').text()).toContain('履约异常')
 expect(wrapper.get('tbody').text()).toContain('已履约订单缺少物流跟踪号')
})

it('shows the verified manual-order label in the Shopify column without a fake number copy action',async()=>{
 const row={...mockFopOrders[0]!,reviewStatus:'approved' as const,shopifyOrderNumber:'手工订单',sourceOrderNumberIsManual:true,businessStatus:{version:1,order:'processing',purchase:'unknown',outbound:'unknown',sourceShipment:'unknown',missingFields:[]}}
 vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[],complete:false}})
 const {wrapper}=await setup('?queue=completed','sales')
 const cell=wrapper.get('tbody .shopify-cell');expect(cell.text()).toContain('手工订单');expect(cell.find('button').exists()).toBe(false);expect(cell.get('.source-shipment-status').text()).toBe('待确认')
})

it('shows a stock exception in the existing order table with stock identity and no recipient', async()=>{
 const row={...mockFopOrders[0]!,id:'stock:123',documentKind:'stock_order',sourceDocumentId:'123',orderNumber:'IO20261109000006',shopifyOrderNumber:'备货订单',shippingCountryCode:null,shippingRecipient:null,customerName:'Stock Customer',warehouse:'HangZhou',paidAt:null,exception:{type:'logistics_exception',reason:'已支付，收款状态为空',hours:null}} as orders.FopOrder
 vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[]}})
 const {wrapper}=await setup('?queue=exceptions&taskStatus=logistics_exception','sales')
 const record=wrapper.get('tr.order-record')
 expect(record.get('.order-cell').text()).toContain('IO20261109000006')
 expect(record.get('.shopify-cell').text()).toBe('备货订单')
 expect(record.get('[data-label="Customer"]').text()).toBe('---')
 expect(record.find('.recipient-name').exists()).toBe(false)
 expect(record.text()).toContain('Stock Customer')
 expect(record.text()).toContain('已支付，收款状态为空')
 const statusBadge=record.get('[data-label="异常类型"] [data-exception-type="logistics_exception"]')
 expect(statusBadge.attributes('style')).toBe(record.get('.order-exception-label [data-exception-type="logistics_exception"]').attributes('style'))
})

it.each(['sales','dispatch','procurement','allocation','warehouse'] as const)('shows an exception type below the normal %s order number',async role=>{
 const queue=({sales:'review',dispatch:'dispatch',procurement:'procurement',allocation:'allocation_review',warehouse:'shipping'} as const)[role]
 const row={...mockFopOrders.find(o=>orders.matchesFopQueue(o,queue))!,exception:{type:'outbound_exception',reason:'部分出库无法核实',hours:null}} as orders.FopOrder
 vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:50,departments:[],refreshedAt:'',totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[]}})
 const {wrapper}=await setup('?queue='+queue,role)
 const badge=wrapper.get('tbody .order-cell .order-exception-label')
 expect(badge.text()).toBe('出库异常')
 expect(badge.find('[data-exception-type="outbound_exception"]').exists()).toBe(true)
})

it('uses the source purchase title consistently in procurement status and order summary',async()=>{
 const row={...mockFopOrders[0]!,reviewStatus:'approved' as const,paymentStatus:'paid' as const,cancelled:false,sourcePurchaseStatus:'1' as const,sourcePurchaseStatusName:'采购中',nativeProcurementCaptured:true,procurementStage:'shipped',dataQuality:{mode:'collected',readOnly:true,missingFields:[],reasons:[]},businessStatus:{version:1,order:'paid',purchase:'partial_purchased',outbound:'pending',sourceShipment:'unfulfilled',missingFields:[]}}
 vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items:[row],total:1,page:1,pageSize:100,departments:[],refreshedAt:'',replica:{dataMode:'collected',readMode:'local',complete:false},dataAvailability:{mode:'collected',complete:false},totals:{orderCount:1,itemQuantity:1,amountsByCurrency:[],complete:false}} as unknown as orders.FopQueuePage)
 const {wrapper}=await setup('?queue=completed','procurement')
 expect(wrapper.get('td[data-label="采购状态"]').text()).toBe('采购中')
 expect(wrapper.get('.business-status-summary').text()).toContain('采购中')
})

it('exposes transient local query recovery through the registered list heading',async()=>{
 const get=vi.spyOn(orders,'getFopOrders').mockReset().mockRejectedValueOnce({statusCode:409,message:'Local permission or batch changed; reload'}).mockResolvedValue({source:'fop',items:[],total:0,page:1,pageSize:100,departments:[],refreshedAt:'',totals:{orderCount:0,itemQuantity:0,amountsByCurrency:[],complete:true}})
 const {wrapper}=await setup('?queue=completed','procurement')
 const heading=wrapper.findComponent({name:'WorkbenchTaskHeading'})
 expect(heading.props('retryAfterMs')).toBe(5000)
 expect(wrapper.text()).toContain('本地数据正在更新')
 heading.vm.$emit('replica-synced');await flushPromises()
 expect(get).toHaveBeenCalledTimes(2)
 expect(heading.props('retryAfterMs')).toBeUndefined()
 expect(wrapper.text()).not.toContain('本地数据正在更新')
})

it('keeps a loaded list visible on sync conflict but clears it if permission is revoked',async()=>{
 const items=mockFopOrders.filter(order=>orders.matchesFopQueue(order,'allocation'))
 const get=vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items,total:items.length,page:1,pageSize:100,departments:[]} as unknown as orders.FopQueuePage)
 const {wrapper}=await setup('?queue=allocation','allocation')
 const rows=wrapper.findAll('tbody tr.order-record');expect(rows.length).toBeGreaterThan(0)
 const content=rows[0]!.text()
 get.mockRejectedValueOnce({statusCode:409})
 wrapper.findComponent(WorkbenchTaskHeading).vm.$emit('replica-synced');await flushPromises()
 expect(wrapper.findAll('tbody tr.order-record')[0]!.text()).toBe(content)
 expect(wrapper.text()).toContain('当前保留上次成功查询结果')
 get.mockRejectedValueOnce({statusCode:403})
 wrapper.findComponent(WorkbenchTaskHeading).vm.$emit('replica-synced');await flushPromises()
 expect(wrapper.findAll('tbody tr.order-record')).toHaveLength(0)
})
it('queries identical first-page filters in place without remounting through navigation',async()=>{
 const items=mockFopOrders.filter(order=>orders.matchesFopQueue(order,'allocation'))
 const get=vi.spyOn(orders,'getFopOrders').mockResolvedValue({source:'fop',items,total:items.length,page:1,pageSize:100,departments:[]} as unknown as orders.FopQueuePage)
 const {wrapper,router}=await setup('?queue=allocation','allocation')
 const before=router.currentRoute.value.fullPath
 get.mockRejectedValueOnce({statusCode:503})
 const form=wrapper.get('form');await form.trigger('submit');await flushPromises()
 expect(router.currentRoute.value.fullPath).toBe(before)
 expect(wrapper.findAll('tbody tr.order-record')).toHaveLength(items.length)
 expect(get.mock.calls.at(-1)?.[0]).toMatchObject({refresh:true,page:1})
})
