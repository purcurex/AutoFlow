import {invalidateSession} from '@/utils/session'
import {isMobileQueryMode} from '@/mobile/query-mode'
vi.mock('@/mobile/query-mode',()=>({isMobileQueryMode:vi.fn(()=>false)}))
import {mount,flushPromises} from '@vue/test-utils'
import {computed,defineComponent,ref} from 'vue'
import {createI18n} from 'vue-i18n'
import {beforeEach,afterEach,it,expect,vi} from 'vitest'
import {useWorkbenchRefresh} from '@/composables/useWorkbenchRefresh'
import WorkbenchRefreshControl from '@/components/autoflow/WorkbenchRefreshControl.vue'
import {getWorkbenchQueryVersion,getCollectedSyncStatus,requestCollectedSync,getCollectedSyncJob} from '@/api/workbench-replica'
vi.mock('@/api/workbench-replica',()=>({getWorkbenchQueryVersion:vi.fn(),getCollectedSyncStatus:vi.fn(),requestCollectedSync:vi.fn(),getCollectedSyncJob:vi.fn()}))
beforeEach(()=>{invalidateSession();vi.useFakeTimers();vi.resetAllMocks();vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v1',revision:'r1',publishing:false,pollAfterMs:5000});vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:null})})
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks()})
function setup(){const busy=ref(false),replica=ref<any>({readMode:'local',dataMode:'collected',revision:'r1'}),reload=vi.fn(),local=vi.fn();const Host=defineComponent({components:{WorkbenchRefreshControl},setup(){useWorkbenchRefresh({replica:computed(()=>replica.value),disabled:computed(()=>busy.value),reload});return{local}},template:'<WorkbenchRefreshControl @refresh="local" />'});const w=mount(Host,{global:{plugins:[createI18n({legacy:false,locale:'zh-CN',messages:{}})]}});return{w,busy,replica,reload,local}}
it('refreshes only an affected resource after publication, and once for its revision',async()=>{
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v1',authorizationVersion:'auth',revision:'r1',dataVersions:{stock:'s1',freight:'f1'},pollAfterMs:5000})
 const {w,replica,reload,busy}=setup();replica.value={readMode:'local',revision:'r1',resource:'stock',dataVersion:'s1'}
 await flushPromises()
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',authorizationVersion:'auth',revision:'r2',dataVersions:{stock:'s1',freight:'f2'},pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(60000);expect(reload).not.toHaveBeenCalled()
 reload.mockImplementation(()=>{busy.value=true})
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v3',authorizationVersion:'auth',revision:'r3',dataVersions:{stock:'s2',freight:'f2'},pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(60000);expect(reload).toHaveBeenCalledTimes(1)
 replica.value={readMode:'local',revision:'r3',resource:'stock',dataVersion:'s2'};busy.value=false;await flushPromises()
 await vi.advanceTimersByTimeAsync(180000);expect(reload).toHaveBeenCalledTimes(1);w.unmount()
})
it('merges explicit collection into the single refresh button, with no source call on mount',async()=>{
 const {w,local,reload}=setup();await flushPromises();expect(w.findAll('button')).toHaveLength(1);expect(requestCollectedSync).not.toHaveBeenCalled()
 vi.mocked(requestCollectedSync).mockResolvedValue({id:'job',state:'running',entities:[]});vi.mocked(getCollectedSyncJob).mockResolvedValue({id:'job',state:'succeeded',entities:[]})
 await w.get('button').trigger('click');await flushPromises();expect(local).toHaveBeenCalledTimes(1);expect(requestCollectedSync).toHaveBeenCalledTimes(1)
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:false,pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(60000);await flushPromises();expect(reload).toHaveBeenCalledTimes(1);w.unmount()
})
it('updates local rows once per version and defers while the list is busy',async()=>{
 const {w,reload,busy}=setup();await flushPromises();busy.value=true
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:false,pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(60000);expect(reload).not.toHaveBeenCalled();busy.value=false;await flushPromises();expect(reload).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(120000);expect(reload).toHaveBeenCalledTimes(1);expect(requestCollectedSync).not.toHaveBeenCalled();w.unmount()
})
it('stops local polling when hidden, resumes on visibility, and cleans up on unmount',async()=>{
 const {w}=setup();await flushPromises();const n=vi.mocked(getWorkbenchQueryVersion).mock.calls.length
 vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');document.dispatchEvent(new Event('visibilitychange'));await vi.advanceTimersByTimeAsync(120000);expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(n)
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');document.dispatchEvent(new Event('visibilitychange'));await flushPromises();expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(n+1)
 w.unmount();await vi.advanceTimersByTimeAsync(120000);expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(n+1)
})
it('retries the same local version after a list reload fails without changing its replica',async()=>{
 const {w,reload,busy,replica}=setup();await flushPromises()
 reload.mockImplementation(()=>{busy.value=true})
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:false,pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(60000);await flushPromises();expect(reload).toHaveBeenCalledTimes(1)
 busy.value=false;await flushPromises();expect(reload).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(60000);await flushPromises();expect(reload).toHaveBeenCalledTimes(2)
 replica.value={readMode:'local',dataMode:'collected',revision:'r2'};busy.value=false;await flushPromises()
 await vi.advanceTimersByTimeAsync(120000);expect(reload).toHaveBeenCalledTimes(2);w.unmount()
})
it('allows employee collection while deferring a publishing projection',async()=>{
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:true,pollAfterMs:5000})
 vi.mocked(requestCollectedSync).mockResolvedValue({id:'job',state:'pending',entities:[]});const {w,local,reload}=setup();await flushPromises();await w.get('button').trigger('click');await flushPromises();expect(local).toHaveBeenCalledTimes(1);expect(requestCollectedSync).toHaveBeenCalledTimes(1);expect(reload).not.toHaveBeenCalled();w.unmount()
})
it('backs off failed local checks without submitting source work',async()=>{
 vi.mocked(getWorkbenchQueryVersion).mockRejectedValueOnce(Error('network'))
 const {w}=setup();await flushPromises();expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(60000);expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(60000);expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(2);expect(requestCollectedSync).not.toHaveBeenCalled();w.unmount()
})
it('rechecks the loaded snapshot on the first poll to cover a publication during page loading',async()=>{
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:false,pollAfterMs:5000})
 const {w,reload}=setup();await flushPromises();expect(reload).toHaveBeenCalledTimes(1);w.unmount()
})
it('never overlaps slow local checks',async()=>{
 let resolve!:(v:any)=>void;vi.mocked(getWorkbenchQueryVersion).mockImplementationOnce(()=>new Promise(r=>resolve=r))
 const {w}=setup();await flushPromises();document.dispatchEvent(new Event('visibilitychange'));await vi.advanceTimersByTimeAsync(20000)
 expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(1);resolve({available:true,version:'v1',revision:'r1',publishing:false});await flushPromises();w.unmount()
})
it('holds a changed version during interaction and applies it after the interaction ends',async()=>{
 let interacting=true
 const reload=vi.fn(),replica=computed<any>(()=>({readMode:'local',dataMode:'collected',revision:'r1'}))
 const Host=defineComponent({setup(){useWorkbenchRefresh({replica,disabled:computed(()=>false),reload},()=>interacting);return()=>null}})
 const w=mount(Host);await flushPromises()
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:false,pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(60000);expect(reload).not.toHaveBeenCalled()
 interacting=false;await vi.advanceTimersByTimeAsync(60000);expect(reload).toHaveBeenCalledTimes(1);expect(requestCollectedSync).not.toHaveBeenCalled();w.unmount()
})

