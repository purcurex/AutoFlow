import { readCrmOwnership, matchCrmOwners } from './crm-ownership'
describe('local CRM ownership',()=>{
 it('uses the authenticated account and local employee/department binding',async()=>{
  const query=jest.fn().mockResolvedValue([{userId:'actor',ownerName:'王明',departmentId:'dept',departmentName:'业务一部'}])
  const result=await readCrmOwnership({query} as any,['actor','actor'])
  expect(query.mock.calls[0][1]).toEqual([['actor']]);expect(result.get('actor')).toMatchObject({ownerName:'王明',departmentName:'业务一部'})
  expect(query.mock.calls[0][0]).toContain('archived_at IS NULL')
 })
 it('does not query for empty collections',async()=>{const query=jest.fn();expect((await readCrmOwnership({query} as any,[])).size).toBe(0);expect(query).not.toHaveBeenCalled()})
 it('matches Chinese and English names literally within the authorized directory and selected department',()=>{
  const directory=new Map([
   ['a',{userId:'a',ownerName:'袁倩倩（Wendy）',departmentId:'d1',departmentName:'业务三部'}],
   ['b',{userId:'b',ownerName:'Wendy Chen',departmentId:'d2',departmentName:'业务四部'}],
  ])
  expect(matchCrmOwners(directory,{search:'袁倩'})).toEqual(['a'])
  expect(matchCrmOwners(directory,{search:' wEnDy ',department:'业务四部'})).toEqual(['b'])
  expect(matchCrmOwners(directory,{search:'%'})).toEqual([])
  expect(matchCrmOwners(directory,{department:'业务一部'})).toEqual([])
 })
})
