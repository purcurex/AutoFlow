import {beforeEach,expect,it,vi} from 'vitest'
import {invalidateSession} from '@/utils/session'
import {observePaginationRestart,resetPaginationLocation,acknowledgePaginationReset} from '@/utils/workbench-pagination-reset'
import {rememberWorkbenchLocation,restoreWorkbenchLocation} from '@/utils/workbench-return-state'
const route=(query:Record<string,string>={})=>({name:'RoleWorkbench',path:'/workbench/sales',params:{role:'sales'},query,hash:''})
function applyReset(){acknowledgePaginationReset(route({page:'1',pageSize:'100'}))}
const home={name:'FopDashboard',path:'/dashboard',params:{},query:{},hash:''}
beforeEach(()=>{invalidateSession();sessionStorage.clear();localStorage.setItem('user',JSON.stringify({id:'user-a'}))})
it('resets a legacy 1000-row URL to page one without losing filters',()=>{
 observePaginationRestart(100)
 expect(resetPaginationLocation(route({queue:'completed',pageSize:'1000',page:'8',warehouseCode:'HZ'}))).toEqual({path:'/workbench/sales',hash:'',query:{queue:'completed',pageSize:'100',page:'1',warehouseCode:'HZ'},replace:true})
})
it('preserves subsequent choices on the same boot and ignores older replica responses',()=>{
 observePaginationRestart(200);applyReset()
 for(const version of [200,100,200]){observePaginationRestart(version);expect(resetPaginationLocation(route({pageSize:'500',page:'3'}))).toBeUndefined()}
 observePaginationRestart(300);expect(resetPaginationLocation(route({pageSize:'500',page:'3'}))?.query).toMatchObject({pageSize:'100',page:'1'})
})
it('keeps the pending reset across dashboard navigation and a browser reload/session reset',()=>{
 observePaginationRestart(100);expect(resetPaginationLocation(home)).toBeUndefined()
 invalidateSession();observePaginationRestart(100)
 expect(resetPaginationLocation(route({pageSize:'1000'}))?.query.pageSize).toBe('100')
 applyReset();invalidateSession();observePaginationRestart(100);expect(resetPaginationLocation(route({pageSize:'500'}))).toBeUndefined()
})
it('resets saved locations for all workbenches while preserving their searches',()=>{
 rememberWorkbenchLocation(route({queue:'review',page:'4',pageSize:'1000',search:'TO1'}))
 observePaginationRestart(100)
 expect(restoreWorkbenchLocation(route({queue:'review'}),home,['sales'])?.query).toMatchObject({page:'1',pageSize:'100',search:'TO1'})
})
it('isolates reset acknowledgement between users and supports mobile',()=>{
 observePaginationRestart(100);applyReset()
 invalidateSession();localStorage.setItem('user',JSON.stringify({id:'user-b'}));observePaginationRestart(100)
 expect(resetPaginationLocation({...route({pageSize:'1000'}),path:'/m/workbench/sales'})?.query.pageSize).toBe('100')
})
it('ignores missing versions and remains usable when storage is blocked',()=>{
 for(const version of [undefined,NaN,-1]){observePaginationRestart(version);expect(resetPaginationLocation(route({pageSize:'1000'}))).toBeUndefined()}
 const spy=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('blocked')})
 observePaginationRestart(100);expect(resetPaginationLocation(route({pageSize:'1000'}))?.query.pageSize).toBe('100')
 applyReset();observePaginationRestart(100);expect(resetPaginationLocation(route({pageSize:'500'}))).toBeUndefined();spy.mockRestore()
})