it('shows a short completion notice without error or pending record counts',async()=>{
 vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:{id:'done',state:'succeeded',pendingProjection:761,entities:[]}})
 const {w}=setup();await flushPromises();expect(w.text()).toContain('采集完成');expect(w.text()).not.toContain('761');expect(w.find('.sync-notice').exists()).toBe(false);w.unmount()
})
it('ignores manual clicks while the current task poll is unresolved',async()=>{
 vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:{id:'old',state:'running',entities:[]}})
 let resolve!:(v:any)=>void;vi.mocked(getCollectedSyncJob).mockImplementationOnce(()=>new Promise(r=>resolve=r))
 const {w}=setup();await flushPromises();await vi.advanceTimersByTimeAsync(60000)
 vi.mocked(requestCollectedSync).mockResolvedValue({id:'next',state:'pending',entities:[]});await w.get('button').trigger('click');await flushPromises()
 expect(requestCollectedSync).not.toHaveBeenCalled();expect(w.text()).toContain('同步进行中');
 resolve({id:'old',state:'succeeded',entities:[]});await flushPromises();expect(w.text()).toContain('采集完成');w.unmount()
})
it('stops polling a cancelled queue receipt without resubmitting or claiming completion',async()=>{
 vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:{id:'expired',state:'cancelled' as any,sharedState:'waiting' as any,entities:[]}})
 const {w,reload}=setup();await flushPromises();expect(w.text()).toContain('未启动');expect(w.text()).not.toContain('采集完成')
 await vi.advanceTimersByTimeAsync(15000);expect(getCollectedSyncJob).not.toHaveBeenCalled();expect(requestCollectedSync).not.toHaveBeenCalled();expect(reload).not.toHaveBeenCalled();w.unmount()
})

