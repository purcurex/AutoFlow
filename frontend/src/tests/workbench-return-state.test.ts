import {beforeEach,expect,it} from 'vitest'
import {rememberWorkbenchLocation,restoreWorkbenchLocation} from '@/utils/workbench-return-state'
import {invalidateSession} from '@/utils/session'
const roles=['sales','dispatch','procurement','allocation','warehouse'] as const
const dashboard={name:'FopDashboard',path:'/dashboard',params:{},query:{}}
const route=(role='sales',query:Record<string,string>={})=>({name:'RoleWorkbench',path:`/workbench/${role}`,params:{role},query})
beforeEach(invalidateSession)
it('restores the last list, filters and page from the generic workbench entrance',()=>{
 rememberWorkbenchLocation(route('sales',{queue:'unpaid',page:'3',pageSize:'100',warehouseCode:'HZ'}))
 expect(restoreWorkbenchLocation({name:'Dashboard',path:'/',params:{},query:{}},dashboard,roles)).toMatchObject({path:'/workbench/sales',query:{queue:'unpaid',page:'3',pageSize:'100',warehouseCode:'HZ'}})
})
it('keeps queue-specific locations and restores the mobile route family',()=>{
 rememberWorkbenchLocation(route('sales',{queue:'review',page:'2'}))
 rememberWorkbenchLocation(route('warehouse',{queue:'shipping',page:'4'}))
 expect(restoreWorkbenchLocation({...route('sales',{queue:'review'}),path:'/m/workbench/sales'},dashboard,roles)).toMatchObject({path:'/m/workbench/sales',query:{queue:'review',page:'2',pageSize:'100'}})
})
it('honors explicit filters, page changes and navigation within workbench',()=>{
 rememberWorkbenchLocation(route('sales',{queue:'review',page:'2'}))
 for(const query of [{queue:'review',page:'1'},{queue:'review',pageSize:'50'},{queue:'review',search:'TO1'}] as Record<string,string>[])expect(restoreWorkbenchLocation(route('sales',query),dashboard,roles)).toBeUndefined()
 expect(restoreWorkbenchLocation(route('sales',{queue:'review'}),route('warehouse'),roles)).toBeUndefined()
})
it('does not restore revoked workbenches or another account session',()=>{
 rememberWorkbenchLocation(route('warehouse',{queue:'shipping',page:'2'}))
 const entry={name:'Dashboard',path:'/',params:{},query:{}}
 expect(restoreWorkbenchLocation(entry,dashboard,['sales'])).toBeUndefined()
 invalidateSession();expect(restoreWorkbenchLocation(entry,dashboard,roles)).toBeUndefined()
})
