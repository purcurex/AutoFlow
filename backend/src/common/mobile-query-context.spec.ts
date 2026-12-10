import {mobileQueryContext,isMobileQuery,mobileQueryMiddleware} from './mobile-query-context'
import {businessScope,effectiveBusinessScope} from '../modules/users/business-scope'
import {resolveChartAccess} from '../modules/users/chart-permissions'
import {readBusinessOwners} from '../modules/users/business-data-access'
const manager:any={id:'m',role:'user',businessRole:'department_manager',dataDisplayScope:'department',businessEmployeeId:'e',businessDepartmentId:'d',workbenchRoles:['sales'],chartPermissions:[]}
it('narrows manager lists, charts and CRM without changing the PC preference',async()=>{
 await mobileQueryContext.run(true,async()=>{
  expect(effectiveBusinessScope(manager).role).toBe('salesperson')
  const charts=resolveChartAccess(manager)
  // Department totals are public to business users; customer/order details remain personal.
  expect(charts.find(x=>x.chartId==='department_receipts')).toMatchObject({visible:true,dataScope:'none',summaryOnly:true,summaryDepartments:['sales1','sales2','sales3','sales4'],canViewDetails:false,canExport:false})
  expect(charts.filter(x=>x.visible&&x.chartId!=='department_receipts').every(x=>x.dataScope==='self'&&x.summaryDepartments.length===0&&!x.summaryOnly)).toBe(true)
  const db:any={getRepository:()=>({findOne:async()=>manager})}
  expect((await readBusinessOwners(db,'m')).ids).toEqual(['m'])
 })
 expect(manager.dataDisplayScope).toBe('department');expect(businessScope(manager).role).toBe('department_manager')
})
it('preserves admin grants and disabled business access',()=>mobileQueryContext.run(true,()=>{
 expect(businessScope({...manager,role:'admin'}).role).toBe('admin')
 expect(resolveChartAccess({...manager,role:'admin'})).toEqual(mobileQueryContext.run(false,()=>resolveChartAccess({...manager,role:'admin'})))
 expect(businessScope({...manager,businessRole:'none'}).role).toBe('none')
}))
it('isolates concurrent mobile and PC requests across async reads',async()=>{
 const results=await Promise.all([true,false,true,false].map(m=>mobileQueryContext.run(m,async()=>{await new Promise(r=>setTimeout(r,2));return isMobileQuery()})))
 expect(results).toEqual([true,false,true,false]);expect(isMobileQuery()).toBe(false)
})
it.each([['POST','/api/opportunities',false],['PUT','/api/users/data-display-scope',false],['POST','/api/workbench/replica/collected-sync',false],['GET','/api/workbench/orders',true],['POST','/api/auth/login',true],['PUT','/api/users/profile',true],['POST','/api/orders/export',true]])('gates mobile %s %s', (method,path,allowed)=>{
 const next=jest.fn(),res:any={status:jest.fn().mockReturnThis(),json:jest.fn()}
 mobileQueryMiddleware({method,path,headers:{'x-hyperzone-client':'mobile'}} as any,res,next)
 expect(next).toHaveBeenCalledTimes(allowed?1:0);if(!allowed)expect(res.status).toHaveBeenCalledWith(403)
})
