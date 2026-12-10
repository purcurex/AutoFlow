import {WorkbenchController} from '../modules/users/workbench.controller'
import {ReplicaController} from '../modules/workbench-replica/replica.controller'
import {workbenchStartup} from './workbench-startup'
describe('workbench pagination restart contract',()=>{
 const request={user:{userId:'local-user'}} as any
 it('returns a stable boot version from authenticated access and local version endpoints',async()=>{
  const access={getAccess:jest.fn().mockResolvedValue({roles:['sales']}),requireRole:jest.fn().mockResolvedValue({roles:['sales']})}
  const collected={queryVersion:jest.fn().mockResolvedValue({dataVersions:{orders:'unchanged'}})}
  const workbench=new WorkbenchController(access as any,collected as any)
  const replica=new ReplicaController({} as any,{} as any,{} as any,collected as any)
  for(const result of [await workbench.getAccess(request),await workbench.getRoleAccess(request,'sales'),await replica.localVersion(request)])expect(result.paginationResetVersion).toBe(workbenchStartup.paginationResetVersion)
  expect(Number.isSafeInteger(workbenchStartup.paginationResetVersion)).toBe(true)
  expect(collected.queryVersion).toHaveBeenCalledWith('local-user')
  expect(access.requireRole).toHaveBeenCalledWith('local-user','sales')
 })
 it('preserves authorization rejection instead of returning a startup payload',async()=>{
  const rejected=jest.fn().mockRejectedValue(new Error('forbidden'))
  const workbench=new WorkbenchController({getAccess:rejected,requireRole:rejected} as any,{} as any)
  const replica=new ReplicaController({} as any,{} as any,{} as any,{queryVersion:rejected} as any)
  await expect(workbench.getAccess(request)).rejects.toThrow('forbidden')
  await expect(workbench.getRoleAccess(request,'warehouse')).rejects.toThrow('forbidden')
  await expect(replica.localVersion(request)).rejects.toThrow('forbidden')
 })
})
