import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { beforeEach, expect, it, vi } from 'vitest'
import StockInventoryDialog from '@/components/autoflow/StockInventoryDialog.vue'
import { getStockCustomers } from '@/api/fop-stock'
import { getCombinedInventory } from '@/api/combined-inventory'
vi.mock('@/api/combined-inventory', () => ({ getCombinedInventory: vi.fn() }))
import { invalidateSession } from '@/utils/session'
vi.mock('@/api/fop-stock', () => ({ getStockCustomers: vi.fn(), getCombinedInventory: vi.fn() }))
const page = { source: 'mock' as const, customerId: 'c1', page: 1, pageSize: 50, total: 1, refreshedAt: '2026-10-28T01:00:00Z', reservedAt:null,currentAt:null,errors:{reserved:null,current:null}, items: [{ id: 'i1',instantQuantity:30, customerId: 'c1', customerCode: 'C1', customerName: 'Client', owner: { id: 'e1', name: 'Alice' }, department: { id: 'd1', name: '业务一部' }, sku: 'SKU-1', name: 'Lamp', imageUrl: null, warehouse: '杭州仓', warehouseCode: 'HZ', fullPayment: { available: 12, locked: 3, onHand: 15 }, deposit: { available: 7, locked: 2, onHand: 9 }, onHand: 24 }] }
beforeEach(() => { vi.resetAllMocks(); vi.mocked(getStockCustomers).mockResolvedValue({ items: [{ id: 'c1', name: 'Client', code: 'C1' }, { id: 'c2', name: 'Client', code: 'C2' }], total: 2 }); vi.mocked(getCombinedInventory).mockResolvedValue(page) })
async function setup() { const wrapper = mount(StockInventoryDialog, { props: { departmentId: 'd1', warehouseCode: 'HZ' }, global: { stubs: { Teleport: true }, plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: {} })] } }); await flushPromises(); return wrapper }
it('waits for a customer or SKU before loading and shows customer identity beside balances', async () => {
  vi.mocked(getCombinedInventory).mockResolvedValue({ ...page, total: 2, items: [page.items[0], { ...page.items[0], id: 'i2', customerId: 'c2', customerName: 'Client Two', customerCode: 'C2' }] })
  const wrapper = await setup()
  expect(getStockCustomers).not.toHaveBeenCalled()
  expect(getCombinedInventory).not.toHaveBeenCalled()
  await wrapper.get('input[aria-label="搜索客户"]').setValue('Client')
  await wrapper.get('form').trigger('submit'); await flushPromises()
  expect(getCombinedInventory).toHaveBeenCalledWith({ customerSearch: 'Client', departmentId: 'd1', ownerId: undefined, warehouseCode: 'HZ', search: undefined, page: 1, pageSize: 50 })
  expect(wrapper.text()).toContain('Client Two')
  expect(wrapper.findAll('.inventory-balance').slice(0,2).map(c => c.text())).toEqual(['可用 12锁定 3', '可用 7锁定 2'])
  expect(wrapper.find('.inventory-total').exists()).toBe(false)
  expect(wrapper.find('select[aria-label="选择客户"]').exists()).toBe(false)
  wrapper.unmount()
})
it('combines fuzzy customer/SKU search and clears only the cleared filter automatically', async () => {
  const wrapper = await setup()
  await wrapper.get('input[aria-label="搜索客户"]').setValue('client')
  await wrapper.get('input[aria-label="搜索库存 SKU"]').setValue('lamp')
  await wrapper.get('form').trigger('submit'); await flushPromises()
  expect(getCombinedInventory).toHaveBeenLastCalledWith(expect.objectContaining({ customerSearch: 'client', search: 'lamp' }))
  await wrapper.get('input[aria-label="搜索客户"]').setValue(''); await flushPromises()
  expect(getCombinedInventory).toHaveBeenLastCalledWith(expect.objectContaining({ customerSearch: undefined, search: 'lamp', page: 1 }))
  await wrapper.get('select[aria-label="收货仓库"]').setValue('SZ'); await flushPromises()
  expect(getCombinedInventory).toHaveBeenLastCalledWith(expect.objectContaining({ warehouseCode: 'SZ', search: 'lamp', page: 1 }))
  await wrapper.get('input[aria-label="搜索库存 SKU"]').setValue(''); await flushPromises()
  expect(getCombinedInventory).toHaveBeenCalledTimes(3)
  expect(wrapper.find('tbody').exists()).toBe(false)
  wrapper.unmount()
})
it('ignores old search responses and clears private rows on session reset', async () => {
  const wrapper = await setup()
  let resolve!: (value: typeof page) => void
  vi.mocked(getCombinedInventory).mockReturnValueOnce(new Promise(r => { resolve = r }))
  await wrapper.get('input[aria-label="搜索客户"]').setValue('Old')
  await wrapper.get('form').trigger('submit')
  await wrapper.get('input[aria-label="搜索客户"]').setValue('')
  await flushPromises()
  resolve({ ...page, items: [{ ...page.items[0], name: 'Stale confidential product' }] }); await flushPromises()
  expect(wrapper.text()).not.toContain('Stale confidential')
  invalidateSession(); await flushPromises()
  expect(wrapper.emitted('close')).toBeTruthy(); expect(wrapper.find('tbody').exists()).toBe(false)
  wrapper.unmount()
})

