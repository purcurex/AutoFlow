vi.mock('@/api/workbench-replica', () => ({ getWorkbenchQueryVersion: vi.fn().mockResolvedValue({available:false,pollAfterMs:5000}), getWorkbenchReplicaStatus: vi.fn().mockResolvedValue({ readMode: 'live' }), requestWorkbenchReplicaSync: vi.fn(), getWorkbenchReplicaJob: vi.fn() }))
import { useWorkbenchAccess, clearWorkbenchAccess } from '@/composables/useWorkbenchAccess'
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { beforeEach, expect, it, vi } from 'vitest'
import StockOrdersView from '@/views/autoflow/StockOrdersView.vue'
import api from '@/api/index'
import { invalidateSession } from '@/utils/session'

async function exportNow(wrapper: Pick<VueWrapper, 'get'>) {
  await wrapper.get('[data-testid="export-orders"]').trigger('click'); await flushPromises()
}
vi.mock('@/api/index', () => ({ default: { get: vi.fn(), post: vi.fn() } }))
const row = { id: 's1', stockNumber: 'BH261028000001', stockType: 'full_payment', items: [{ sku: 'SKU-1', name: 'Lamp', imageUrl: null, variant: 'White', quantity: 20 }], amount: 100, currency: 'USD', paidAt: '2026-10-01T01:00:00Z', customerId: 'c1', customerCode: 'C1', customerName: 'Customer One', storeName: 'Shop One', owner: { id: 'e1', name: 'Alice' }, department: { id: 'd1', name: '业务一部' }, warehouse: '杭州仓', warehouseCode: 'HZ', purchaseStatus: 'received' }
const response = { source: 'mock', refreshedAt: '2026-10-28T00:00:00Z', items: [row], total: 1, page: 1, pageSize: 100, departments: [row.department], totals: { orderCount: 1, itemQuantity: 20, amounts: [{ currency: 'USD', amount: 100 }] } }
it('queries the latest local rows when submitting unchanged search filters', async () => {
  vi.mocked(api.get).mockResolvedValue(response)
  const { wrapper } = await setup()
  vi.mocked(api.get).mockResolvedValue({ ...response, items: [{ ...row, stockNumber: 'UPDATED-STOCK-ORDER' }] })
  await wrapper.get('form').trigger('submit'); await flushPromises()
  expect(wrapper.text()).toContain('UPDATED-STOCK-ORDER')
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('/stock-orders'), expect.objectContaining({ params: expect.objectContaining({ refresh: true }) }))
  wrapper.unmount()
})
it.each([false,true])('renders original stock names and empty purchase as unpurchased (procurement=%s)',async procurement=>{
 vi.mocked(api.get).mockResolvedValue({...response,items:[
  {...row,id:'native',orderStatus:'paid',orderStatusName:'已支付',purchaseStatus:'in_progress',purchaseStatusName:'采购中'},
  {...row,id:'new',orderStatus:null,orderStatusName:'新订单阶段',purchaseStatus:'unknown',purchaseStatusName:'新采购阶段'},
  {...row,id:'empty',orderStatus:'paid',purchaseStatus:null,purchaseStatusName:null},
  {...row,id:'purchased',purchaseStatus:'purchased',purchaseStatusName:'已采购'},
 ]})
 const {wrapper}=await setup(procurement?'/workbench/procurement?queue=stock_procurement':'/workbench/sales?queue=stock',procurement)
 expect(wrapper.findAll('td[data-label="采购状态"]').map(cell=>cell.text())).toEqual(['采购中','新采购阶段','未采购','已采购'])
 if(!procurement)expect(wrapper.findAll('td[data-label="备货订单状态"]').slice(0,2).map(cell=>cell.text())).toEqual(['已支付','新订单阶段'])
 wrapper.unmount()
})
it('prioritizes unpurchased orders and shares supplier shipment labels and aging without using customer payment time', async () => {
  const now = Date.now()
  const statuses = ['unpurchased', 'partial', 'purchased', 'purchased', 'purchased', 'purchased']
  const times = [null, null, null, 12, 30, 60]
  vi.mocked(api.get).mockResolvedValue({ ...response, items: statuses.map((purchaseStatus, i) => ({ ...row, id: `s${i}`, purchaseStatus, procurementPaidAt: typeof times[i] === 'number' ? new Date(now - times[i]! * 3600000).toISOString() : null })) })
  const { wrapper } = await setup('/workbench/procurement?queue=stock_procurement', true)
  const statusesInTable = wrapper.findAll('td[data-label="采购状态"]')
  expect(statusesInTable.map(cell => cell.text())).toEqual(['未采购', '部分采购', '已采购', '已采购', '已采购', '已采购'])
  expect(statusesInTable.map(cell => cell.get('[data-tone]').attributes('data-tone'))).toEqual(['info', 'info', 'success', 'success', 'warning', 'danger'])
  expect(wrapper.findAll('select').find(s => s.text().includes('未采购'))!.text()).toContain('已采购')
  wrapper.unmount()
})
beforeEach(() => { vi.resetAllMocks(); vi.mocked(api.get).mockImplementation(async (url) => String(url).endsWith('stock-inventory') ? { ...response, items: [], total: 0, customerId: null } : response) })
async function setup(path = '/workbench/sales?queue=stock', procurement = false) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/workbench/:role', component: StockOrdersView }] })
  await router.push(path)
  const wrapper = mount(StockOrdersView, { props: { procurement }, global: { plugins: [router, createI18n({ legacy: false, locale: 'zh-CN', messages: {} })] } })
  await flushPromises()
  return { wrapper, router }
}
it('applies lifecycle and customer payment range together, clears selection and exports the applied scope', async () => {
  vi.mocked(api.post).mockRejectedValue(new Error('download unavailable'))
  const { wrapper, router } = await setup('/workbench/sales?queue=stock&warehouseCode=HZ&departmentId=d1&search=Lamp&page=2')
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ sortOrder: 'desc' }) }))
  const stage = wrapper.findAll('select').find(s => s.text().includes('已创建待支付'))
  expect(stage).toBeDefined()
  const range = wrapper.findAll('select').find(s => s.text().includes('近一周'))
  expect(range).toBeDefined()
  expect(range!.attributes('aria-label')).toBe('客户付款时间范围')
  expect(range!.element.closest('label')?.textContent).toContain('客户付款时间')
  expect(wrapper.get('.stock-heading').text()).toContain('可按备货阶段和客户付款时间查询')
  expect(stage!.findAll('option').map(o=>o.text())).toEqual(['全部', '已创建待支付', '已支付待采购', '采购完成已入库'])
  expect((range!.element as HTMLSelectElement).value).toBe('3m')
  await wrapper.get('tbody input[type=checkbox]').setValue(true)
  await stage!.setValue('pending_procurement'); await flushPromises()
  await range!.setValue('1w'); await flushPromises()
  expect(router.currentRoute.value.query).toMatchObject({ lifecycle: 'pending_procurement', timeRange: '1w', search: 'Lamp', warehouseCode: 'HZ', departmentId: 'd1' })
  expect(router.currentRoute.value.query.page).toBeUndefined()
  expect((wrapper.get('tbody input[type=checkbox]').element as HTMLInputElement).checked).toBe(false)
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ lifecycle: 'pending_procurement', timeRange: '1w', page: 1 }) }))
  await exportNow(wrapper)
  await wrapper.get('tbody input[type=checkbox]').setValue(true)
  await exportNow(wrapper)
  for (const call of vi.mocked(api.post).mock.calls) expect(call[1]).toMatchObject({ lifecycle: 'pending_procurement', timeRange: '1w', warehouseCode: 'HZ', departmentId: 'd1' })
  expect(vi.mocked(api.post).mock.calls.map(call=>(call[1] as Record<string,unknown>).mode)).toEqual(['filtered','selected'])
  await range!.setValue('all'); await flushPromises()
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ timeRange: 'all' }) }))
  wrapper.unmount()
})
it('keeps new sales-only filters out of procurement stock queries and exports', async () => {
  vi.mocked(api.post).mockRejectedValue(new Error('download unavailable'))
  const { wrapper } = await setup('/workbench/procurement?queue=stock_procurement&lifecycle=received&timeRange=1w', true)
  expect(wrapper.text()).not.toContain('已创建待支付')
  expect(wrapper.text()).not.toContain('近一周')
  await exportNow(wrapper)
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ queue:'procurement' }) }))
  const params=vi.mocked(api.get).mock.calls.at(-1)![1]!.params as Record<string,unknown>
  expect(params.lifecycle).toBeUndefined(); expect(params.timeRange).toBeUndefined()
  expect((vi.mocked(api.post).mock.calls.at(-1)![1] as Record<string,unknown>).lifecycle).toBeUndefined()
  wrapper.unmount()
})
it('shows header-only historical orders with an explicit empty-details label', async () => {
  vi.mocked(api.get).mockResolvedValue({ ...response, items: [{ ...row, items: [] }] })
  const { wrapper } = await setup()
  expect(wrapper.get('tbody').text()).toContain(row.stockNumber)
  expect(wrapper.get('td[data-label="商品信息"]').text()).toBe('暂无商品明细')
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  wrapper.unmount()
})

