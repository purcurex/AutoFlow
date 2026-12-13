import { isMobileQueryMode } from '@/mobile/query-mode'
import { sharedWorkbenchSync } from './sharedWorkbenchSync'
import { computed, onActivated, onDeactivated, onBeforeUnmount, onMounted, provide, ref, watch, type ComputedRef, type InjectionKey } from 'vue'
import { getWorkbenchQueryVersion, type WorkbenchReplicaSnapshot } from '@/api/workbench-replica'
import { captureSession, isCurrentSession, onSessionReset } from '@/utils/session'
import { clearWorkbenchAccess } from '@/composables/useWorkbenchAccess'
export interface WorkbenchRefreshActions { request:()=>Promise<boolean>; syncing:ComputedRef<boolean>; notice:ComputedRef<string>; error:ComputedRef<boolean>; automatic:ComputedRef<boolean> }
export const workbenchRefreshActions:InjectionKey<WorkbenchRefreshActions>=Symbol('workbenchRefreshActions')
type List={replica:ComputedRef<WorkbenchReplicaSnapshot|undefined>;disabled:ComputedRef<boolean>;retryAfterMs?:ComputedRef<number|undefined>;reload:()=>void}
/** Poll only the local version; source collection is exclusively an explicit authorized user action. */
export function useWorkbenchRefresh(list:List,interacting:()=>boolean=()=>false){
 const {job}=sharedWorkbenchSync
 const automatic=ref(false),versionError=ref(false)
 const active=computed(()=>job.value?.state==='pending'||job.value?.state==='running')
 let inactive=false,startupChecks=0
 let lastJobId:string|undefined
 let startupTimer:ReturnType<typeof setTimeout>|undefined
 let disposed=false,checking=false,timer:ReturnType<typeof setTimeout>|undefined,failures=0,version:string|undefined,pending:string|undefined,attempted:string|undefined,publishing=false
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
 // Short startup confirmations are telemetry only, never another sync submission.
 watch(()=>job.value,next=>{
  clearTimeout(startupTimer)
  if(next?.id!==lastJobId){lastJobId=next?.id;startupChecks=0}
  if(next?.state==='pending'&&startupChecks<3&&valid()&&visible()){
   startupChecks++;startupTimer=setTimeout(()=>void pollJob(),2000)
  }
 },{immediate:true})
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
   versionError.value=false
   flush();void pollJob()
  }catch(cause){
   if(!valid())return
   failures++;const status=(cause as {statusCode?:number;response?:{status?:number}})?.statusCode??(cause as {response?:{status?:number}})?.response?.status
   if(status===401||status===403){clearWorkbenchAccess();controller.abort();automatic.value=false;return}
   versionError.value=true
  }finally{checking=false;schedule()}
 }
 // Sync telemetry must never hold up local publication reads, even if it hangs or is denied.
 async function pollJob(){
  if(!valid()||!active.value)return
  await sharedWorkbenchSync.poll();if(valid())flush()
 }
 async function request(){
  if(!valid()||sharedWorkbenchSync.syncing.value)return false
  const accepted=await sharedWorkbenchSync.request()
  if(valid()){if(accepted){flush();schedule()}return accepted}
  return false
 }
 function wake(){clearTimeout(timer);if(visible())void check()}
 const off=onSessionReset(()=>{controller.abort();clearTimeout(timer);clearTimeout(startupTimer);pending=undefined;versionError.value=false;automatic.value=false})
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
 onDeactivated(()=>{inactive=true;clearTimeout(timer);clearTimeout(startupTimer)})
 onMounted(()=>{
  document.addEventListener('visibilitychange',wake);window.addEventListener('online',wake);window.addEventListener('offline',wake)
  void check()
  void sharedWorkbenchSync.observe()
 })
 onBeforeUnmount(()=>{disposed=true;controller.abort();clearTimeout(timer);clearTimeout(startupTimer);off();document.removeEventListener('visibilitychange',wake);window.removeEventListener('online',wake);window.removeEventListener('offline',wake)})
 const actions={request,syncing:sharedWorkbenchSync.syncing,notice:computed(()=>sharedWorkbenchSync.notice.value||(versionError.value?'connection_retry':'')),error:computed(()=>sharedWorkbenchSync.error.value||versionError.value),automatic:computed(()=>automatic.value)}
 provide(workbenchRefreshActions,actions)
 return actions
}
