import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ access: vi.fn(), query: {} as Record<string,string> }))
vi.mock('@/api/fop-dashboard', () => ({ getFopDashboardCharts: mocks.access,localDate:()=> '2026-12-07' }))
vi.mock('vue-router', () => ({ useRoute: () => ({ query: mocks.query }) }))
vi.mock('@/components/layout', () => ({ AppLayout: { template: '<main><slot/></main>' } }))
vi.mock('@/components/charts/LocalDashboardAnalytics.vue', () => ({ __esModule: true, default: { props: ['chartId','title'], template: '<article>{{title}}</article>' } }))
vi.mock('@/components/freight/LocalFreightAnalysis.vue', () => ({ __esModule: true, default: { template: '<article>物流运费分析</article>' } }))
import MobileAnalysis from '../mobile/MobileAnalysis.vue'
import MobileAnalysisPanel from '../mobile/MobileAnalysisPanel.vue'
beforeEach(() => { mocks.query = {}; mocks.access.mockReset() })
afterEach(() => vi.unstubAllGlobals())
it('stacks permitted charts in PC order without a tab selector', async () => {
 mocks.access.mockResolvedValue({ chartAccess: [
  { chartId:'freight',visible:true },{ chartId:'customer_orders',visible:true },
  { chartId:'registrations',visible:true },{ chartId:'department_receipts',visible:false },
 ] })
 const wrapper = mount(MobileAnalysis, { global:{ stubs:{ MobileAnalysisPanel:{ props:['chartId'],template:'<section :data-chart="chartId"/>' } } } })
 await flushPromises()
 expect(wrapper.findAll('[data-chart]').map(n=>n.attributes('data-chart'))).toEqual(['registrations','customer_orders','freight'])
 expect(wrapper.find('.mobile-analysis-tabs').exists()).toBe(false)
 wrapper.unmount()
})
it('defers chart creation until near the viewport and keeps it mounted afterwards', async () => {
 let intersect: (entries: { isIntersecting:boolean }[]) => void = () => {}
 const disconnect = vi.fn(), observe = vi.fn()
 vi.stubGlobal('IntersectionObserver', class {
  constructor(callback: typeof intersect) { intersect = callback }
  observe = observe; disconnect = disconnect
 })
 const wrapper = mount(MobileAnalysisPanel,{props:{chartId:'customer_orders',title:'客户订单分析'}})
 expect(wrapper.find('article').exists()).toBe(false)
 expect(observe).toHaveBeenCalledOnce()
 intersect([{isIntersecting:false}]);await flushPromises()
 expect(wrapper.find('article').exists()).toBe(false)
 intersect([{isIntersecting:true}]);await flushPromises()
 expect(wrapper.get('article').text()).toBe('客户订单分析')
 expect(disconnect).toHaveBeenCalledOnce()
 intersect([{isIntersecting:false}]);await flushPromises()
 expect(wrapper.find('article').exists()).toBe(true)
 wrapper.unmount()
 expect(disconnect).toHaveBeenCalledTimes(2)
})
it('does not render charts when access fails', async () => {
 mocks.access.mockRejectedValue(new Error('暂时无法读取图表权限'))
 const wrapper=mount(MobileAnalysis);await flushPromises()
 expect(wrapper.find('[role="alert"]').text()).toContain('暂时无法读取图表权限')
 expect(wrapper.findComponent(MobileAnalysisPanel).exists()).toBe(false)
 wrapper.unmount()
})

it('shows every permitted administrator chart from the local dashboard shell',async()=>{
 const ids=['registrations','department_receipts','salesperson_receipts','order_volume','customer_orders','freight']
 mocks.access.mockResolvedValue({localAnalytics:true,chartAccess:ids.map(chartId=>({chartId,visible:true}))})
 const wrapper=mount(MobileAnalysis,{global:{stubs:{MobileAnalysisPanel:{props:['chartId'],template:'<section :data-chart="chartId"/>'}}}})
 await flushPromises()
 expect(wrapper.findAll('[data-chart]')).toHaveLength(6)
 expect(mocks.access).toHaveBeenCalledWith({from:'2026-01-01',to:'2026-12-07',year:2026})
 wrapper.unmount()
})
it('discards an old permission response after unmount',async()=>{
 let resolve!:(value:unknown)=>void
 mocks.access.mockReturnValue(new Promise(r=>{resolve=r}))
 const wrapper=mount(MobileAnalysis);wrapper.unmount()
 resolve({chartAccess:[{chartId:'registrations',visible:true}]});await flushPromises()
 expect(wrapper.find('[data-chart]').exists()).toBe(false)
})