it('renders stock-specific completed orders, no fulfillment columns, 100 rows by default', async () => {
  const { wrapper } = await setup()
  expect(wrapper.find('thead').text()).toContain('备货单号')
  expect(wrapper.find('thead').text()).toContain('收货仓库')
  expect(wrapper.find('thead').text()).not.toMatch(/Shopify|Customer|履约|物流|C端/)
  expect(wrapper.find('tbody').text()).toContain('已入库')
  expect(wrapper.find('tbody').text()).toContain('全款备货')
  expect(api.get).toHaveBeenCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ page: 1, pageSize: 100 }) }))
  wrapper.unmount()
})
it('combines order and procurement status filters in sales queries and both export modes', async () => {
  const rows = ['unpaid', 'paid', 'cancelled', null].map((orderStatus, i) => ({ ...row, id: `s${i}`, orderStatus }))
  vi.mocked(api.get).mockResolvedValue({ ...response, items: rows, total: 101 })
  vi.mocked(api.post).mockRejectedValue(new Error('download unavailable'))
  const { wrapper, router } = await setup('/workbench/sales?queue=stock&warehouseCode=HZ&departmentId=d1&search=Lamp&page=2&orderStatus=paid&purchaseStatus=partial')
  expect(wrapper.findAll('td[data-label="备货订单状态"]').map(cell => cell.text())).toEqual(['待支付', '已支付', '已取消', '—'])
  expect(wrapper.get('select[aria-label="备货订单状态"]').element).toHaveProperty('value', 'paid')
  expect(wrapper.get('select[aria-label="采购状态"]').element).toHaveProperty('value', 'partial')
  expect(vi.mocked(api.get).mock.calls.at(-1)![1]!.params).toMatchObject({ orderStatus: 'paid', purchaseStatus: 'partial' })
  await wrapper.get('tbody input[type=checkbox]').setValue(true)
  await wrapper.get('select[aria-label="备货阶段"]').setValue('pending_procurement'); await flushPromises()
  expect(router.currentRoute.value.query).toMatchObject({ lifecycle: 'pending_procurement', search: 'Lamp', warehouseCode: 'HZ', departmentId: 'd1' })
  expect(router.currentRoute.value.query).toMatchObject({ orderStatus: 'paid', purchaseStatus: 'partial' })
  expect(router.currentRoute.value.query.page).toBeUndefined()
  expect((wrapper.get('tbody input[type=checkbox]').element as HTMLInputElement).checked).toBe(false)
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ lifecycle: 'pending_procurement', page: 1 }) }))
  await wrapper.get('tbody input[type=checkbox]').setValue(true)
  await exportNow(wrapper)
  await wrapper.get('tbody input[type=checkbox]').setValue(false)
  await exportNow(wrapper)
  expect(vi.mocked(api.post).mock.calls.map(call => (call[1] as Record<string, unknown>).orderStatus)).toEqual(['paid', 'paid'])
  expect(vi.mocked(api.post).mock.calls.map(call => (call[1] as Record<string, unknown>).purchaseStatus)).toEqual(['partial', 'partial'])
  wrapper.unmount()
})
it('automatically clears search, retains scope and resets pagination', async () => {
  const { wrapper, router } = await setup('/workbench/sales?queue=stock&search=Alice&warehouseCode=HZ&departmentId=d1&page=2')
  await wrapper.get('input[type=search]').setValue('')
  await flushPromises()
  expect(router.currentRoute.value.query).toMatchObject({ queue: 'stock', warehouseCode: 'HZ', departmentId: 'd1' })
  expect(router.currentRoute.value.query.search).toBeUndefined()
  expect(router.currentRoute.value.query.page).toBeUndefined()
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ page: 1, warehouseCode: 'HZ', departmentId: 'd1' }) }))
  wrapper.unmount()
})
it('opens the stock inventory dialog and clears old data on account change', async () => {
  const { wrapper } = await setup()
  const button = wrapper.findAll('button').find(b => b.text().includes('查询备货库存'))!
  await button.trigger('click'); await flushPromises()
  expect(document.querySelector('dialog')?.textContent).toContain('客户')
  invalidateSession(); await flushPromises()
  expect(wrapper.text()).not.toContain('Customer One')
  expect(document.querySelector('dialog')).toBeNull()
  wrapper.unmount()
})
it('makes an incoming salesperson filter clearable and clears it when changing departments', async () => {
  vi.mocked(api.get).mockResolvedValue({ ...response, departments: [row.department, { id: 'd2', name: '业务二部' }] })
  const { wrapper, router } = await setup('/workbench/sales?queue=stock&ownerId=e1&departmentId=d1')
  expect(wrapper.get('button[aria-label="清除业务员筛选"]').text()).toContain('Alice')
  await wrapper.get('button[aria-label="清除业务员筛选"]').trigger('click'); await flushPromises()
  expect(router.currentRoute.value.query.ownerId).toBeUndefined()
  await router.push('/workbench/sales?queue=stock&ownerId=e1&departmentId=d1'); await flushPromises()
  await wrapper.findAll('select').find(s => s.text().includes('业务二部'))!.setValue('d2'); await flushPromises()
  expect(router.currentRoute.value.query.departmentId).toBe('d2')
  expect(router.currentRoute.value.query.ownerId).toBeUndefined()
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ departmentId: 'd2', ownerId: undefined }) }))
  wrapper.unmount()
})
it('exports selected IDs or filtered results without pagination', async () => {
  const create = vi.fn(() => 'blob:test'), revoke = vi.fn()
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.mocked(api.post).mockResolvedValue(new Blob(['xlsx']))
  const { wrapper } = await setup('/workbench/sales?queue=stock&warehouseCode=HZ')
  await wrapper.get('tbody input[type=checkbox]').setValue(true)
  await exportNow(wrapper)
  expect(api.post).toHaveBeenCalledWith(expect.stringContaining('stock-orders/export'), expect.objectContaining({ mode: 'selected', orderIds: ['s1'], warehouseCode: 'HZ' }), expect.anything())
  await wrapper.get('tbody input[type=checkbox]').setValue(false)
  await exportNow(wrapper)
  const payload = vi.mocked(api.post).mock.calls[1][1] as Record<string, unknown>
  expect(payload.mode).toBe('filtered'); expect(payload).not.toHaveProperty('page'); expect(payload).not.toHaveProperty('orderIds')
  expect(create).toHaveBeenCalledTimes(2)
  wrapper.unmount(); vi.unstubAllGlobals()
})

