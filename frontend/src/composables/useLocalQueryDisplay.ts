import { onBeforeUnmount, ref, type Ref } from 'vue'
import { localQueryRetryDelay } from '@/api/fop-access'
import { onSessionReset } from '@/utils/session'

/** A refresh may retain only this view's last successful, identical query. Never relabel old filters. */
export function useLocalQueryDisplay<T>(data:Ref<T|undefined>,query:()=>unknown) {
 let applied='',requested=''
 const retryAfterMs=ref<number>()
 const key=()=>JSON.stringify(query())
 function begin(){requested=key();if(applied!==requested){data.value=undefined;retryAfterMs.value=undefined}}
 function success(){applied=requested;retryAfterMs.value=undefined}
 function failure(cause:unknown){
  retryAfterMs.value=localQueryRetryDelay(cause)
  if(!retryAfterMs.value||requested!==applied||requested!==key())data.value=undefined
 }
 const off=onSessionReset(()=>{data.value=undefined;applied='';requested='';retryAfterMs.value=undefined})
 onBeforeUnmount(off)
 return {begin,success,failure,retryAfterMs}
}
