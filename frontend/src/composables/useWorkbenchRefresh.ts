import { isMobileQueryMode } from '@/mobile/query-mode'
import { createRequestId } from '@/utils/request-id'
import { computed, onActivated, onDeactivated, onBeforeUnmount, onMounted, provide, ref, watch, type ComputedRef, type InjectionKey } from 'vue'
import { getWorkbenchQueryVersion, getCollectedSyncStatus, requestCollectedSync, getCollectedSyncJob, type CollectedSyncJob, type WorkbenchReplicaSnapshot } from '@/api/workbench-replica'
import { captureSession, isCurrentSession, onSessionReset } from '@/utils/session'
import { clearWorkbenchAccess } from '@/composables/useWorkbenchAccess'
export interface WorkbenchRefreshActions { request:()=>Promise<void>; syncing:ComputedRef<boolean>; notice:ComputedRef<string>; error:ComputedRef<boolean>; automatic:ComputedRef<boolean> }
export const workbenchRefreshActions:InjectionKey<WorkbenchRefreshActions>=Symbol('workbenchRefreshActions')
type List={replica:ComputedRef<WorkbenchReplicaSnapshot|undefined>;disabled:ComputedRef<boolean>;retryAfterMs?:ComputedRef<number|undefined>;reload:()=>void}
/** Poll only the local version; source collection is exclusively an explicit authorized user action. */
export function useWorkbenchRefresh(list:List,interacting:()=>boolean=()=>false){
 const job=ref<CollectedSyncJob>(),submitting=ref(false),notice=ref(''),error=ref(false),automatic=ref(false)
 const active=computed(()=>job.value?.state==='pending'||job.value?.state==='running'||job.value?.state==='cancelled'&&job.value.sharedState==='running')
 let jobChecking=false,inactive=false
 let lastJobRead=0,disposed=false,checking=false,timer:ReturnType<typeof setTimeout>|undefined,failures=0,version:string|undefined,pending:string|undefined,attempted:string|undefined,publishing=false,requestKey:string|undefined
 const controller=new AbortController(),session=captureSession()
 const minPollMs=isMobileQueryMode()?90000:60000
 let pollMs=minPollMs
 let reloadRevision:string|undefined,awaitingReload=false,recoveryAttempts=0,retryNotBefore=0
 watch(()=>list.retryAfterMs?.value,delay=>{if(delay)retryNotBefore=Date.now()+delay;else recoveryAttempts=0},{immediate:true})
 const valid=()=>!disposed&&!inactive&&!controller.signal.aborted&&isCurrentSession(session)
 const visible=()=>document.visibilityState!=='hidden'&&navigator.onLine!==false
 function flush(){
  const recovering=!!list.retryAfterMs?.value
  if(!valid()||!visible()||publishing||!pending||list.disabled.value||interacting())return
  if(recovering){if(Date.now()<retryNotBefore)return;recoveryAttempts++}
  else if(pending===attempted||!list.replica.value)return
  attempted=pending;pending=undefined;reloadRevision=list.replica.value?.revision;awaitingReload=true;list.reload()
 }
 // Job success is telemetry; only a published local revision invalidates queries.
 function accept(next:CollectedSyncJob,initial=false){
  job.value=next
  if(next.state==='cancelled'){
   const shared=next.sharedState??'waiting';error.value=shared==='failed'||shared==='unavailable'
   notice.value=({running:'syncing',waiting:'waiting_shared',completed:'synced',failed:'sync_failed',unavailable:'sync_unavailable'} as const)[shared]
   if(initial)lastJobRead=Date.now()
   return
  }
  if(next.state==='succeeded'||next.state==='failed'){
   error.value=next.state==='failed'
   notice.value=error.value?'sync_failed':'synced'
  }else{error.value=false;notice.value=next.state==='pending'?'queued':'syncing'}
 }
 function schedule(){clearTimeout(timer);if(valid()&&visible())timer=setTimeout(()=>void check(),Math.min(300000,pollMs*2**Math.min(failures,4)))}
 async function check(){
  if(!valid()||!visible()||checking)return
  checking=true
  try{
   const next=await getWorkbenchQueryVersion(controller.signal);if(!valid())return
   automatic.value=next.available;publishing=!!next.publishing
   pollMs=Math.max(minPollMs,Math.min(180000,Number.isFinite(next.pollAfterMs)?next.pollAfterMs:minPollMs))
   if(next.available&&next.version){
    const shown=list.replica.value,resource=shown?.resource??'dashboard'
    const dataVersion=next.dataVersions?.[resource]
    const nextVersion=dataVersion?`${next.authorizationVersion??next.version}:${dataVersion}`:next.version
    const shownVersion=shown?.dataVersion??shown?.dataVersions?.[resource]
    if(version&&version!==nextVersion||shown&&(dataVersion&&shownVersion?dataVersion!==shownVersion:next.revision!==shown.revision))pending=nextVersion
    if(version!==nextVersion)recoveryAttempts=0
    if(list.retryAfterMs?.value)pending=nextVersion
    version=nextVersion
   }

   if(!valid())return
   failures=0
   if(notice.value==='connection_retry'){if(job.value)accept(job.value);else{notice.value='';error.value=false}}
   flush();void pollJob()
  }catch(cause){
   if(!valid())return
   failures++;const status=(cause as {statusCode?:number;response?:{status?:number}})?.statusCode??(cause as {response?:{status?:number}})?.response?.status
   if(status===401||status===403){clearWorkbenchAccess();controller.abort();automatic.value=false;return}
   notice.value='connection_retry';error.value=true
  }finally{checking=false;schedule()}
 }
 // Sync telemetry must never hold up local publication reads, even if it hangs or is denied.
 async function pollJob(){
  if(!valid()||jobChecking||!job.value)return
  if(!(active.value||job.value.state==='cancelled'&&(!job.value.sharedState||job.value.sharedState==='waiting')&&Date.now()-lastJobRead>=30000))return
  jobChecking=true;lastJobRead=Date.now();const polledId=job.value.id
  try{
   const next=await getCollectedSyncJob(polledId,controller.signal)
   if(valid()&&job.value?.id===polledId){accept(next);flush()}
  }catch{
   if(valid()&&job.value?.id===polledId){notice.value='sync_unavailable';error.value=true}
  }finally{jobChecking=false}
 }
 async function request(){
  if(!valid()||submitting.value)return
  submitting.value=true;error.value=false
  try{
   const status=await getCollectedSyncStatus(controller.signal);if(!valid())return
   if(!status.allowed||!status.enabled){notice.value='sync_unavailable';error.value=true;return}
   requestKey??=createRequestId();const next=await requestCollectedSync(requestKey,controller.signal);if(!valid())return;accept(next);requestKey=undefined
   flush();schedule()
  }catch{if(valid()){error.value=true;notice.value='submit_failed'}}
  finally{if(!disposed&&isCurrentSession(session))submitting.value=false}
 }
 function wake(){clearTimeout(timer);if(visible())void check()}
 const off=onSessionReset(()=>{controller.abort();clearTimeout(timer);job.value=undefined;pending=undefined;notice.value='';automatic.value=false;submitting.value=false})
 watch(list.disabled,(busy,wasBusy)=>{
  if(wasBusy&&!busy&&awaitingReload){
   // Retry on the next local check if the query failed and retained the old rows.
   if(list.replica.value?.revision===reloadRevision)attempted=undefined
   if(list.retryAfterMs?.value)retryNotBefore=Date.now()+Math.max(list.retryAfterMs.value,recoveryAttempts>=3?60000:0)
   awaitingReload=false
  }
  flush()
 })
 onActivated(()=>{inactive=false;void check()})
 onDeactivated(()=>{inactive=true;clearTimeout(timer)})
 onMounted(()=>{
  document.addEventListener('visibilitychange',wake);window.addEventListener('online',wake);window.addEventListener('offline',wake)
  void check()
  void (async()=>{try{const status=await getCollectedSyncStatus(controller.signal);if(valid()&&!job.value&&!submitting.value&&status?.allowed&&status.job)accept(status.job,true)}catch{/* Local lists remain usable when sync status is unavailable. */}})()
 })
 onBeforeUnmount(()=>{disposed=true;controller.abort();clearTimeout(timer);off();document.removeEventListener('visibilitychange',wake);window.removeEventListener('online',wake);window.removeEventListener('offline',wake)})
 const actions={request,syncing:computed(()=>active.value||submitting.value),notice:computed(()=>notice.value),error:computed(()=>error.value),automatic:computed(()=>automatic.value)}
 provide(workbenchRefreshActions,actions)
 return actions
}