it('uses the procurement queue for listing and export and offers unfinished purchases and purchased stock awaiting shipment', async () => {
  const { wrapper } = await setup('/workbench/procurement?queue=stock_procurement', true)
  expect(wrapper.get('h2').text()).toContain('备货待采购清单')
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ queue: 'procurement' }) }))
  const options = wrapper.findAll('select').find(s => s.text().includes('未采购'))!
  expect(options.findAll('option').map(o => o.text())).toEqual(['全部', '未采购', '部分采购', '采购中', '已采购'])
  await options.setValue('purchased'); await flushPromises()
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ queue: 'procurement', purchaseStatus: 'purchased' }) }))
  vi.mocked(api.post).mockRejectedValue(new Error('test export'))
  await exportNow(wrapper)
  expect(api.post).toHaveBeenCalledWith(expect.stringContaining('stock-orders/export'), expect.objectContaining({ queue: 'procurement', purchaseStatus: 'purchased', mode: 'filtered' }), expect.anything())
  wrapper.unmount()
})

it('exports all filtered rows on one click and switches to selected rows without a menu', async () => {
  vi.mocked(api.post).mockRejectedValue(new Error('download unavailable'))
  const { wrapper } = await setup('/workbench/sales?queue=stock&search=Lamp')
  const actions = wrapper.get('.workbench-filter-main')
  expect(wrapper.find('.workbench-list-actions [data-testid=export-orders]').exists()).toBe(false)
  expect(wrapper.find('.workbench-list-actions .workbench-pagination').exists()).toBe(true)
  const button = actions.findAll('button').find(b => b.text().includes('导出'))!
  expect(actions.findAll('button').filter(b => b.text().includes('导出'))).toHaveLength(1)
  await button.trigger('click'); await flushPromises()
  expect(api.post).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders/export'), expect.objectContaining({ mode: 'filtered', search: 'Lamp' }), expect.anything())
  expect(document.querySelector('[role="menu"][aria-label="导出范围"]')).toBeNull()
  await wrapper.get('tbody input[type=checkbox]').setValue(true)
  await button.trigger('click'); await flushPromises()
  expect(api.post).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders/export'), expect.objectContaining({ mode: 'selected', orderIds: ['s1'] }), expect.anything())
  await wrapper.get('tbody input[type=checkbox]').setValue(false)
  await button.trigger('click'); await flushPromises()
  expect((vi.mocked(api.post).mock.calls.at(-1)![1] as Record<string,unknown>).mode).toBe('filtered')
  wrapper.unmount()
})


