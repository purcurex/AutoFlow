import { onBeforeUnmount, provide, shallowReactive, watch } from 'vue'
import { routeLocationKey, useRoute } from 'vue-router'
import { registerRetainedWorkbench } from '@/utils/retained-workbench'
/** Keep inactive list queries stable; the global route may point at Dashboard meanwhile. */
export function useRetainedWorkbenchRoute(){
 const live=useRoute(),route=shallowReactive({...live})
 const release=registerRetainedWorkbench()
 watch(()=>live.fullPath,()=>{
  if(['Dashboard','RoleWorkbench','RoleWorkbenchReceipts'].includes(String(live.name)))Object.assign(route,live)
 },{flush:'sync'})
 provide(routeLocationKey,route)
 onBeforeUnmount(release)
 return route
}
