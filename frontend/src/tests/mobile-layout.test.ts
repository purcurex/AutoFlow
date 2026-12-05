import {mount,flushPromises} from '@vue/test-utils'
import {ref} from 'vue'
import {beforeEach,expect,it,vi} from 'vitest'
const mocks=vi.hoisted(()=>({fetch:vi.fn(),refresh:vi.fn(),access:undefined as any}))
vi.mock('@/stores',()=>({useUserStore:()=>({isLoggedIn:false,fetchUser:mocks.fetch})}))
vi.mock('@/composables/useWorkbenchAccess',()=>({useWorkbenchAccess:()=>({access:mocks.access}),refreshWorkbenchAccess:()=>mocks.refresh()}))
vi.mock('vue-router',()=>({useRoute:()=>({path:'/m',fullPath:'/m',params:{},query:{}}),useRouter:()=>({options:{history:{state:{}}},push:vi.fn()})}))
vi.mock('@/components/ui',()=>({BrandLogo:{template:'<span>Brand</span>'}}))
vi.mock('@/components/layout/DataDisplayScopeSwitch.vue',()=>({default:{template:'<span />'}}))
import MobileLayout from '../mobile/MobileLayout.vue'
beforeEach(()=>{mocks.access=ref(undefined);mocks.fetch.mockReset();mocks.refresh.mockReset().mockImplementation(async()=>{mocks.access.value={roles:['sales']}})})
it('rehydrates the profile even when the Pinia store is initially empty',async()=>{
 const wrapper=mount(MobileLayout,{global:{stubs:{RouterLink:{template:'<a><slot/></a>'}}},slots:{default:'Real page'}});await flushPromises()
 expect(mocks.fetch).toHaveBeenCalledOnce();wrapper.unmount()
})
it('restores cleared access on scope remount without navigation',async()=>{
 const wrapper=mount(MobileLayout,{global:{stubs:{RouterLink:{template:'<a><slot/></a>'}}},slots:{default:'Real page'}});await flushPromises()
 expect(mocks.refresh).toHaveBeenCalledOnce();expect(wrapper.text()).toContain('Real page');wrapper.unmount()
})
it('shows an exception reason on tap without relying on hover',async()=>{
 mocks.access.value={roles:['sales']}
 const wrapper=mount(MobileLayout,{global:{stubs:{RouterLink:{template:'<a><slot/></a>'}}},slots:{default:'<span class="exception-type-badge" data-app-tooltip="收款日期为空">订单异常</span>'}});await flushPromises()
 await wrapper.get('.exception-type-badge').trigger('click');expect(wrapper.get('[role="dialog"]').text()).toContain('收款日期为空')
 await wrapper.get('[role="dialog"] button').trigger('click');expect(wrapper.find('[role="dialog"]').exists()).toBe(false);wrapper.unmount()
})
it('always renders the brand and has no scope selector',async()=>{
 const wrapper=mount(MobileLayout,{global:{stubs:{RouterLink:{template:'<a><slot/></a>'}}}});await flushPromises()
 expect(wrapper.text()).toContain('Brand');expect(wrapper.find('[aria-label="全局数据展示范围"]').exists()).toBe(false);wrapper.unmount()
})
