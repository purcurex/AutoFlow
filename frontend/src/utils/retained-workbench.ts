import { shallowRef } from 'vue'
import { onSessionReset } from './session'
export const workbenchViewEpoch=shallowRef(0)
let mounted=0,authorization:string|undefined
export function registerRetainedWorkbench(){mounted++;return()=>{mounted=Math.max(0,mounted-1)}}
export const hasRetainedWorkbench=()=>mounted>0
export function discardRetainedWorkbench(){workbenchViewEpoch.value++}
/** Authorization is checked before reactivating retained business rows. Data publication alone does not destroy the view. */
export function observeWorkbenchAuthorization(value:{available:boolean;authorizationVersion?:string;version?:string}){
 const next=value.available?(value.authorizationVersion??value.version):undefined
 if(authorization!==undefined&&next!==authorization)discardRetainedWorkbench()
 authorization=next
}
onSessionReset(()=>{authorization=undefined;discardRetainedWorkbench()})
