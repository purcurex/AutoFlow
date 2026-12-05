import { mount,flushPromises } from '@vue/test-utils'
import { i18n } from '@/i18n'
import { createMemoryHistory,createRouter } from 'vue-router'
import { beforeEach,expect,it,vi } from 'vitest'
const real=vi.hoisted(()=>({options:vi.fn(),list:vi.fn(),get:vi.fn(),create:vi.fn(),listRegisteredLeads:vi.fn()}))
const demo=vi.hoisted(()=>({options:vi.fn(),list:vi.fn(),get:vi.fn(),create:vi.fn(),listRegisteredLeads:vi.fn()}))
vi.mock('@/api/opportunities',async original=>({...await original<any>(),opportunitiesApi:real}))
vi.mock('@/api/autoflow',()=>({autoflowApi:real}))
vi.mock('@/mocks/crm',()=>({crmMockOpportunitiesApi:demo,crmMockAutoflowApi:demo,isCrmMockId:()=>false}))
vi.mock('@/components/layout',()=>({AppLayout:{template:'<main><slot/></main>'}}))
beforeEach(()=>{vi.clearAllMocks();real.options.mockResolvedValue({stages:[],dailyVolumes:[],countries:[],currency:'USD'});real.list.mockResolvedValue({items:[],total:0,owners:[]});real.listRegisteredLeads.mockResolvedValue({items:[],total:0})})
async function render(component:any,path:string){const router=createRouter({history:createMemoryHistory(),routes:[{path:'/:pathMatch(.*)*',component:{template:'<div/>'}}]});await router.push(path);const w=mount(component,{global:{plugins:[router,i18n]}});await flushPromises();return w}
it('mobile opportunity lists call real APIs, without demo fallback',async()=>{const w=await render((await import('@/views/autoflow/OpportunitiesView.vue')).default,'/m/opportunities');expect(real.list).toHaveBeenCalledOnce();expect(demo.list).not.toHaveBeenCalled();expect(w.find('a[href$="/new"]').exists()).toBe(false);w.unmount()})
it('mobile opportunity form is read-only even when mounted outside the route guard',async()=>{const w=await render((await import('@/views/autoflow/OpportunityDetailView.vue')).default,'/m/opportunities/new');expect(real.options).toHaveBeenCalledOnce();expect(real.get).not.toHaveBeenCalled();expect(demo.options).not.toHaveBeenCalled();expect(w.find('[data-test="opportunity-form"]').exists()).toBe(true);expect(w.find('button[type="submit"]').exists()).toBe(false);w.unmount()})
it('mobile lead registration loads real local records with a small page',async()=>{const w=await render((await import('@/components/leads/LeadRegistrationList.vue')).default,'/m/leads');expect(real.listRegisteredLeads).toHaveBeenCalledWith(expect.objectContaining({page:1,pageSize:20}));expect(demo.listRegisteredLeads).not.toHaveBeenCalled();w.unmount()})