it('shows actionable guidance for too many customer matches and can search again without a candidate dropdown', async () => {
  vi.mocked(getCombinedInventory).mockRejectedValueOnce({ code: 'fop_reserved_customers_search_required' })
  const wrapper = await setup()
  await wrapper.get('input[aria-label="搜索客户"]').setValue('Client')
  await wrapper.get('form').trigger('submit'); await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('输入更完整的客户名称或编码')
  expect(wrapper.find('tbody').exists()).toBe(false)
  await wrapper.get('input[aria-label="搜索客户"]').setValue('C001-exact')
  await wrapper.get('form').trigger('submit'); await flushPromises()
  expect(getCombinedInventory).toHaveBeenLastCalledWith(expect.objectContaining({ customerSearch: 'C001-exact', page: 1 }))
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  expect(wrapper.text()).toContain('Client')
  expect(getStockCustomers).not.toHaveBeenCalled()
  wrapper.unmount()
})
it('shows current inventory beside reserved stock and retains successful data on a partial error',async()=>{
 vi.mocked(getCombinedInventory).mockResolvedValue({...page,errors:{reserved:null,current:'inventory_query_failed'}})
 const wrapper=await setup();await wrapper.get('input[aria-label="搜索库存 SKU"]').setValue('SKU');await wrapper.get('form').trigger('submit');await flushPromises()
 expect(wrapper.text()).toContain('即时库存');expect(wrapper.text()).toContain('查询失败');expect(wrapper.text()).toContain('可用 12');wrapper.unmount()
})
it('paginates the merged result locally without requesting the upstream again',async()=>{
 vi.mocked(getCombinedInventory).mockResolvedValue({...page,total:51,items:Array.from({length:51},(_,i)=>({...page.items[0],id:String(i),sku:'SKU'+i}))})
 const wrapper=await setup();await wrapper.get('input[aria-label="搜索库存 SKU"]').setValue('SKU');await wrapper.get('form').trigger('submit');await flushPromises()
 await wrapper.findAll('button').find(b=>b.text()==='›')!.trigger('click');await flushPromises()
 expect(wrapper.text()).toContain('SKU50');expect(getCombinedInventory).toHaveBeenCalledTimes(1);wrapper.unmount()
})
it('shows zero for unmatched reserved records only after a successful query',async()=>{
 vi.mocked(getCombinedInventory).mockResolvedValue({...page,total:2,items:[{...page.items[0],reservedRecord:true,fullPayment:{available:0,locked:0,onHand:null}},{...page.items[0],id:'current-only',reservedRecord:false,fullPayment:{available:null,locked:null,onHand:null},deposit:{available:null,locked:null,onHand:null}}]})
 const wrapper=await setup();await wrapper.get('input[aria-label="搜索库存 SKU"]').setValue('SKU');await wrapper.get('form').trigger('submit');await flushPromises()
 const rows=wrapper.findAll('tbody tr');expect(rows[0].text()).toContain('可用 0');expect(rows[1].text()).toContain('可用 0');expect(rows[1].text()).toContain('锁定 0');expect(rows[1].text()).not.toContain('未匹配备货记录');wrapper.unmount()
})

it('does not display zero when the reserved inventory query failed',async()=>{
 vi.mocked(getCombinedInventory).mockResolvedValue({...page,errors:{reserved:'inventory_query_failed',current:null},items:[{...page.items[0],reservedRecord:false,fullPayment:{available:null,locked:null,onHand:null},deposit:{available:null,locked:null,onHand:null}}]})
 const wrapper=await setup();await wrapper.get('input[aria-label="搜索库存 SKU"]').setValue('SKU');await wrapper.get('form').trigger('submit');await flushPromises()
 expect(wrapper.get('tbody').text()).toContain('查询失败');expect(wrapper.get('tbody').text()).not.toContain('可用 0');wrapper.unmount()
})
