import { clearDashboardExceptionCache } from '@/utils/dashboard-exception-cache'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createRouter, createMemoryHistory } from 'vue-router'
import { beforeEach, expect, it, vi } from 'vitest'
import DashboardExceptions from '@/components/charts/DashboardExceptions.vue'
import OrderExceptionLabel from '@/components/autoflow/OrderExceptionLabel.vue'
import { taskStatusOptions, taskStatusLabels } from '@/utils/workbench-status'
import { getFopOrders } from '@/api/fop-orders'
vi.mock('@/api/fop-orders',()=>({getFopOrders:vi.fn()}))
async function setup(){const router=createRouter({history:createMemoryHistory(),routes:[{path:'/workbench/:role',name:'RoleWorkbench',component:{template:'<div />'}},{path:'/:pathMatch(.*)*',component:{template:'<div />'}}]});await router.push('/dashboard');return mount(DashboardExceptions,{global:{plugins:[router,createI18n({legacy:false,locale:'zh-CN',messages:{}})]}})}
beforeEach(()=>{clearDashboardExceptionCache();vi.resetAllMocks()})
it('uses the authorized exception list, its total and order-specific navigation',async()=>{
 vi.mocked(getFopOrders).mockResolvedValue({total:42,items:[{id:'source-id',orderNumber:'TO123',exception:{type:'procurement_exception',reason:'质量问题，已申请退货'}}]} as never)
 const wrapper=await setup();await flushPromises()
 expect(getFopOrders).toHaveBeenCalledWith({queue:'exceptions',page:1,pageSize:20,sortBy:'paidAt',sortOrder:'desc'},expect.any(AbortSignal))
 expect(wrapper.text()).toContain('42');expect(wrapper.text()).toContain('TO123');expect(wrapper.text()).toContain('采购异常');expect(wrapper.text()).toContain('质量问题，已申请退货')
 expect(wrapper.find('.exception-item').attributes('href')).toContain('orderNumber=TO123')
 expect(wrapper.text()).not.toContain('source-id');wrapper.unmount()
})
it('leaves unknown exception facts blank rather than exposing technical diagnostics',async()=>{
 vi.mocked(getFopOrders).mockResolvedValue({total:1,items:[{id:'x',orderNumber:'TO1',exception:null,dataQuality:{reasons:['missing_api_field']}}]} as never)
 const wrapper=await setup();await flushPromises();expect(wrapper.find('.type').exists()).toBe(false);expect(wrapper.find('.reason').exists()).toBe(false);expect(wrapper.text()).not.toContain('missing_api');wrapper.unmount()
})
it.each([['outbound_exception','出库异常','部分出库无法核实'],['allocation_exception','配货异常','配货单报错'],['dispatch_exception','履约异常','获取跟踪号失败']])('shows classified %s with its actionable reason',async(type,label,reason)=>{
 vi.mocked(getFopOrders).mockResolvedValue({total:1,items:[{id:'x',orderNumber:'TO1',exception:{type,reason}}]} as never)
 const wrapper=await setup();await flushPromises()
 expect(wrapper.get('.type').text()).toBe(label);expect(wrapper.get('.reason').text()).toBe(reason)
 wrapper.unmount()
})
it.each(taskStatusOptions('exceptions'))('shares the %s color token with workbench order labels',async type=>{
 vi.mocked(getFopOrders).mockResolvedValue({total:1,items:[{id:'x',orderNumber:'TO1',exception:{type,reason:'异常原因'}}]} as never)
 const dashboard=await setup();await flushPromises()
 const workbench=mount(OrderExceptionLabel,{props:{exception:{type,reason:'异常原因'}},global:{plugins:[createI18n({legacy:false,locale:'zh-CN',messages:{}})]}})
 const selector=`[data-exception-type="${type}"]`
 expect(dashboard.get(selector).text()).toBe(taskStatusLabels[type][0])
 expect(dashboard.get(selector).attributes('style')).toBe(workbench.get(selector).attributes('style'))
 expect(workbench.get(selector).attributes('title')).toBe('异常原因')
 dashboard.unmount();workbench.unmount()
})
it('does not report an empty list when loading fails',async()=>{
 vi.mocked(getFopOrders).mockRejectedValue(new Error('denied'))
 const wrapper=await setup();await flushPromises();expect(wrapper.text()).toContain('暂时无法加载');expect(wrapper.text()).not.toContain('暂无异常订单');wrapper.unmount()
})