it.each([['备货订单状态', 'orderStatus', false], ['采购状态', 'purchaseStatus', false], ['采购状态', 'purchaseStatus', true]] as const)('sorts %s in procurement=%s, resets page/selection and preserves the applied scope in export', async (label, sortBy, procurement) => {
  vi.mocked(api.post).mockRejectedValue(new Error('download unavailable'))
  const { wrapper, router } = await setup(`/workbench/${procurement ? 'procurement?queue=stock_procurement' : 'sales?queue=stock'}&page=2&search=Lamp&warehouseCode=HZ&departmentId=d1`, procurement)
  await wrapper.get('tbody input[type=checkbox]').setValue(true)
  const button = wrapper.findAll('thead button').find(b => b.text() === label)
  expect(button).toBeDefined()
  await button!.trigger('click'); await flushPromises()
  expect(router.currentRoute.value.query).toMatchObject({ sortBy, sortOrder: 'asc', warehouseCode: 'HZ', departmentId: 'd1', search: 'Lamp' })
  expect(router.currentRoute.value.query.page).toBeUndefined()
  expect((wrapper.get('tbody input[type=checkbox]').element as HTMLInputElement).checked).toBe(false)
  expect(wrapper.get('th[aria-sort="ascending"]').text()).toBe(label)
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ sortBy, sortOrder: 'asc', page: 1 }) }))
  await button!.trigger('click'); await flushPromises()
  expect(wrapper.get('th[aria-sort="descending"]').text()).toBe(label)
  await exportNow(wrapper)
  expect(api.post).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders/export'), expect.objectContaining({ sortBy, sortOrder: 'desc', mode: 'filtered', search: 'Lamp', warehouseCode: 'HZ' }), expect.anything())
  await wrapper.findAll('thead button').find(b => b.text() === '客户付款时间')!.trigger('click'); await flushPromises()
  expect(router.currentRoute.value.query).toMatchObject({ sortBy: 'paidAt', sortOrder: 'asc' })
  wrapper.unmount()
})