it('shows the current shared task as syncing when another user already started it',async()=>{
 vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:{id:'shared',state:'running',entities:[]}})
 vi.mocked(requestCollectedSync).mockResolvedValue({id:'shared',state:'running',entities:[]})
 const {w}=setup();await flushPromises();expect(w.text()).toContain('同步进行中')
 await w.get('button').trigger('click');await flushPromises();expect(w.text()).toContain('同步进行中');expect(w.text()).not.toContain('排队');w.unmount()
})
it('bounds quick startup confirmations and never polls an old cancelled receipt',async()=>{
 vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:{id:'start',state:'pending',entities:[]}})
 vi.mocked(getCollectedSyncJob).mockResolvedValue({id:'start',state:'pending',entities:[]})
 const {w}=setup();await flushPromises();await vi.advanceTimersByTimeAsync(6000);expect(getCollectedSyncJob).toHaveBeenCalledTimes(3)
 await vi.advanceTimersByTimeAsync(53000);expect(getCollectedSyncJob).toHaveBeenCalledTimes(3)
 vi.mocked(getCollectedSyncJob).mockResolvedValue({id:'start',state:'cancelled',entities:[]})
 await vi.advanceTimersByTimeAsync(1000);expect(w.text()).toContain('未启动')
 await vi.advanceTimersByTimeAsync(180000);expect(getCollectedSyncJob).toHaveBeenCalledTimes(4);expect(requestCollectedSync).not.toHaveBeenCalled();w.unmount()
})

it('recovers an initial version conflict without a replica, after publication, using only local reads',async()=>{
 const busy=ref(false),replica=ref<any>(),retryAfterMs=ref<number>(),reload=vi.fn(()=>{busy.value=true})
 const Host=defineComponent({setup(){useWorkbenchRefresh({replica:computed(()=>replica.value),disabled:computed(()=>busy.value),retryAfterMs:computed(()=>retryAfterMs.value),reload});return()=>null}})
 const w=mount(Host);await flushPromises();expect(reload).not.toHaveBeenCalled()
 retryAfterMs.value=5000
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:true,pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(120000);expect(reload).not.toHaveBeenCalled()
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:false,pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(60000);expect(reload).toHaveBeenCalledTimes(1)
 replica.value={readMode:'local',dataMode:'collected',revision:'r2'};retryAfterMs.value=undefined;busy.value=false;await flushPromises()
 await vi.advanceTimersByTimeAsync(120000);expect(reload).toHaveBeenCalledTimes(1);expect(requestCollectedSync).not.toHaveBeenCalled();w.unmount()
})
it('waits through local rate limiting and retries at a bounded cadence until recovery',async()=>{
 const busy=ref(false),retryAfterMs=ref<number>(60000),reload=vi.fn(()=>{busy.value=true})
 const Host=defineComponent({setup(){useWorkbenchRefresh({replica:computed(()=>undefined),disabled:computed(()=>busy.value),retryAfterMs:computed(()=>retryAfterMs.value),reload});return()=>null}})
 const w=mount(Host);await flushPromises()
 await vi.advanceTimersByTimeAsync(55000);expect(reload).not.toHaveBeenCalled()
 for(let i=1;i<=3;i++){
  await vi.advanceTimersByTimeAsync(i===1?5000:60000);expect(reload).toHaveBeenCalledTimes(i)
  busy.value=false;await flushPromises()
 }
 await vi.advanceTimersByTimeAsync(55000);expect(reload).toHaveBeenCalledTimes(3);await vi.advanceTimersByTimeAsync(5000);expect(reload).toHaveBeenCalledTimes(4);w.unmount()
})

