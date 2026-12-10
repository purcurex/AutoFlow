import type { LocationQuery, LocationQueryRaw } from 'vue-router'
import { onSessionReset } from './session'
import { defaultWorkbenchQueue, isWorkbenchRole, workbenchQueues, type WorkbenchRole } from './workbench'
import { DEFAULT_WORKBENCH_PAGE_SIZE } from './workbench-pagination'
type Location = {name?:unknown;path:string;params:Record<string,unknown>;query:LocationQuery}
type Saved = {role:WorkbenchRole;query:LocationQueryRaw}
const pages=new Map<string,Saved>()
let last:Saved|undefined
onSessionReset(()=>{pages.clear();last=undefined})
/** Reset every remembered queue, retaining filters and the last destination. */
export function resetSavedWorkbenchPagination(){
 const reset=(saved:Saved)=>{saved.query={...saved.query,page:'1',pageSize:String(DEFAULT_WORKBENCH_PAGE_SIZE)}}
 for(const saved of pages.values())reset(saved)
 if(last)reset(last)
}
function roleOf(route:Location){return route.name==='Dashboard'?'sales':route.name==='RoleWorkbench'&&isWorkbenchRole(route.params.role)?route.params.role:undefined}
function queueOf(route:Location,role:WorkbenchRole){return typeof route.query.queue==='string'?route.query.queue:defaultWorkbenchQueue(role)}
/** Session-only navigation state, never business rows or authorization. */
export function rememberWorkbenchLocation(route:Location){
 const role=roleOf(route);if(!role)return
 const queue=queueOf(route,role)
 if(![...workbenchQueues[role],'completed','stock','stock_procurement','rma','receipt_notices','purchase_returns'].includes(queue))return
 const {desktop:_desktop,...query}=route.query
 if(JSON.stringify(query).length>8192)return
 const saved={role,query:JSON.parse(JSON.stringify({...query,queue,pageSize:query.pageSize||String(DEFAULT_WORKBENCH_PAGE_SIZE)}))}
 const key=`${role}:${queue}`;pages.delete(key);pages.set(key,saved);last=saved
 while(pages.size>24)pages.delete(pages.keys().next().value!)
}
export function restoreWorkbenchLocation(to:Location,from:Location,roles:readonly WorkbenchRole[]){
 const role=roleOf(to);if(!role)return
 const keys=Object.keys(to.query).filter(key=>key!=='desktop')
 const generic=to.name==='Dashboard'&&keys.length===0
 if(!generic&&(roleOf(from)||keys.some(key=>key!=='queue')))return
 const saved=generic?last:pages.get(`${role}:${queueOf(to,role)}`)
 if(!saved||!roles.includes(saved.role))return
 const prefix=to.path.startsWith('/m/')?'/m':''
 const query={...saved.query,...(to.query.desktop?{desktop:to.query.desktop}:{})}
 return {path:`${prefix}/workbench/${saved.role}`,query,replace:true as const}
}