it.each([false, true])('preserves department and salesperson inventory filters, or the selected orders as a group (procurement=%s)', async procurement => {
  vi.mocked(api.get).mockImplementation(async url => String(url).endsWith('stock-inventory') ? { ...response, items: [], total: 0, customerId: null } : { ...response, items: [row, { ...row, id: 's2', customerId: 'c2' }], total: 2 })
  const { wrapper } = await setup('/workbench/sales?queue=stock&ownerId=other&departmentId=d1&warehouseCode=HZ', procurement)
  const open = () => wrapper.findAll('button').find(b => b.text().includes('查询备货库存'))!.trigger('click')
  await open(); await flushPromises()
  expect(vi.mocked(api.get).mock.calls.some(call => String(call[0]).endsWith('stock-inventory'))).toBe(false)
  await new DOMWrapper(document.querySelector('input[aria-label="搜索库存 SKU"]')!).setValue('SKU')
  await new DOMWrapper(document.querySelector('.inventory-filters')!).trigger('submit'); await flushPromises()
  const first = vi.mocked(api.get).mock.calls.find(call => String(call[0]).endsWith('stock-inventory'))![1]!.params as Record<string,unknown>
  expect(first.ownerId).toBe('other'); expect(first.departmentId).toBe('d1'); expect(first.warehouseCode).toBeUndefined(); expect(first.orderIds).toBeUndefined()
  const dialog = wrapper.findComponent({ name: 'StockInventoryDialog' })
  dialog.vm.$emit('close'); await flushPromises()
  for (const checkbox of wrapper.findAll('tbody input[type=checkbox]')) await checkbox.setValue(true)
  await open(); await flushPromises()
  const calls = vi.mocked(api.get).mock.calls.filter(call => String(call[0]).endsWith('stock-inventory'))
  expect(calls.at(-1)![1]!.params).toMatchObject({ orderIds: ['s1', 's2'], queue: procurement ? 'procurement' : 'all' })
  wrapper.unmount()
})


