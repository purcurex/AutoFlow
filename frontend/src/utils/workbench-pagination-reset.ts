import type {LocationQuery,LocationQueryRaw} from 'vue-router'
import {onSessionReset} from './session'
import {resetSavedWorkbenchPagination} from './workbench-return-state'
import {DEFAULT_WORKBENCH_PAGE_SIZE} from './workbench-pagination'
type Location={name?:unknown;path:string;query:LocationQuery;hash?:string}
type ResetState={version:number;pending:boolean}
let identity:string|undefined,state:ResetState|undefined
const listeners=new Set<()=>void>()
const key=(id:string)=>`hz.workbench.pagination-restart.v1:${id}`
function userId(){try{return JSON.parse(localStorage.getItem('user')||'null')?.id as string|undefined}catch{return undefined}}
function persist(){if(identity&&state)try{sessionStorage.setItem(key(identity),JSON.stringify(state))}catch{/* In-memory acknowledgement still works. */}}
export function onPaginationRestart(listener:()=>void){listeners.add(listener);return()=>listeners.delete(listener)}
onSessionReset(()=>{identity=undefined;state=undefined})
/** Separate from data/permission versions: a restart resets pagination, never business caches. */
export function observePaginationRestart(version:unknown){
 if(typeof version!=='number'||!Number.isSafeInteger(version)||version<=0)return
 const id=userId();if(!id)return
 if(identity!==id){
  identity=id;state=undefined
  try{const saved=JSON.parse(sessionStorage.getItem(key(id))||'null');if(Number.isSafeInteger(saved?.version)&&saved.version>0&&typeof saved.pending==='boolean')state=saved}catch{/* Storage is optional. */}
 }
 // High-water mark prevents older nodes during a rolling restart from oscillating the UI.
 if(!state||version>state.version){state={version,pending:true};persist();resetSavedWorkbenchPagination()}
 if(state.pending)for(const listener of listeners)listener()
}
const isList=(route:Location)=>['Dashboard','RoleWorkbench','RoleWorkbenchReceipts'].includes(String(route.name))
export function resetPaginationLocation(route:Location):{path:string;query:LocationQueryRaw;hash:string;replace:true}|undefined{
 if(!state?.pending||!isList(route))return
 if(route.query.pageSize===String(DEFAULT_WORKBENCH_PAGE_SIZE)&&route.query.page==='1')return
 return{path:route.path,query:{...route.query,page:'1',pageSize:String(DEFAULT_WORKBENCH_PAGE_SIZE)},hash:route.hash??'',replace:true}
}
/** A rejected/aborted route never acknowledges the reset. */
export function acknowledgePaginationReset(route:Location){
 if(state?.pending&&isList(route)&&route.query.pageSize===String(DEFAULT_WORKBENCH_PAGE_SIZE)&&Number(route.query.page||1)===1){state.pending=false;persist()}
}
