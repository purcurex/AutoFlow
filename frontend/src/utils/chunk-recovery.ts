const RETRY_KEY='hyperzone:chunk-recovery-at'
/** Retry a stale release once per minute; persistent network/deployment errors must not loop. */
export function recoverStaleChunk(error:unknown,storage:Pick<Storage,'getItem'|'setItem'>,reload:()=>void,now=Date.now()):boolean{
 const message=error instanceof Error?error.message:String(error)
 if(!/Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed/i.test(message))return false
 try{
  const previous=Number(storage.getItem(RETRY_KEY))
  if(previous&&now-previous<60_000)return false
  storage.setItem(RETRY_KEY,String(now))
 }catch{return false}
 reload()
 return true
}
export function installChunkRecovery(router:{onError:(handler:(error:unknown)=>void)=>unknown}){
 const recover=(error:unknown)=>{
  try{return recoverStaleChunk(error,window.sessionStorage,()=>window.location.reload())}catch{return false}
 }
 window.addEventListener('vite:preloadError',(event)=>{
  if(recover((event as Event&{payload:unknown}).payload))event.preventDefault()
 })
 router.onError(recover)
}