it.each([false, true])('shows the account department on stock lists, procurement=%s', async procurement => {
  useWorkbenchAccess().access.value = { roles: [], isAdmin: false, businessRole: 'department_manager', businessDepartment: { id: 'd1', name: '业务一部' } }
  vi.mocked(api.get).mockResolvedValue({ ...response, items: [], departments: [], total: 0 })
  try {
    const { wrapper, router } = await setup(procurement ? '/workbench/procurement?queue=stock_procurement' : '/workbench/sales?queue=stock', procurement)
    const department = wrapper.findAll('.stock-filters label').find(label => label.text().startsWith('业务部门'))!
    expect(department.get('select option[value=""]').text()).toBe('业务一部')
    expect(router.currentRoute.value.query.departmentId).toBeUndefined()
    expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ departmentId: undefined }) }))
    wrapper.unmount()
  } finally { clearWorkbenchAccess() }
})

it('offers stock supplier follow-up only for purchased procurement rows and clears it on filter changes', async () => {
  const items = ['purchased', 'unpurchased', 'partial', 'in_progress', 'shipped', 'received'].map((purchaseStatus, i) => ({ ...row, id: `s${i}`, purchaseStatus }))
  vi.mocked(api.get).mockImplementation(async url => String(url).includes('supplier-follow-ups')
    ? { source: 'mock', orderId: 's0', orderNumber: row.stockNumber, refreshedAt: response.refreshedAt, items: [] }
    : { ...response, items })
  const { wrapper, router } = await setup('/workbench/procurement?queue=stock_procurement', true)
  expect(wrapper.findAll('.stock-follow-up')).toHaveLength(1)
  await wrapper.get('.stock-follow-up').trigger('click'); await flushPromises()
  expect(api.get).toHaveBeenCalledWith('/autoflow/integrations/fop/stock-orders/s0/supplier-follow-ups')
  expect(wrapper.findComponent({ name: 'SupplierFollowUpDialog' }).exists()).toBe(true)
  await router.replace('/workbench/procurement?queue=stock_procurement&warehouseCode=HZ'); await flushPromises()
  expect(wrapper.findComponent({ name: 'SupplierFollowUpDialog' }).exists()).toBe(false)
  wrapper.unmount()
  const sales = await setup()
  expect(sales.wrapper.findAll('.stock-follow-up')).toHaveLength(0)
  sales.wrapper.unmount()
})


it.each([false, true])('renders and filters procurement in progress without shipment urgency or follow-up (procurement=%s)', async procurement => {
  vi.mocked(api.get).mockResolvedValue({ ...response, items: [{ ...row, purchaseStatus: 'in_progress', procurementPaidAt: '2026-01-01T00:00:00Z' }] })
  vi.mocked(api.post).mockRejectedValue(new Error('download unavailable'))
  const { wrapper } = await setup(procurement ? '/workbench/procurement?queue=stock_procurement&purchaseStatus=in_progress' : '/workbench/sales?queue=stock&purchaseStatus=in_progress', procurement)
  expect(wrapper.get('td[data-label="采购状态"]').text()).toBe('采购中')
  expect(wrapper.find('.supplier-shipment-pill').exists()).toBe(false)
  expect(wrapper.find('.stock-follow-up').exists()).toBe(false)
  const filter = wrapper.get('select[aria-label="采购状态"]')
  expect(filter.findAll('option').map(option => option.text())).toContain('采购中')
  expect(filter.element).toHaveProperty('value', 'in_progress')
  expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'), expect.objectContaining({ params: expect.objectContaining({ purchaseStatus: 'in_progress' }) }))
  await exportNow(wrapper)
  expect(api.post).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders/export'), expect.objectContaining({ purchaseStatus: 'in_progress', mode: 'filtered' }), expect.anything())
  wrapper.unmount()
})

it('aborts obsolete list reads on filter changes and page disposal', async () => {
  const { wrapper, router } = await setup()
  const first = vi.mocked(api.get).mock.calls.find(([url]) => String(url).endsWith('stock-orders'))![1]?.signal
  expect(first).toBeInstanceOf(AbortSignal)
  await router.replace('/workbench/sales?queue=stock&stockType=deposit'); await flushPromises()
  expect(first!.aborted).toBe(true)
  const latest = vi.mocked(api.get).mock.calls.at(-1)![1]!.signal!
  expect(latest.aborted).toBe(false)
  wrapper.unmount()
  expect(latest.aborted).toBe(true)
})

it('does not query on timers, focus, visibility changes or network reconnection', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {

    const { wrapper } = await setup()
    const baseline = vi.mocked(api.get).mock.calls.length
    await vi.advanceTimersByTimeAsync(300_000)
    window.dispatchEvent(new Event('focus'))
    window.document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(api.get).toHaveBeenCalledTimes(baseline)
    expect(wrapper.text()).toContain('手动刷新')
    wrapper.unmount()
  } finally { vi.useRealTimers() }
})

