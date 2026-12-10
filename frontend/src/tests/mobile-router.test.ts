import { invalidateSession } from '@/utils/session'
import {afterEach,describe,it,expect,vi} from 'vitest'
import {getWorkbenchAccess} from '@/api/workbench-access'
import {clearWorkbenchAccess} from '@/composables/useWorkbenchAccess'
import router from '@/router'
vi.mock('@/api/workbench-access',()=>({getWorkbenchAccess:vi.fn()}))
afterEach(()=>{invalidateSession();localStorage.clear();clearWorkbenchAccess();vi.clearAllMocks()})
describe('mobile business route guards',()=>{
 it('routes legacy account settings directly to Me',async()=>{
  localStorage.setItem('user',JSON.stringify({id:'mobile-sales'}))
  vi.mocked(getWorkbenchAccess).mockResolvedValue({roles:['sales'],isAdmin:false,businessRole:'salesperson'})
  await router.push('/m/settings')
  expect(router.currentRoute.value.path).toBe('/m/me')
 })
 it('preserves unauthenticated deep-link filters through mobile login',async()=>{
  await router.push('/m/workbench/sales?queue=review&search=TO123')
  expect(router.currentRoute.value.path).toBe('/m/login')
  expect(router.currentRoute.value.query.redirect).toBe('/m/workbench/sales?queue=review&search=TO123&pageSize=100')
 })
 it('keeps shared named navigation in mobile and retains role denial',async()=>{
  localStorage.setItem('user',JSON.stringify({id:'mobile-sales'}))
  vi.mocked(getWorkbenchAccess).mockResolvedValue({roles:['sales'],isAdmin:false,businessRole:'salesperson'})
  await router.push('/m/workbench/sales?queue=review')
  expect(router.currentRoute.value.path).toBe('/m/workbench/sales')
  expect(router.currentRoute.value.query.pageSize).toBe('100')
  await router.push({name:'RoleWorkbench',params:{role:'warehouse'},query:{queue:'shipping'}})
  expect(router.currentRoute.value.name).toBe('WorkbenchAccessDenied')
  expect(router.currentRoute.value.path.startsWith('/m/')).toBe(true)
 })
 it('allows an explicit desktop escape without changing permissions',async()=>{
  localStorage.setItem('user',JSON.stringify({id:'mobile-sales'}))
  vi.mocked(getWorkbenchAccess).mockResolvedValue({roles:['sales'],isAdmin:false,businessRole:'salesperson'})
  await router.push('/m/workbenches')
  await router.push('/dashboard?desktop=1')
  expect(router.currentRoute.value.path).toBe('/dashboard')
  expect(getWorkbenchAccess).toHaveBeenCalled()
 })
})
it('keeps retired mobile modules and creation forms out of mobile navigation',async()=>{
 localStorage.setItem('user',JSON.stringify({id:'mobile-sales'}))
 vi.mocked(getWorkbenchAccess).mockResolvedValue({roles:['sales'],isAdmin:false,businessRole:'salesperson'})
 for(const path of ['/m/admin/workbenches','/m/organization','/m/workflows','/m/opportunities/new','/m/sync']){await router.push(path);expect(router.currentRoute.value.path).toBe('/m')}
})

it.each([503,429])('preserves the requested workbench and labels temporary %s failures separately',async statusCode=>{
 localStorage.setItem('user',JSON.stringify({id:'mobile-sales'}))
 vi.mocked(getWorkbenchAccess).mockRejectedValue({statusCode})
 await router.push('/workbench/sales?desktop=1&queue=review&search=TO123')
 expect(router.currentRoute.value.name).toBe('WorkbenchAccessDenied')
 expect(router.currentRoute.value.query.reason).toBe('unavailable')
 expect(router.currentRoute.value.query.redirect).toContain('search=TO123')
 expect(router.currentRoute.value.query.retry).toBe(statusCode===429?'60000':'10000')
})
it('keeps explicit local permission rejection distinct from a retryable service error',async()=>{
 localStorage.setItem('user',JSON.stringify({id:'mobile-sales'}))
 vi.mocked(getWorkbenchAccess).mockRejectedValue({statusCode:403})
 await router.push('/workbench/sales?desktop=1&queue=stock')
 expect(router.currentRoute.value.name).toBe('WorkbenchAccessDenied')
 expect(router.currentRoute.value.query.reason).toBeUndefined()
})

it.each(['admin','department_manager','salesperson'] as const)('defaults every workbench queue to 100 for %s on both route families',async businessRole=>{
 localStorage.setItem('user',JSON.stringify({id:`pagination-${businessRole}`}))
 vi.mocked(getWorkbenchAccess).mockResolvedValue({roles:['sales','dispatch','procurement','allocation','warehouse'],isAdmin:businessRole==='admin',businessRole} as any)
 const {workbenchPageSize}=await import('@/utils/workbench-pagination')
 for(const prefix of ['', '/m'])for(const [role,queues] of Object.entries({sales:['unpaid','review','completed','stock','rma','exceptions'],dispatch:['dispatch','completed'],procurement:['procurement','procurement_shipping','stock_procurement','purchase_returns','completed'],allocation:['allocation','allocation_review','completed'],warehouse:['shipping','receipt_notices','purchase_returns','completed']}))for(const queue of queues){
  await router.push(`${prefix}/workbench/${role}?queue=${queue}${prefix?'':'&desktop=1'}`)
  expect(router.currentRoute.value.path).toBe(`${prefix}/workbench/${role}`)
  expect(workbenchPageSize(router.currentRoute.value.query.pageSize)).toBe(100)
 }
 await router.push('/m/workbench/sales?queue=review&pageSize=50')
 expect(workbenchPageSize(router.currentRoute.value.query.pageSize)).toBe(50)
})

it.each(['','/m'])('restores the prior list page when returning from dashboard (%s)',async prefix=>{
 localStorage.setItem('user',JSON.stringify({id:'return-sales'}))
 vi.mocked(getWorkbenchAccess).mockResolvedValue({roles:['sales'],isAdmin:false,businessRole:'salesperson'})
 const desktop=prefix?'':'&desktop=1'
 await router.push(`${prefix}/workbench/sales?queue=unpaid&page=3&pageSize=100&warehouseCode=HZ${desktop}`)
 await router.push(prefix?'/m/analysis':'/dashboard?desktop=1')
 await router.push(prefix?'/m/workbench/sales?queue=unpaid':'/?desktop=1')
 expect(router.currentRoute.value.path).toBe(`${prefix}/workbench/sales`)
 expect(router.currentRoute.value.query).toMatchObject({queue:'unpaid',page:'3',pageSize:'100',warehouseCode:'HZ'})
 await router.push(prefix?'/m/analysis':'/dashboard?desktop=1')
 await router.push(`${prefix}/workbench/sales?queue=unpaid&page=1${desktop}`)
 expect(router.currentRoute.value.query.page).toBe('1')
})
