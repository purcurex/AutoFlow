import {mount,flushPromises} from '@vue/test-utils'
import {createMemoryHistory,createRouter} from 'vue-router'
import {beforeEach,it,expect,vi} from 'vitest'
import {i18n} from '@/i18n'
import {invalidateSession} from '@/utils/session'
const api=vi.hoisted(()=>({customers:vi.fn(),customer:vi.fn(),customersForLeads:vi.fn()}))
const outreach=vi.hoisted(()=>({getOutreachTasks:vi.fn(),updateOutreachTask:vi.fn()}))
vi.mock('@/api/opportunities',async original=>({...await original<any>(),opportunitiesApi:api}))
vi.mock('@/api/autoflow',async original=>({...await original<any>(),autoflowApi:outreach}))
vi.mock('@/stores/crm-mock',()=>{throw Error('Customer outreach must not import mock data')})
vi.mock('@/components/layout',()=>({AppLayout:{template:'<main><slot/></main>'}}))
import CustomerDirectory from '@/components/customers/CustomerDirectory.vue'
import OutreachView from '@/views/autoflow/OutreachView.vue'
const customer={id:'c1',sourceId:'100',name:'真实FOP客户',number:'KH100',ownerName:'业务员甲',countryName:'美国',capturedAt:'2026-12-09T01:00:00Z',stores:[{hzkj_shop_id:'s1',hzkj_shop_name:'真实店铺',hzkj_shop_number:'store.example'}]}
const task={id:'t1',leadId:'l1',leadName:'真实线索',customer:{name:'旧演示资料'},channel:'email',status:'draft',contactChannels:[],templateOptions:{quoteMode:'none'},message:'Local draft'}
beforeEach(()=>{vi.clearAllMocks();api.customers.mockResolvedValue({items:[customer],total:31,page:1,pageSize:30});api.customer.mockResolvedValue(customer);api.customersForLeads.mockResolvedValue({items:[{leadId:'l1',customer}]});outreach.getOutreachTasks.mockResolvedValue({items:[task],total:21,page:1,pageSize:20})})
const button=(w:any,label:string)=>w.findAll('button').find((b:any)=>b.text()===label)!
async function page(path='/outreach'){
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/:pathMatch(.*)*',component:{template:'<div/>'}}]});await router.push(path)
 const w=mount(OutreachView,{global:{plugins:[router,i18n]}});await flushPromises();return {w,router}
}
it('opens real synced customer records by default without querying mock or communication tasks',async()=>{
 const {w}=await page();expect(w.text()).toContain(customer.name);expect(outreach.getOutreachTasks).not.toHaveBeenCalled()
 await w.get('.customer-item').trigger('click');await flushPromises();expect(api.customer).toHaveBeenCalledWith('c1');expect(w.text()).toContain('真实店铺');w.unmount()
})
it('queries names and pages locally and clears old detail on new searches',async()=>{
 const w=mount(CustomerDirectory);await flushPromises();await w.get('.customer-item').trigger('click');await flushPromises()
 await w.get('input').setValue('KH100');await w.get('form').trigger('submit');await flushPromises()
 expect(api.customers).toHaveBeenLastCalledWith({search:'KH100',page:1});expect(w.find('.customer-detail').exists()).toBe(false)
 await button(w,'下一页').trigger('click');await flushPromises();expect(api.customers).toHaveBeenLastCalledWith({search:'KH100',page:2});w.unmount()
})
it('clears customer records on session changes and ignores late detail responses',async()=>{
 const w=mount(CustomerDirectory);await flushPromises();let resolve!:(v:unknown)=>void;api.customer.mockReturnValue(new Promise(r=>resolve=r));await w.get('.customer-item').trigger('click')
 invalidateSession();resolve(customer);await flushPromises();expect(w.text()).not.toContain(customer.name);expect(w.text()).not.toContain('真实店铺');w.unmount()
})
it('shows a denied detail as an error and never falls back to cached customer details',async()=>{
 const w=mount(CustomerDirectory);await flushPromises();api.customer.mockRejectedValue({statusCode:404,message:'客户不存在或无权查看'});await w.get('.customer-item').trigger('click');await flushPromises();expect(w.get('[role=alert]').text()).toContain('客户不存在');expect(w.find('.fop-customer-profile').exists()).toBe(false);w.unmount()
})
it('uses explicit customer bindings in real outreach tasks and sends channel filters to the server',async()=>{
 const {w}=await page('/outreach?view=tasks');expect(api.customersForLeads).toHaveBeenCalledWith(['l1']);expect(w.text()).toContain(customer.name);expect(w.text()).not.toContain('旧演示资料')
 await w.get('select').setValue('email');await flushPromises();expect(outreach.getOutreachTasks).toHaveBeenLastCalledWith({page:1,pageSize:20,channel:'email'})
 await button(w,'下一页').trigger('click');await flushPromises();expect(outreach.getOutreachTasks).toHaveBeenLastCalledWith({page:2,pageSize:20,channel:'email'});w.unmount()
})
it('leaves unbound leads unlinked instead of presenting their names as FOP customers',async()=>{
 api.customersForLeads.mockResolvedValue({items:[]});const {w}=await page('/outreach?view=tasks');expect(w.text()).toContain('尚未关联可见的 FOP 客户档案');expect(w.text()).not.toContain('旧演示资料');expect(w.find('.fop-customer-profile').exists()).toBe(false);w.unmount()
})
