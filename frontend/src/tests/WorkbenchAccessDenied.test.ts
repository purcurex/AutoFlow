import {mount,flushPromises} from '@vue/test-utils'
import {createRouter,createMemoryHistory} from 'vue-router'
import {createI18n} from 'vue-i18n'
import {afterEach,expect,it,vi} from 'vitest'
import WorkbenchAccessDenied from '@/views/WorkbenchAccessDenied.vue'
vi.mock('@/components/layout',()=>({AppLayout:{template:'<slot />'}}))
afterEach(()=>vi.useRealTimers())
async function setup(query:Record<string,string>={}){
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/workbench-access-denied',name:'WorkbenchAccessDenied',component:WorkbenchAccessDenied,meta:{requiresAuth:true}},{path:'/workbench/sales',component:{template:'<div />'},meta:{requiresAuth:true}},{path:'/',component:{template:'<div />'},meta:{requiresAuth:true}},{path:'/dashboard',component:{template:'<div />'},meta:{requiresAuth:true}}]})
 await router.push({name:'WorkbenchAccessDenied',query})
 const wrapper=mount(WorkbenchAccessDenied,{global:{plugins:[router,createI18n({legacy:false,locale:'zh-CN',messages:{}})]}})
 return {wrapper,router}
}
it('retries a temporary local failure and restores the exact list filters',async()=>{
 vi.useFakeTimers()
 const {wrapper,router}=await setup({reason:'unavailable',redirect:'/workbench/sales?queue=review&search=TO123&page=2',retry:'10000'})
 expect(wrapper.text()).toContain('本地服务暂时未响应');expect(wrapper.text()).not.toContain('没有此工作台的访问权限')
 await vi.advanceTimersByTimeAsync(10000);await flushPromises()
 expect(router.currentRoute.value.fullPath).toBe('/workbench/sales?queue=review&search=TO123&page=2');wrapper.unmount()
})
it('keeps real permission denial without automatic retry',async()=>{
 vi.useFakeTimers();const {wrapper,router}=await setup()
 await vi.advanceTimersByTimeAsync(60000)
 expect(wrapper.text()).toContain('没有此工作台的访问权限');expect(router.currentRoute.value.name).toBe('WorkbenchAccessDenied');wrapper.unmount()
})
it('stops recovery after leaving the page',async()=>{
 vi.useFakeTimers();const {wrapper,router}=await setup({reason:'unavailable',redirect:'/workbench/sales?queue=review',retry:'10000'})
 const replace=vi.spyOn(router,'replace')
 wrapper.unmount();await vi.advanceTimersByTimeAsync(10000)
 expect(replace).not.toHaveBeenCalled()
})
it('does not follow an external retry target',async()=>{
 const {wrapper,router}=await setup({reason:'unavailable',redirect:'//external.invalid/path',retry:'0'})
 await wrapper.get('button').trigger('click');await flushPromises()
 expect(router.currentRoute.value.path).toBe('/');wrapper.unmount()
})
