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
 function accept(value:T){
  // Preserve component/row identity for unchanged records when the published page advances.
  if(requested===applied&&data.value&&value&&typeof value==='object'){
   const before=data.value as Record<string,unknown>,next={...value} as Record<string,unknown>
   for(const field of ['items','parcelGroups']){
    if(!Array.isArray(before[field])||!Array.isArray(next[field]))continue
    const old=new Map(before[field].map((row:Record<string,unknown>)=>[row.id,row]))
    next[field]=next[field].map((row:Record<string,unknown>)=>{
     const previous=typeof row?.id==='string'?old.get(row.id):undefined
     return previous&&JSON.stringify(previous)===JSON.stringify(row)?previous:row
    })
   }
   data.value=next as T
  }else data.value=value
  success()
 }
 function failure(cause:unknown){
  retryAfterMs.value=localQueryRetryDelay(cause)
  if(!retryAfterMs.value||requested!==applied||requested!==key())data.value=undefined
 }
 const off=onSessionReset(()=>{data.value=undefined;applied='';requested='';retryAfterMs.value=undefined})
 onBeforeUnmount(off)
 return {begin,success,accept,failure,retryAfterMs}
}
