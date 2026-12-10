import {FopDataService} from './fop-data.service'
import {FopPermissionDeniedError} from './fop-data.types'
function setup(){
 const user:any={id:'u',role:'user',businessRole:'salesperson',businessEmployeeId:'local-e',businessDepartmentId:'local-d',workbenchRoles:['sales'],fopTenantId:'tenant',fopUserId:'11',fopBindingDetails:{employeeMasterId:'111',employeeRecordId:'11',organizationId:'100',verificationKind:'directory'}}
 const users:any={findById:jest.fn(async()=>user),localWorkbenchOrganization:jest.fn(async()=>({}))}
 const provider:any={usesSharedProxy:true,source:'fop',validateLocalBinding:jest.fn(async()=>{}),integrationIdentity:jest.fn(),resolvePermissions:jest.fn(),administratorIdentity:jest.fn()}
 return {user,users,provider,service:new FopDataService(users,provider)}
}
it('普通账户的图表和数据访问状态只读本地，不申请代理令牌或查远端权限',async()=>{const x=setup();expect((await x.service.getChartAccess('u')).charts).toBeDefined();expect(await x.service.getDataAccess('u')).toMatchObject({status:'ready',binding:{userId:'11'}});expect(x.users.localWorkbenchOrganization).toHaveBeenCalledTimes(2);expect(x.provider.integrationIdentity).not.toHaveBeenCalled();expect(x.provider.resolvePermissions).not.toHaveBeenCalled();expect(x.provider.administratorIdentity).not.toHaveBeenCalled()})
it('目录撤销、账号停用、未绑定均不返回可用状态',async()=>{const x=setup();x.provider.validateLocalBinding.mockRejectedValue(new FopPermissionDeniedError('disabled'));await expect(x.service.getChartAccess('u')).rejects.toThrow();x.user.accountDisabled=true;await expect(x.service.getDataAccess('u')).rejects.toThrow();x.user.accountDisabled=false;x.user.fopBindingDetails=null;await expect(x.service.getChartAccess('u')).rejects.toThrow()})
it('无业务角色不因共用代理得到业务权限',async()=>{const x=setup();x.user.businessRole='none';expect(await x.service.getDataAccess('u')).toMatchObject({status:'denied'});expect(x.provider.validateLocalBinding).not.toHaveBeenCalled()})

it('real-mode capability discovery stays local even if the shared-proxy flag is absent',async()=>{const x=setup();x.provider.usesSharedProxy=false;expect(await x.service.getDataAccess('u')).toMatchObject({status:'ready'});expect((await x.service.getChartAccess('u')).charts).toBeDefined();expect(x.provider.integrationIdentity).not.toHaveBeenCalled();expect(x.provider.resolvePermissions).not.toHaveBeenCalled()})
it('unimplemented catalogue access does not authenticate to FOP before reporting the gap',async()=>{const x=setup();await expect(x.service.requireResourcePermission('u')).rejects.toMatchObject({status:403});expect(x.provider.integrationIdentity).not.toHaveBeenCalled();expect(x.provider.administratorIdentity).not.toHaveBeenCalled()})
