import {beforeEach,expect,it,vi} from 'vitest'
import {invalidateSession} from '@/utils/session'
import {getWorkbenchAccess} from '@/api/workbench-access'
import {clearWorkbenchAccess} from '@/composables/useWorkbenchAccess'
import {observePaginationRestart} from '@/utils/workbench-pagination-reset'
import router from '@/router'
vi.mock('@/api/workbench-access',()=>({getWorkbenchAccess:vi.fn()}))
beforeEach(()=>{
 invalidateSession();localStorage.clear();sessionStorage.clear();clearWorkbenchAccess()
 localStorage.setItem('user',JSON.stringify({id:'restart-user'}))
 vi.mocked(getWorkbenchAccess).mockResolvedValue({roles:['sales'],isAdmin:false,businessRole:'salesperson',paginationResetVersion:100})
})
it.each(['','/m'])('overrides old URL once and retains later choices across dashboard navigation %s',async prefix=>{
 const extra=prefix?'':'&desktop=1'
 await router.push(`${prefix}/workbench/sales?queue=completed&pageSize=1000&page=8&search=TO1${extra}`)
 expect(router.currentRoute.value.query).toMatchObject({pageSize:'100',page:'1',search:'TO1'})
 await router.push({...router.currentRoute.value,query:{...router.currentRoute.value.query,pageSize:'500',page:'3'}})
 await router.push(prefix?'/m/analysis':'/dashboard?desktop=1')
 await router.push(`${prefix}/workbench/sales?queue=completed${extra}`)
 expect(router.currentRoute.value.query).toMatchObject({pageSize:'500',page:'3',search:'TO1'})
 observePaginationRestart(200)
 await vi.waitFor(()=>expect(router.currentRoute.value.query).toMatchObject({pageSize:'100',page:'1',search:'TO1'}))
 observePaginationRestart(100)
 expect(router.currentRoute.value.query.pageSize).toBe('100')
})
it('denied workbenches do not consume the pending reset',async()=>{
 await router.push('/workbench/warehouse?desktop=1&pageSize=1000')
 expect(router.currentRoute.value.name).toBe('WorkbenchAccessDenied')
 await router.push('/workbench/sales?desktop=1&queue=review&pageSize=1000')
 expect(router.currentRoute.value.query).toMatchObject({pageSize:'100',page:'1'})
})
