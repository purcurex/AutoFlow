import {afterEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import {computed,defineComponent,h,onMounted,ref} from 'vue'
import {createRouter,createMemoryHistory} from 'vue-router'
import App from '@/App.vue'
import {useWorkbenchRefresh} from '@/composables/useWorkbenchRefresh'
import {getWorkbenchQueryVersion,getCollectedSyncStatus} from '@/api/workbench-replica'
vi.mock('@/api/workbench-replica',()=>({getWorkbenchQueryVersion:vi.fn(),getCollectedSyncStatus:vi.fn(),getCollectedSyncJob:vi.fn(),requestCollectedSync:vi.fn()}))
import {useRetainedWorkbenchRoute} from '@/composables/useRetainedWorkbenchRoute'
import {observeWorkbenchAuthorization,discardRetainedWorkbench} from '@/utils/retained-workbench'
import {createI18n} from 'vue-i18n'
import InfoTip from '@/components/ui/InfoTip.vue'
import OrderProductImage from '@/components/autoflow/OrderProductImage.vue'
import OrganizationModal from '@/components/admin/OrganizationModal.vue'
import {invalidateSession} from '@/utils/session'
let wrapper:ReturnType<typeof mount>|undefined
afterEach(()=>{wrapper?.unmount();invalidateSession();vi.useRealTimers();vi.resetAllMocks()})
it('keeps the workbench mounted and freezes its route while dashboard is open',async()=>{
 const mounted=vi.fn()
 const View=defineComponent({name:'WorkbenchView',setup(){const route=useRetainedWorkbenchRoute();onMounted(mounted);return()=>h('main',{'data-test':'retained'},String(route.query.page||1))}})
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/workbench/:role',name:'RoleWorkbench',component:View},{path:'/dashboard',name:'FopDashboard',component:{template:'<main>Dashboard</main>'}}]})
 await router.push('/workbench/sales?page=2');wrapper=mount(App,{global:{plugins:[router]}});await flushPromises()
 const original=wrapper.get('[data-test=retained]').element
 observeWorkbenchAuthorization({available:true,authorizationVersion:'a1',version:'v1'})
 await router.push('/dashboard');await flushPromises();expect(original.textContent).toBe('2')
 await router.push('/workbench/sales?page=2');await flushPromises()
 expect(wrapper.get('[data-test=retained]').element).toBe(original);expect(mounted).toHaveBeenCalledTimes(1)
 observeWorkbenchAuthorization({available:true,authorizationVersion:'a1',version:'v2'});await flushPromises();expect(mounted).toHaveBeenCalledTimes(1)
 await router.push('/dashboard');observeWorkbenchAuthorization({available:true,authorizationVersion:'a2',version:'v3'});await flushPromises()
 await router.push('/workbench/sales?page=2');await flushPromises();expect(mounted).toHaveBeenCalledTimes(2)
 discardRetainedWorkbench();await flushPromises();expect(mounted).toHaveBeenCalledTimes(3)
})

it('pauses polling off-screen and does not reload unchanged data on return',async()=>{
 vi.useFakeTimers()
 const snapshot=ref({readMode:'local' as const,datasetId:'d',revision:'r1',sourceSyncedAt:null,resource:'fulfillment',dataVersion:'d1'})
 const reload=vi.fn(()=>{snapshot.value={...snapshot.value,revision:'r2',dataVersion:'d2'}})
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'a1:d1',authorizationVersion:'a1',revision:'r1',dataVersions:{fulfillment:'d1'},pollAfterMs:60000})
 vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true})
 const View=defineComponent({name:'WorkbenchView',setup(){useRetainedWorkbenchRoute();useWorkbenchRefresh({replica:computed(()=>snapshot.value),disabled:computed(()=>false),reload});return()=>h('main','Cached rows')}})
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/workbench/sales',name:'RoleWorkbench',component:View},{path:'/dashboard',name:'FopDashboard',component:{template:'<main>Dashboard</main>'}}]})
 await router.push('/workbench/sales');wrapper=mount(App,{global:{plugins:[router]}});await flushPromises()
 await router.push('/dashboard');await flushPromises();const checks=vi.mocked(getWorkbenchQueryVersion).mock.calls.length
 await vi.advanceTimersByTimeAsync(180000);expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(checks)
 await router.push('/workbench/sales');await flushPromises();expect(reload).not.toHaveBeenCalled();expect(wrapper.text()).toBe('Cached rows')
 await router.push('/dashboard');await flushPromises()
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'a1:d2',authorizationVersion:'a1',revision:'r2',dataVersions:{fulfillment:'d2'},pollAfterMs:60000})
 await router.push('/workbench/sales');await flushPromises();expect(reload).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(60000);await flushPromises();expect(reload).toHaveBeenCalledTimes(1)
})

it('closes teleported business dialogs and previews when leaving the retained workbench',async()=>{
 const View=defineComponent({name:'WorkbenchView',setup(){const dialog=ref(true);return()=>h('main',[h(InfoTip,{label:'金额说明'},{default:()=> '金额明细'}),h(OrderProductImage,{src:'/product.png',name:'商品'}),dialog.value?h(OrganizationModal,{title:'明细',onClose:()=>{dialog.value=false}}):null])}})
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/workbench/sales',name:'RoleWorkbench',component:View},{path:'/dashboard',name:'FopDashboard',component:{template:'<main>Dashboard</main>'}}]})
 await router.push('/workbench/sales');wrapper=mount(App,{attachTo:document.body,global:{plugins:[router,createI18n({legacy:false,locale:'zh-CN',messages:{}})]}});await flushPromises()
 await wrapper.get('.info-tip-trigger').trigger('click');await wrapper.get('.product-image-trigger').trigger('click');await flushPromises()
 expect(document.querySelectorAll('[role=tooltip]')).toHaveLength(2);expect(document.querySelector('dialog')).not.toBeNull()
 await router.push('/dashboard');await flushPromises()
 expect(document.querySelectorAll('[role=tooltip]')).toHaveLength(0);expect(document.querySelector('dialog')).toBeNull()
 await router.push('/workbench/sales');await flushPromises();expect(document.querySelector('dialog')).toBeNull()
})
