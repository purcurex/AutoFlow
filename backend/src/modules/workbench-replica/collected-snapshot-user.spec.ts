import { CollectedWorkbenchService } from './collected-workbench.service'
import { ConfigService } from '@nestjs/config'
import { UsersService } from '../users/users.service'
import { User } from '../users/user.entity'

it('reads the account on the existing snapshot connection instead of borrowing another pool slot', async () => {
 const manager={findOne:jest.fn().mockResolvedValue(null)}
 const runner={manager,connect:jest.fn(),startTransaction:jest.fn(),query:jest.fn(),commitTransaction:jest.fn(),release:jest.fn()}
 const source={createQueryRunner:()=>runner}
 const users={findById:jest.fn().mockResolvedValue(null)}
 const service=new CollectedWorkbenchService(source as any,users as any,new ConfigService())
 await expect((service as any).snapshots.run(source,()=>(service as any).context('u'),async()=>{})).rejects.toThrow()
 expect(users.findById).toHaveBeenCalledWith('u',manager)
 expect(runner.release).toHaveBeenCalled()
})
it('uses the supplied entity manager for account reads and the repository outside a snapshot', async () => {
 const repository={findOne:jest.fn().mockResolvedValue({id:'live'})}
 const manager={findOne:jest.fn().mockResolvedValue({id:'snapshot'})}
 const service=Object.create(UsersService.prototype)
 service.usersRepository=repository
 expect(await service.findById('u',manager)).toEqual({id:'snapshot'})
 expect(manager.findOne).toHaveBeenCalledWith(User,{where:{id:'u'}})
 expect(repository.findOne).not.toHaveBeenCalled()
 expect(await service.findById('u')).toEqual({id:'live'})
})