it('labels uncollected counts and empty states without implying a business zero', async () => {
  vi.mocked(api.get).mockResolvedValue({ ...response, items: [], total: 0, dataAvailability: { mode: 'collected', complete: false, missingDatasets: ['stock_orders'] } })
  const { wrapper } = await setup()
  expect(wrapper.get('.count').text()).toBe('—')
  expect(wrapper.get('.workbench-table-state').text()).toContain('备货单数据尚未齐全，暂时无法查询。')
  expect(wrapper.text()).not.toContain('暂无符合条件')
  wrapper.unmount()
})

it('renders collected stock facts with missing money and type left blank, without crashing or inventing totals', async () => {
  vi.mocked(api.get).mockResolvedValue({ ...response, source: 'fop',
    replica: { dataMode: 'collected', readMode: 'local', complete: false, datasetId: 'capture', revision: '1', sourceSyncedAt: response.refreshedAt },
    dataAvailability: { mode: 'collected', complete: false, reason: '备货已入库，客户付款时间待提供。' },
    items: [{ ...row, amount: null, currency: null, stockType: null, owner: null, department: null, customerName: null, warehouse: null, paidAt: null, createdAt: 'invalid', orderStatus: null, purchaseStatus: 'unknown', dataQuality: { mode: 'collected', readOnly: true, missingFields: ['amount'], reasons: [] } }],
    totals: { orderCount: 1, itemQuantity: 20, amounts: [] } })
  const { wrapper } = await setup()
  expect(wrapper.get('tbody').text()).toContain(row.stockNumber)
  for (const label of ['订单金额', '备货类型', '创建时间', '客户付款时间', '客户名称', '收货仓库']) expect(wrapper.get(`td[data-label="${label}"]`).text()).toBe('—')
  expect(wrapper.text()).not.toContain('备货已入库，客户付款时间待提供')
  expect(wrapper.text()).not.toContain('NaN')
  expect(wrapper.get('tbody').text()).not.toContain('$0')
  expect(wrapper.get('.owner-name').text()).toBe('—')
  expect(wrapper.get('.owner-department').text()).toBe('—')
  wrapper.unmount()
})
it.each([false,true])('collapses stock source lines without detail requests (procurement=%s)', async procurement => {
 vi.mocked(api.get).mockResolvedValue({...response,items:[{...row,items:[1,2,3].map(i=>({...row.items[0]!,name:`Stock line ${i}`}))}]})
 const {wrapper}=await setup(procurement?'/workbench/procurement?queue=stock_procurement':'/workbench/sales?queue=stock',procurement)
 expect(wrapper.findAll('.stock-product')).toHaveLength(1)
 const baseline=vi.mocked(api.get).mock.calls.length
 await wrapper.get('.product-lines-toggle').trigger('click')
 expect(wrapper.findAll('.stock-product')).toHaveLength(3)
 expect(wrapper.get('[data-testid=toggle-all-products]').text()).toContain('全部收起')
 await wrapper.get('[data-testid=toggle-all-products]').trigger('click')
 expect(wrapper.findAll('.stock-product')).toHaveLength(1)
 expect(wrapper.get('[data-testid=toggle-all-products]').text()).toContain('全部展开')
 await wrapper.get('[data-testid=toggle-all-products]').trigger('click')
 expect(wrapper.findAll('.stock-product')).toHaveLength(3)

 expect(api.get).toHaveBeenCalledTimes(baseline)
 wrapper.unmount()
})

it('shows independent document approval badges below stock numbers',async()=>{
 vi.mocked(api.get).mockResolvedValue({...response,items:['A','B','C',null].map((rawBillStatus,i)=>({...row,id:`s${i}`,orderStatus:'paid',rawBillStatus,reviewStatus:rawBillStatus==='C'?'approved':rawBillStatus?'pending':'unknown'}))})
 const {wrapper}=await setup()
 expect(wrapper.findAll('.stock-review-status').map(x=>x.text())).toEqual(['暂存','已提交','已审核','—'])
 expect(wrapper.findAll('td[data-label="备货订单状态"]').map(x=>x.text())).toEqual(['已支付','已支付','已支付','已支付'])
 expect(wrapper.get('select[aria-label="备货订单状态"]').text()).not.toContain('已审核')
 wrapper.unmount()
})