it('checks local versions every ninety seconds on mobile without source collection',async()=>{
 vi.mocked(isMobileQueryMode).mockReturnValue(true)
 const {w}=setup();await flushPromises();expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(89999);expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(1);expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(2)
 expect(requestCollectedSync).not.toHaveBeenCalled();w.unmount()
})

it('retains the current display throughout publication then reloads once on success',async()=>{
 const {w,reload,replica}=setup();await flushPromises()
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:true,pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(180000);expect(reload).not.toHaveBeenCalled()
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:false,pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(60000);expect(reload).toHaveBeenCalledOnce()
 replica.value={readMode:'local',revision:'r2'};await vi.advanceTimersByTimeAsync(180000);expect(reload).toHaveBeenCalledOnce();w.unmount()
})
it('does not requery unchanged local data because a source sync failed',async()=>{
 vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:{id:'bad',state:'running',entities:[]}})
 vi.mocked(getCollectedSyncJob).mockResolvedValue({id:'bad',state:'failed',entities:[]})
 const {w,reload}=setup();await flushPromises();await vi.advanceTimersByTimeAsync(60000)
 expect(reload).not.toHaveBeenCalled();w.unmount()
})

it('mobile refresh queries the local view without submitting a FOP sync job',async()=>{
 vi.mocked(isMobileQueryMode).mockReturnValue(true)
 const {w,local}=setup();await flushPromises()
 await w.get('button').trigger('click');await flushPromises()
 expect(local).toHaveBeenCalledOnce();expect(requestCollectedSync).not.toHaveBeenCalled()
 w.unmount()
})

it('does not query twice when sync completion and local publication are observed together',async()=>{
 vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:{id:'job',state:'running',entities:[]}})
 vi.mocked(getCollectedSyncJob).mockResolvedValue({id:'job',state:'succeeded',entities:[]})
 const {w,reload,replica}=setup();await flushPromises()
 reload.mockImplementation(()=>{replica.value={readMode:'local',revision:'r2'}})
 vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:false,pollAfterMs:5000})
 await vi.advanceTimersByTimeAsync(60000);expect(reload).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(120000);expect(reload).toHaveBeenCalledTimes(1)
 w.unmount()
})

it('does not poll PC again before sixty seconds even if the server suggests five',async()=>{
 const {w}=setup();await flushPromises();await vi.advanceTimersByTimeAsync(59999);expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(1);await vi.advanceTimersByTimeAsync(1);expect(getWorkbenchQueryVersion).toHaveBeenCalledTimes(2);w.unmount()
})

it('shares the in-flight submission across mounted entry points and ignores repeated clicks',async()=>{
 let finish!:(v:any)=>void
 vi.mocked(requestCollectedSync).mockImplementation(()=>new Promise(r=>{finish=r}))
 const a=setup(),b=setup();await flushPromises()
 await a.w.get('button').trigger('click');await b.w.get('button').trigger('click');await flushPromises()
 expect(requestCollectedSync).toHaveBeenCalledTimes(1)
 finish({id:'shared',state:'running',entities:[]});await flushPromises()
 expect(a.w.text()).toContain('同步进行中');expect(b.w.text()).toContain('同步进行中')
 const calls=a.local.mock.calls.length+b.local.mock.calls.length
 await a.w.get('button').trigger('click');await b.w.get('button').trigger('click');await flushPromises()
 expect(requestCollectedSync).toHaveBeenCalledTimes(1)
 expect(a.local.mock.calls.length+b.local.mock.calls.length).toBe(calls)
 a.w.unmount();b.w.unmount()
})

it('keeps the original task when leaving one page and entering another',async()=>{
 vi.mocked(requestCollectedSync).mockResolvedValue({id:'shared',state:'running',entities:[]})
 vi.mocked(getCollectedSyncJob).mockResolvedValue({id:'shared',state:'running',entities:[]})
 const first=setup();await flushPromises();await first.w.get('button').trigger('click');await flushPromises();first.w.unmount()
 const second=setup();await flushPromises()
 expect(second.w.text()).toContain('同步进行中');expect(second.w.get('button').attributes('disabled')).toBeDefined()
 await second.w.get('button').trigger('click');await flushPromises()
 expect(requestCollectedSync).toHaveBeenCalledTimes(1);expect(second.local).not.toHaveBeenCalled();second.w.unmount()
})
