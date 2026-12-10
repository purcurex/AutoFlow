import { KingdeeFopDataProvider } from './fop-kingdee.provider'
it.each(['true','false'])('employee selection only reads the local directory with proxy flag %s',async flag=>{
 const network=jest.fn(()=>{throw Error('FOP network reached')})
 const store:any={list:jest.fn(async()=>({items:[],scopeVersion:'v1',nextCursor:null}))}
 const p=new KingdeeFopDataProvider({get:k=>k==='FOP_KINGDEE_SHARED_PROXY'?flag:undefined},network as any,undefined,undefined,store)
 expect(await p.listBindingEmployees()).toMatchObject({items:[]});expect(network).not.toHaveBeenCalled()
})
it('missing directory never triggers FOP from the employee selector or shared-proxy binding',async()=>{
 const network=jest.fn(()=>{throw Error('FOP network reached')})
 const p=new KingdeeFopDataProvider({get:k=>k==='FOP_KINGDEE_SHARED_PROXY'?'true':undefined},network as any)
 await expect(p.listBindingEmployees()).rejects.toMatchObject({code:'fop_employee_directory_not_synced'})
 await expect(p.verifyEmployeeBinding('11','21','ID-000007')).rejects.toMatchObject({code:'fop_employee_directory_not_synced'})
 expect(network).not.toHaveBeenCalled()
})
