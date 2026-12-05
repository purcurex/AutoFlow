import { mount,flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { beforeEach,expect,it,vi } from 'vitest'
import { clearWorkbenchCounts } from '@/utils/workbench-counts'
import { invalidateSession } from '@/utils/session'
const mocks=vi.hoisted(()=>({counts:vi.fn(),status:vi.fn(),orders:vi.fn(),refresh:vi.fn(),access:undefined as any,roles:undefined as any,stale:false}))
vi.mock('@/mobile/MobileRevenueCard.vue',()=>({default:{template:'<section>本月收款业绩</section>'}}))
vi.mock('@/stores',()=>({useUserStore:()=>({displayName:'业务用户'})}))
vi.mock('@/components/layout',()=>({AppLayout:{template:'<main><slot/></main>'}}))
vi.mock('@/composables/useWorkbenchAccess',()=>({useWorkbenchAccess:()=>({access:mocks.access,roles:mocks.roles})}))
vi.mock('@/api/workbench-dashboard',async importOriginal=>({...await importOriginal<typeof import('@/api/workbench-dashboard')>(),getWorkbenchDashboardCounts:mocks.counts}))
vi.mock('@/api/workbench-replica',()=>({getWorkbenchReplicaStatus:mocks.status}))
vi.mock('@/api/fop-orders',()=>({getFopOrders:mocks.orders}))
vi.mock('@/utils/analytics-cache',()=>({analyticsIsStale:()=>mocks.stale}))
vi.mock('@/composables/useWorkbenchRefresh',()=>({useWorkbenchRefresh:mocks.refresh}))
import MobileHome from '@/mobile/MobileHome.vue'
const mountHome=()=>mount(MobileHome,{global:{stubs:{RouterLink:{template:'<a><slot/></a>'}}}})
beforeEach(()=>{
 clearWorkbenchCounts();vi.clearAllMocks();mocks.stale=false
 mocks.access=ref({roles:['sales']});mocks.roles=ref(['sales'])
 mocks.counts.mockResolvedValue({queues:{review:178},queueStates:{review:'ready'}})
 mocks.status.mockResolvedValue({datasetId:'local',revision:'1',sourceSyncedAt:'2026-12-04T10:00:00Z',readMode:'local',dataMode:'collected'})
 mocks.orders.mockResolvedValue({total:246,items:[]})
})
it('reuses exception totals on returning home; manual refresh queries local data',async()=>{
 const first=mountHome();await flushPromises();expect(mocks.counts).toHaveBeenLastCalledWith({force:false});expect(first.get('.mobile-task-count').text()).toBe('178');first.unmount()
 const second=mountHome();await flushPromises();expect(mocks.orders).toHaveBeenCalledTimes(1)
 mocks.orders.mockResolvedValue({total:240,items:[]})
 await second.get('[aria-label="刷新本地数据"]').trigger('click');await flushPromises()
 expect(mocks.counts).toHaveBeenLastCalledWith({force:true});expect(mocks.orders).toHaveBeenCalledTimes(2);expect(second.get('.mobile-exception').text()).toContain('240')
 expect(mocks.orders).toHaveBeenLastCalledWith({queue:'exceptions',page:1,pageSize:1,projection:'count'},expect.any(AbortSignal));second.unmount()
})
it('validates local authorization/version before reusing exception counts',async()=>{
 let done!:(v:unknown)=>void;mocks.counts.mockReturnValue(new Promise(resolve=>{done=resolve}))
 const wrapper=mountHome();await flushPromises();expect(mocks.orders).not.toHaveBeenCalled()
 done({queues:{review:2}});await flushPromises();expect(mocks.orders).toHaveBeenCalledOnce();wrapper.unmount()
})
it('does not query or show sales exceptions without sales access',async()=>{
 mocks.roles.value=['dispatch'];const wrapper=mountHome();await flushPromises()
 expect(mocks.orders).not.toHaveBeenCalled();expect(wrapper.find('.mobile-exception').exists()).toBe(false);wrapper.unmount()
})
it('keeps failed counts unknown and exposes local recovery delay',async()=>{
 mocks.orders.mockRejectedValue({statusCode:503});const wrapper=mountHome();await flushPromises()
 expect(wrapper.get('.mobile-task-count').text()).toBe('—');expect(wrapper.find('[role="alert"]').exists()).toBe(true)
 expect(mocks.refresh.mock.calls[0]![0].retryAfterMs.value).toBe(10000);wrapper.unmount()
})
it('labels cached fallback and schedules local recovery',async()=>{
 mocks.stale=true;const wrapper=mountHome();await flushPromises()
 expect(wrapper.get('[role="status"]').text()).toContain('上次查询结果');expect(mocks.refresh.mock.calls[0]![0].retryAfterMs.value).toBe(10000);wrapper.unmount()
})
it('discards the old account response before fetching more data',async()=>{
 let done!:(v:unknown)=>void;mocks.counts.mockReturnValue(new Promise(resolve=>{done=resolve}))
 const wrapper=mountHome();await flushPromises();invalidateSession();done({queues:{review:999}});await flushPromises()
 expect(wrapper.text()).not.toContain('999');expect(mocks.orders).not.toHaveBeenCalled();wrapper.unmount()
})

it('never presents demo data as real local business data',async()=>{
 mocks.status.mockResolvedValue({readMode:'local',dataMode:'mock'})
 const wrapper=mountHome();await flushPromises()
 expect(wrapper.get('.mobile-task-count').text()).toBe('—');expect(wrapper.get('[role="alert"]').text()).toContain('真实业务数据尚未就绪')
 expect(mocks.orders).not.toHaveBeenCalled();wrapper.unmount()
})

it('does not reload identical access snapshots during navigation',async()=>{
 const wrapper=mountHome();await flushPromises();mocks.access.value={roles:['sales']};await flushPromises()
 expect(mocks.counts).toHaveBeenCalledOnce();wrapper.unmount()
})
it('stops follow-up requests after leaving the home page',async()=>{
 let done!:(v:unknown)=>void;mocks.counts.mockReturnValue(new Promise(resolve=>{done=resolve}))
 const wrapper=mountHome();await flushPromises();wrapper.unmount();done({queues:{review:123}});await flushPromises()
 expect(mocks.orders).not.toHaveBeenCalled()
 expect(mocks.status.mock.calls[0]![0].aborted).toBe(true)
})

it('retains the last successful same-account counts while a local refresh is unavailable',async()=>{
 const wrapper=mountHome();await flushPromises();mocks.counts.mockRejectedValue({statusCode:503})
 await wrapper.get('[aria-label="刷新本地数据"]').trigger('click');await flushPromises()
 expect(wrapper.get('.mobile-task-count').text()).toBe('178');expect(wrapper.get('[role="status"]').text()).toContain('上次查询结果');wrapper.unmount()
})
