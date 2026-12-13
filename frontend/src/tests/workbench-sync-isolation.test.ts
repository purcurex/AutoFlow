import {invalidateSession} from '@/utils/session'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { useWorkbenchRefresh } from '@/composables/useWorkbenchRefresh'
import { getCollectedSyncJob, getCollectedSyncStatus, getWorkbenchQueryVersion } from '@/api/workbench-replica'
import { clearWorkbenchAccess } from '@/composables/useWorkbenchAccess'
import { setMobileQueryMode } from '@/mobile/query-mode'
vi.mock('@/api/workbench-replica',()=>({getCollectedSyncJob:vi.fn(),getCollectedSyncStatus:vi.fn(),getWorkbenchQueryVersion:vi.fn(),requestCollectedSync:vi.fn()}))
vi.mock('@/composables/useWorkbenchAccess',()=>({clearWorkbenchAccess:vi.fn()}))
let wrapper:ReturnType<typeof mount>|undefined
let finish:(value:any)=>void=()=>{}
afterEach(()=>{wrapper?.unmount();invalidateSession();finish({id:'job',state:'running'});setMobileQueryMode(false);vi.useRealTimers();vi.resetAllMocks()})
it.each(['forbidden','limited','unavailable','hanging'].flatMap(failure=>[
 {failure,mobile:false,pollMs:60000},{failure,mobile:true,pollMs:90000},
]))('keeps local publication independent of $failure sync monitoring (mobile=$mobile)',async ({failure,mobile,pollMs})=>{
 setMobileQueryMode(mobile)
 vi.useFakeTimers()
 const replica=ref({readMode:'local' as const,datasetId:'d',revision:'1',sourceSyncedAt:null})
 const reload=vi.fn(()=>{replica.value={...replica.value,revision:'2'}})
 vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:{id:'job',state:'running',entities:[]}})
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v1',revision:'1',pollAfterMs:5000})
 if(failure==='hanging')vi.mocked(getCollectedSyncJob).mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
 else vi.mocked(getCollectedSyncJob).mockRejectedValue({statusCode:failure==='forbidden'?403:failure==='limited'?429:503})
 wrapper=mount(defineComponent({setup(){useWorkbenchRefresh({replica:computed(()=>replica.value),disabled:computed(()=>false),reload});return{}},template:'<div>本地数据</div>'}))
 await flushPromises()
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'2',pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(pollMs);await flushPromises()
 expect(reload).toHaveBeenCalledTimes(1)
 expect(clearWorkbenchAccess).not.toHaveBeenCalled()
 await vi.advanceTimersByTimeAsync(pollMs);await flushPromises()
 expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(3)
 expect(reload).toHaveBeenCalledTimes(1)
 expect(wrapper.text()).toBe('本地数据')
})
