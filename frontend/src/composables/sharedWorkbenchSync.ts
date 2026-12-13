import {computed,ref,readonly} from 'vue'
import {getCollectedSyncStatus,requestCollectedSync,getCollectedSyncJob,type CollectedSyncJob,type CollectedSyncStatus} from '@/api/workbench-replica'
import {captureSession,isCurrentSession,onSessionReset} from '@/utils/session'
import {createRequestId} from '@/utils/request-id'
const job=ref<CollectedSyncJob>(),submitting=ref(false),notice=ref(''),error=ref(false)
const active=computed(()=>job.value?.state==='pending'||job.value?.state==='running')
let controller=new AbortController(),statusRequest:Promise<CollectedSyncStatus>|undefined,jobRequest:Promise<void>|undefined,requestKey:string|undefined,revision=0
const terminal=(value?:CollectedSyncJob)=>!!value&&['succeeded','failed','cancelled'].includes(value.state)
function accept(next:CollectedSyncJob){
 if(job.value?.id===next.id&&terminal(job.value)&&!terminal(next))return
 job.value={...next};revision++
 error.value=next.state==='failed'
 notice.value=next.state==='pending'?'starting':next.state==='running'?'syncing':next.state==='succeeded'?'synced':next.state==='failed'?'sync_failed':'not_started'
}
function status(){
 if(!statusRequest){
  const current=getCollectedSyncStatus(controller.signal)
  statusRequest=current
  void current.finally(()=>{if(statusRequest===current)statusRequest=undefined}).catch(()=>{})
 }
 return statusRequest
}
async function observe(){
 if(active.value||submitting.value)return
 const session=captureSession(),before=revision
 try{const next=await status();if(isCurrentSession(session)&&before===revision&&!submitting.value&&next?.allowed&&next.job)accept(next.job)}catch{/* Sync discovery never blocks local reads. */}
}
async function poll(){
 if(!active.value||jobRequest||!job.value)return jobRequest
 const session=captureSession(),id=job.value.id
 const current=(async()=>{
  try{const next=await getCollectedSyncJob(id,controller.signal);if(isCurrentSession(session)&&job.value?.id===id)accept(next)}
  catch{if(isCurrentSession(session)&&job.value?.id===id){notice.value='sync_unavailable';error.value=true}}
 })()
 jobRequest=current
 try{await current}finally{if(jobRequest===current)jobRequest=undefined}
}
/** True means this caller handled the first idle click; duplicate/active clicks do nothing. */
async function request():Promise<boolean>{
 if(submitting.value||active.value)return false
 const session=captureSession()
 submitting.value=true;notice.value='starting';error.value=false
 try{
  const current=await status();if(!isCurrentSession(session))return false
  if(current?.allowed&&current.job&&['pending','running'].includes(current.job.state)){accept(current.job);return false}
  error.value=false
  if(!current?.allowed||!current.enabled){notice.value='sync_unavailable';error.value=true;return true}
  requestKey??=createRequestId();notice.value='starting'
  const next=await requestCollectedSync(requestKey,controller.signal);if(!isCurrentSession(session))return false
  accept(next);requestKey=undefined;return true
 }catch{if(isCurrentSession(session)){error.value=true;notice.value='submit_failed';return true}return false}
 finally{if(isCurrentSession(session))submitting.value=false}
}
onSessionReset(()=>{controller.abort();controller=new AbortController();statusRequest=undefined;jobRequest=undefined;requestKey=undefined;job.value=undefined;submitting.value=false;notice.value='';error.value=false;revision++})
export const sharedWorkbenchSync={job:readonly(job),notice:readonly(notice),error:readonly(error),syncing:computed(()=>active.value||submitting.value),request,observe,poll}
const labels:Record<string,[string,string]>={not_started:['未启动','Not started'],synced:['采集完成','Collection complete'],starting:['启动中','Starting'],syncing:['同步进行中','Sync in progress'],sync_failed:['采集未完成','Collection incomplete'],connection_retry:['连接重试中','Reconnecting'],submit_failed:['提交失败','Submission failed'],sync_unavailable:['同步暂不可用','Sync unavailable']}
export const workbenchSyncNotice=(code:string,zh:boolean)=>labels[code]?.[zh?0:1]??''
