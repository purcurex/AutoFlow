import { ConfigService } from '@nestjs/config'
import { CollectedWorkbenchService } from './collected-workbench.service'
function setup(employeeIds:string[]|null=['e1']){
 const db={query:jest.fn(async(_sql:string,_params:any[])=>[{id:'c1',code:'C1',name:'Client'}])}
 const s=new CollectedWorkbenchService(db as any,{} as any,new ConfigService())
 const c={signature:'v1',user:{workbenchRoles:['sales'],businessRole:'salesperson'},batch:{id:'b',company_id:'100'},filter:{employeeIds},org:{members:[{employeeId:'e1',fopUserId:'u1'},{employeeId:'e2',fopUserId:'u2'}]}}
 jest.spyOn(s as any,'context').mockResolvedValue(c)
 return {s,db,c}
}
it('queries persisted customer ownership, literal search and warehouse with the current scope',async()=>{
 const {s,db}=setup();expect(await s.stockCustomers('u',{search:'%Client',warehouseCode:'HZ'})).toEqual({items:[{id:'c1',code:'C1',name:'Client'}],total:1})
 expect(db.query.mock.calls[0][1]).toEqual(['b','100',['u1'],'%client','HZ'])
 expect(db.query.mock.calls[0][0]).toContain('hz_fop_collected_customer_registrations')
})
it('does not widen an unbound or ambiguous employee scope',async()=>{
 const {s,db,c}=setup();c.org.members[1].fopUserId='u1';await s.stockCustomers('u',{});expect(db.query.mock.calls[0][1][2]).toEqual([])
})
it('allows the administrator scope but refuses truncated customer results',async()=>{
 const {s,db}=setup(null);db.query.mockResolvedValue(Array.from({length:101},(_,i)=>({id:String(i),code:'C',name:'Client'})))
 await expect(s.stockCustomers('u',{})).rejects.toMatchObject({response:{code:'fop_reserved_customers_search_required'}})
 expect(db.query.mock.calls[0][1][2]).toBeNull()
})
it('refuses a changed authorization before returning customer names',async()=>{
 const {s,c}=setup();jest.spyOn(s as any,'context').mockResolvedValueOnce(c).mockResolvedValueOnce({...c,authorizationSignature:'revoked'})
 await expect(s.stockCustomers('u',{})).rejects.toMatchObject({status:403})
})
