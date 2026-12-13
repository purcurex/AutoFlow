import { ForbiddenException, UnauthorizedException } from '@nestjs/common'
import { OpportunitiesService } from './opportunities.service'

describe('opportunity permission boundary', () => {
  it('applies salesperson search and department to both count and page without broadening ownership',async()=>{
    const source={query:jest.fn().mockResolvedValue([{userId:'a',ownerName:'王明 Wendy',departmentName:'业务一部'}])}
    const service=new OpportunitiesService(source as any)
    const scope={actor:{id:'a',role:'user'},ids:['a'],workspaces:['workspace']}
    const result=await (service as any).conditions(scope,{search:'wendy',department:'业务一部'})
    expect(source.query.mock.calls[0][1]).toEqual([['a']])
    expect(result.args).toEqual([['a'],['workspace'],['a'],'%wendy%',['a']])
    expect(result.where).toContain('customer.owner_user_id')
    expect(result.where).toContain('ANY($3::uuid[])')
    expect(result.where).toContain('ANY($5::uuid[])')
    expect(result.where).toContain('customer.number ILIKE $4')
    expect(result.where).toContain('o.local_customer_code ILIKE $4')
    const empty=await (service as any).conditions(scope,{department:'业务四部'})
    expect(empty.args[2]).toEqual([])
  })
  it('rejects disabled accounts before any local business read', async () => {
    const repo={findOne:async()=>({id:'a',accountDisabled:true,role:'admin'})}
    const source={getRepository:()=>repo}
    await expect(new OpportunitiesService(source as any).list('a',{})).rejects.toBeInstanceOf(UnauthorizedException)
  })
  it('rejects a missing account before options or query', async () => {
    const source={getRepository:()=>({findOne:async()=>null})}
    await expect(new OpportunitiesService(source as any).options('a')).rejects.toBeInstanceOf(UnauthorizedException)
  })
  it('honors existing business access denial', async () => {
    const source={getRepository:()=>({findOne:async()=>({id:'a',accountDisabled:false,role:'user',businessRole:'none'})})}
    await expect(new OpportunitiesService(source as any).list('a',{})).rejects.toBeInstanceOf(ForbiddenException)
  })
})

it('persists the authenticated creator as salesperson and audit actor for direct creation',async()=>{
 const service=new OpportunitiesService({} as any)
 const query=jest.fn().mockResolvedValue([{id:'created'}])
 const scope={actor:{id:'operator',role:'user',accountDisabled:false},ids:['operator'],workspaces:[]}
 jest.spyOn(service as any,'write').mockImplementation(async(_actor:any,work:any)=>work({query},scope))
 jest.spyOn(service as any,'readDetail').mockResolvedValue({id:'created'})
 await service.create('operator',{customerName:'Customer'})
 expect(query.mock.calls[0][1].slice(2,5)).toEqual(['operator',null,'operator'])
 await expect(service.create('operator',{customerName:'Customer',ownerUserId:'other'})).rejects.toThrow()
})
