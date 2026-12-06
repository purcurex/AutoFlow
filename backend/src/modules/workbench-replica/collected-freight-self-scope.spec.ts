import {collectedAnalyticsScope} from './collected-analytics-scope'
import {User} from '../users/user.entity'
import {LocalWorkbenchOrganization} from '../users/local-workbench-organization'
const user={role:'user',businessRole:'department_manager',businessDepartmentId:'d1',businessEmployeeId:'70',dataDisplayScope:'department',workbenchRoles:['sales'],chartPermissions:[],fopBindingDetails:{employeeMasterId:'70',localEmployeeId:'l70'}} as unknown as User
const org={marketingScope:{rootId:'marketing',departmentIds:['d1']},employeeIds:['70','71'],employeeId:null,departmentId:'d1',departments:[{id:'d1',name:'业务一部',pathIds:['d1']}],members:[{employeeId:'70',localEmployeeId:'l70',departmentId:'d1'},{employeeId:'71',localEmployeeId:'l71',departmentId:'d1'}]} as LocalWorkbenchOrganization
it('limits manager freight to verified self even if ordinary business scope includes colleagues',()=>{
 expect(collectedAnalyticsScope(user,org,{},'freight').employeeIds).toEqual(['70'])
 expect(()=>collectedAnalyticsScope(user,org,{ownerId:'71'},'freight')).toThrow()
 expect(()=>collectedAnalyticsScope({...user,fopBindingDetails:null},org,{},'freight')).toThrow()
})
it('rejects explicit deny and unbound self rather than using all employees',()=>{
 const denied={...user,chartPermissions:[{chartId:'freight',visibility:'deny',dataScope:'inherit',summaryMode:'inherit',summaryDepartments:[],details:'inherit',export:'inherit'}]} as User
 expect(()=>collectedAnalyticsScope(denied,org,{},'freight')).toThrow()
})
