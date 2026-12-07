import { mount, flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks=vi.hoisted(()=>({access:vi.fn(),query:vi.fn(),refresh:vi.fn(),updated:vi.fn(),failed:vi.fn()}))
vi.mock('@/api/fop-chart-access',()=>({getChartAccess:mocks.access}))
vi.mock('@/api/local-dashboard-analytics',()=>({getLocalDashboardAnalytics:mocks.query}))
vi.mock('@/api/fop-dashboard',()=>({localDate:()=> '2026-12-05'}))
vi.mock('@/composables/useWorkbenchAccess',()=>({useWorkbenchAccess:()=>({access:ref({isAdmin:true})})}))
vi.mock('@/composables/useAnalyticsRefresh',()=>({useAnalyticsRefresh:(...args:unknown[])=>{mocks.refresh(...args);return {updated:mocks.updated,failed:mocks.failed}}}))
vi.mock('@/utils/analytics-cache',()=>({analyticsIsStale:()=>false}))
import MobileRevenueCard from '../mobile/MobileRevenueCard.vue'
beforeEach(()=>{
 vi.clearAllMocks()
 mocks.access.mockResolvedValue({charts:[{chartId:'salesperson_receipts',visible:true,summaryOnly:false}]})
 mocks.query.mockResolvedValue({source:'local',asOf:'2026-12-05T08:00:00Z',fulfillmentOrderCount:128,fullStockAmount:'4280',missingAmountCount:0,missingCurrencyCount:0,amountsByCurrency:[{currency:'USD',amount:'28460.80'}],comparison:{available:true,metrics:[{key:'USD',percent:12.6}]}})
})
it('renders real monthly totals and requests the shared USD comparison query',async()=>{
 const wrapper=mount(MobileRevenueCard);await flushPromises()
 expect(wrapper.text()).toContain('$28,460.80');expect(wrapper.text()).toContain('128');expect(wrapper.text()).toContain('$4,280.00');expect(wrapper.text()).toContain('+12.6%')
 expect(mocks.query).toHaveBeenCalledWith({chartId:'salesperson_receipts',from:'2026-12-01',to:'2026-12-05',currency:'USD',comparison:'month'},{force:false})
 expect(wrapper.find('button').exists()).toBe(false)
 await wrapper.setProps({refreshKey:2,forceRefresh:true});await flushPromises();expect(mocks.query.mock.calls.at(-1)?.[1]).toEqual({force:true})
 wrapper.unmount()
})
it('does not invent totals when the local endpoint denies chart permission',async()=>{
 mocks.query.mockRejectedValue({statusCode:403,code:'chart_access_denied'});const wrapper=mount(MobileRevenueCard);await flushPromises()
 expect(mocks.query).toHaveBeenCalledOnce();expect(mocks.access).not.toHaveBeenCalled();expect(wrapper.text()).toContain('暂无业绩查看权限');expect(wrapper.get('.mobile-revenue-total').text()).toBe('—');wrapper.unmount()
})
it('falls back to current-month totals when capture cannot support comparison',async()=>{
 mocks.query.mockRejectedValueOnce({code:'comparison_window_not_captured'})
 const wrapper=mount(MobileRevenueCard);await flushPromises();expect(mocks.query).toHaveBeenCalledTimes(2)
 expect(mocks.query.mock.calls[1]?.[0]).not.toHaveProperty('comparison');wrapper.unmount()
})
it('does not show partial monetary values as a complete total',async()=>{
 mocks.query.mockResolvedValue({missingAmountCount:1,amountsByCurrency:[{currency:'USD',amount:'12'}],fullStockAmount:null})
 const wrapper=mount(MobileRevenueCard);await flushPromises();expect(wrapper.get('.mobile-revenue-total').text()).toBe('—');expect(wrapper.text()).not.toContain('$12');wrapper.unmount()
})
it('keeps the previous totals on a transient shared refresh failure',async()=>{
 const wrapper=mount(MobileRevenueCard);await flushPromises();mocks.query.mockRejectedValue({statusCode:503})
 await wrapper.setProps({refreshKey:2,forceRefresh:true});await flushPromises()
 expect(wrapper.get('.mobile-revenue-total').text()).toBe('$28,460.80');expect(wrapper.find('[role="alert"]').exists()).toBe(true);wrapper.unmount()
})

it('waits for the home snapshot and refreshes once per accepted home refresh',async()=>{
 const wrapper=mount(MobileRevenueCard,{props:{refreshKey:0}});await flushPromises();expect(mocks.query).not.toHaveBeenCalled()
 await wrapper.setProps({refreshKey:1});await flushPromises();expect(mocks.query).toHaveBeenCalledOnce()
 await wrapper.setProps({refreshKey:1});await flushPromises();expect(mocks.query).toHaveBeenCalledOnce();wrapper.unmount()
})
it('clears displayed revenue when permissions are revoked during refresh',async()=>{
 const wrapper=mount(MobileRevenueCard);await flushPromises();mocks.query.mockRejectedValue({statusCode:403})
 await wrapper.setProps({refreshKey:2});await flushPromises();expect(wrapper.get('.mobile-revenue-total').text()).toBe('—');wrapper.unmount()
})

it('loads local revenue even when the legacy FOP proxy preflight would fail',async()=>{
 mocks.access.mockRejectedValue({code:'fop_proxy_user_required'})
 const wrapper=mount(MobileRevenueCard);await flushPromises()
 expect(mocks.access).not.toHaveBeenCalled()
 expect(wrapper.get('.mobile-revenue-total').text()).toBe('$28,460.80');wrapper.unmount()
})
it('does not present summary-only grants as personal revenue',async()=>{
 mocks.query.mockResolvedValue({summaryOnly:true,amountsByCurrency:[{currency:'USD',amount:'123'}]})
 const wrapper=mount(MobileRevenueCard);await flushPromises()
 expect(wrapper.get('.mobile-revenue-total').text()).toBe('—')
 expect(wrapper.text()).toContain('暂无业绩查看权限');wrapper.unmount()
})