const page = (index:number,total=45,revision='v1') => ({items:Array.from({length:Math.min(20,total-(index-1)*20)},(_,i)=>({id:`id-${(index-1)*20+i}`,orderNumber:`TO${(index-1)*20+i}`,exception:{type:'dispatch_exception',reason:'同步失败'}})),total,page:index,pageSize:20,replica:{datasetId:'batch',revision,readMode:'local'}}) as never
async function scrollToEnd(wrapper:Awaited<ReturnType<typeof setup>>){
 const list=wrapper.get('.exception-list')
 Object.defineProperties(list.element,{clientHeight:{value:460,configurable:true},scrollHeight:{value:2100,configurable:true},scrollTop:{value:1640,writable:true,configurable:true}})
 await list.trigger('scroll')
}
it('loads twenty at a time on scroll, shares repeated bottom events and stops at the total',async()=>{
 vi.mocked(getFopOrders).mockImplementation(async query=>page(query.page))
 const wrapper=await setup();await flushPromises();expect(wrapper.findAll('.exception-item')).toHaveLength(20)
 await scrollToEnd(wrapper);await flushPromises();expect(wrapper.findAll('.exception-item')).toHaveLength(40)
 expect(getFopOrders).toHaveBeenLastCalledWith(expect.objectContaining({page:2,pageSize:20}),expect.any(AbortSignal))
 await scrollToEnd(wrapper);await flushPromises();expect(wrapper.findAll('.exception-item')).toHaveLength(45)
 await scrollToEnd(wrapper);await flushPromises();expect(getFopOrders).toHaveBeenCalledTimes(3)
 expect(wrapper.text()).toContain('查看全部');wrapper.unmount()
})
it('keeps loaded cards after a page failure and retries the same page',async()=>{
 vi.mocked(getFopOrders).mockResolvedValueOnce(page(1)).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(page(2))
 const wrapper=await setup();await flushPromises();await scrollToEnd(wrapper);await flushPromises()
 expect(wrapper.findAll('.exception-item')).toHaveLength(20)
 await wrapper.get('.load-more-retry').trigger('click');await flushPromises()
 expect(wrapper.findAll('.exception-item')).toHaveLength(40)
 expect(getFopOrders).toHaveBeenLastCalledWith(expect.objectContaining({page:2}),expect.any(AbortSignal));wrapper.unmount()
})
it('restarts at page one rather than mixing publication versions',async()=>{
 vi.mocked(getFopOrders).mockResolvedValueOnce(page(1,45,'v1')).mockResolvedValueOnce(page(2,45,'v2')).mockResolvedValueOnce(page(1,45,'v2'))
 const wrapper=await setup();await flushPromises();await scrollToEnd(wrapper);await flushPromises()
 expect(wrapper.findAll('.exception-item')).toHaveLength(20)
 expect(getFopOrders).toHaveBeenLastCalledWith(expect.objectContaining({page:1}),expect.any(AbortSignal));wrapper.unmount()
})
it('clears all cards when loading another page reveals revoked access',async()=>{
 vi.mocked(getFopOrders).mockResolvedValueOnce(page(1)).mockRejectedValueOnce({status:403})
 const wrapper=await setup();await flushPromises();await scrollToEnd(wrapper);await flushPromises()
 expect(wrapper.findAll('.exception-item')).toHaveLength(0);expect(wrapper.text()).toContain('暂时无法加载');wrapper.unmount()
})

it('ignores an older pending page after manual refresh and coalesces bottom events',async()=>{
 let resolve!:(result:ReturnType<typeof page>)=>void
 vi.mocked(getFopOrders).mockResolvedValueOnce(page(1)).mockImplementationOnce(()=>new Promise(done=>{resolve=done})).mockResolvedValueOnce(page(1,22,'v2'))
 const wrapper=await setup();await flushPromises();await scrollToEnd(wrapper);await scrollToEnd(wrapper)
 expect(getFopOrders).toHaveBeenCalledTimes(2)
 await wrapper.get('[aria-label="刷新异常订单"]').trigger('click');await flushPromises()
 resolve(page(2));await flushPromises()
 expect(wrapper.findAll('.exception-item')).toHaveLength(20);expect(wrapper.get('.count').text()).toBe('22');wrapper.unmount()
})
it('stops automatic retries on an empty unexpected page without clearing existing rows',async()=>{
 vi.mocked(getFopOrders).mockResolvedValueOnce(page(1)).mockResolvedValueOnce({...page(2) as any,items:[]})
 const wrapper=await setup();await flushPromises();await scrollToEnd(wrapper);await flushPromises();await scrollToEnd(wrapper)
 expect(getFopOrders).toHaveBeenCalledTimes(2);expect(wrapper.findAll('.exception-item')).toHaveLength(20);expect(wrapper.find('.load-more-retry').exists()).toBe(true);wrapper.unmount()
})