it('omits the fixed approved badge in stock procurement while keeping purchase status and filters',async()=>{
 vi.mocked(api.get).mockResolvedValue({...response,items:[{...row,orderStatus:'paid',reviewStatus:'approved',purchaseStatus:'unpurchased'}]})
 const {wrapper}=await setup('/workbench/procurement?queue=stock_procurement',true)
 expect(wrapper.get('td.stock-number').text()).toContain(row.stockNumber)
 expect(wrapper.get('td.stock-number').text()).not.toContain('已审核')
 expect(wrapper.find('.stock-review-status').exists()).toBe(false)
 expect(wrapper.get('td[data-label="采购状态"]').text()).toBe('未采购')
 expect(wrapper.get('select[aria-label="采购状态"]').text()).toContain('未采购')
 wrapper.unmount()
})

it('filters document approval independently, resets pagination/selection and preserves it in both exports',async()=>{
 vi.mocked(api.post).mockRejectedValue(new Error('download unavailable'))
 const {wrapper,router}=await setup('/workbench/sales?queue=stock&orderStatus=paid&page=2')
 const select=wrapper.get('select[aria-label="单据状态"]')
 expect(select.findAll('option').map(x=>x.text())).toEqual(['全部','未审核','已审核'])
 await wrapper.get('tbody input[type=checkbox]').setValue(true)
 await select.setValue('pending');await flushPromises()
 expect(router.currentRoute.value.query).toMatchObject({orderStatus:'paid',reviewStatus:'pending'})
 expect(router.currentRoute.value.query.page).toBeUndefined()
 expect((wrapper.get('tbody input[type=checkbox]').element as HTMLInputElement).checked).toBe(false)
 expect(vi.mocked(api.get).mock.calls.at(-1)![1]!.params).toMatchObject({orderStatus:'paid',reviewStatus:'pending',page:1})
 await exportNow(wrapper)
 await wrapper.get('tbody input[type=checkbox]').setValue(true);await exportNow(wrapper)
 expect(vi.mocked(api.post).mock.calls.map(call=>call[1])).toEqual(expect.arrayContaining([expect.objectContaining({mode:'filtered',reviewStatus:'pending'}),expect.objectContaining({mode:'selected',reviewStatus:'pending'})]))
 await select.setValue('approved');await flushPromises()
 expect((vi.mocked(api.get).mock.calls.at(-1)![1]!.params as Record<string,unknown>).reviewStatus).toBe('approved')
 await select.setValue('');await flushPromises()
 expect((vi.mocked(api.get).mock.calls.at(-1)![1]!.params as Record<string,unknown>).reviewStatus).toBeUndefined()
 wrapper.unmount()
})

it('automatically reloads when its warehouse dropdown changes',async()=>{

 const {wrapper}=await setup()
 const select=wrapper.findAll('select').find(s=>s.find('option[value="SZ"]').exists())!
 expect(select.text()).toContain('HangZhou');expect(select.text()).toContain('ShenZhen')
 await select.setValue('SZ');await flushPromises()
 expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('stock-orders'),expect.objectContaining({params:expect.objectContaining({warehouseCode:'SZ',page:1})}))
 wrapper.unmount()
})

it.each([false,true])('shows and clears the stock exception badge after refreshed facts (procurement=%s)',async procurement=>{
 vi.mocked(api.get).mockResolvedValue({...response,items:[{...row,exception:{type:'logistics_exception',reason:'业务员为空'}}]})
 const {wrapper}=await setup(procurement?'/workbench/procurement?queue=stock_procurement':'/workbench/sales?queue=stock',procurement)
 expect(wrapper.get('.stock-number .order-exception-label').text()).toBe('订单异常')
 vi.mocked(api.get).mockResolvedValue({...response,items:[{...row,exception:null}]})
 await wrapper.get('.workbench-refresh').trigger('click');await flushPromises()
 expect(wrapper.find('.order-exception-label').exists()).toBe(false)
 expect(wrapper.get('tbody .stock-number').text()).toContain(row.stockNumber)
 wrapper.unmount()
})
it('allows local supplier contact lookup for a read-only synced purchased stock order',async()=>{
 vi.mocked(api.get).mockResolvedValue({...response,source:'fop',items:[{...row,purchaseStatus:'purchased',dataQuality:{readOnly:true,mode:'collected',missingFields:['amount'],reasons:[]}}]})
 const {wrapper}=await setup('/workbench/procurement?queue=stock_procurement',true)
 expect(wrapper.get('.stock-follow-up').attributes('disabled')).toBeUndefined()
 wrapper.unmount()
})
