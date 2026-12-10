import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { ApprovalPreviewDto, ApprovalSubmitDto } from './fop-approval.dto'
import { approvalEntity } from './fop-approval.types'
import { FopApprovalService } from './fop-approval.service'
import { FopDataService } from './fop-data.service'
import { DemoFopDataProvider } from './fop-demo.provider'
import { KingdeeNativeApprovalAdapter } from './fop-kingdee.approval'
import { KingdeeRealtimeAdapter } from './fop-kingdee.realtime'
import { MockWorkbenchCapabilities } from '../workbench-replica/mock-workbench-capabilities'

const legacyQueue='allocation_review' as any
const identity={tenantId:'tenant',userId:'user'}
const preview={queue:legacyQueue,orderIds:['1']}
const request={queue:legacyQueue,requestId:'12345678-1234-4234-8234-123456789abc',items:[{orderId:'1',version:'f'.repeat(64)}]}
const command:any={tenantId:'tenant',orderId:'1',id:'2',number:'AO2',entity:'hzkj_alloc_bill',status:'B',eligible:true,version:'v1',operation:'audit',idempotencyKey:'a'.repeat(64),requestId:request.requestId,actorAccountId:'actor',currentScope:{actorAccountId:'actor'}}
const rejected={status:400,message:'配货单审核已移除，请在 FOP 操作'}

it('rejects legacy HTTP DTOs with an explicit message and exposes no allocation entity mapping',async()=>{
 for(const value of [plainToInstance(ApprovalPreviewDto,preview),plainToInstance(ApprovalSubmitDto,request)]){
  const errors=await validate(value)
  expect(errors.find(e=>e.property==='queue')?.constraints?.isIn).toBe(rejected.message)
 }
 expect(approvalEntity('review')).toBe('hzkj_orders')
 expect(()=>approvalEntity(legacyQueue)).toThrow(rejected.message)
})
it('rejects direct local mock preview and submit before any SQL or transaction',async()=>{
 const db:any={options:{database:'autoflow_workbench_mock',type:'postgres',host:'127.0.0.1'},query:jest.fn(),transaction:jest.fn()}
 const local:any={mock:true,getOrders:jest.fn()}
 const service=new MockWorkbenchCapabilities(db,local)
 await expect(service.preview('account',preview)).rejects.toMatchObject(rejected)
 await expect(service.submit('account',request)).rejects.toMatchObject(rejected)
 expect(db.query).not.toHaveBeenCalled();expect(db.transaction).not.toHaveBeenCalled();expect(local.getOrders).not.toHaveBeenCalled()
})
it('rejects the service mock dispatch before any local or provider access',async()=>{
 const data:any={approvalContext:jest.fn()},provider:any={approveDocument:jest.fn()},db:any={query:jest.fn(),transaction:jest.fn()}
 const service=new FopApprovalService(data,provider,{enabled:true,mock:true} as any,db)
 await expect(service.preview('account',preview)).rejects.toMatchObject(rejected)
 await expect(service.submit('account',request)).rejects.toMatchObject(rejected)
 expect(data.approvalContext).not.toHaveBeenCalled();expect(provider.approveDocument).not.toHaveBeenCalled();expect(db.query).not.toHaveBeenCalled();expect(db.transaction).not.toHaveBeenCalled()
})
it('rejects data-service context before account or provider queries',async()=>{
 const users:any={findById:jest.fn()},provider:any={readApprovalContext:jest.fn()}
 await expect(new FopDataService(users,provider).approvalContext('account',legacyQueue,'1')).rejects.toMatchObject(rejected)
 expect(users.findById).not.toHaveBeenCalled();expect(provider.readApprovalContext).not.toHaveBeenCalled()
})
it('rejects direct demo targets and writes without loading or mutating the demo workspace',async()=>{
 const workspace={getWorkspace:jest.fn()}
 const provider=new DemoFopDataProvider(workspace,{FOP_DATA_MODE:'demo',NODE_ENV:'test'})
 const permissions=jest.spyOn(provider,'resolvePermissions')
 await expect(provider.approvalTargets(identity,legacyQueue,'1')).rejects.toThrow('Allocation approval is not supported')
 await expect(provider.approveDocument(identity,command)).rejects.toThrow('Allocation approval is not supported')
 expect(permissions).not.toHaveBeenCalled();expect(workspace.getWorkspace).not.toHaveBeenCalled()
})
it.each(['native','realtime'])('rejects direct %s adapter preflight and execution before transport',async kind=>{
 const call=jest.fn()
 const adapter=kind==='native'?new KingdeeNativeApprovalAdapter(['100000'],'hyperzone',call):new KingdeeRealtimeAdapter({get:()=>undefined},['100000'],call)
 const context=adapter instanceof KingdeeNativeApprovalAdapter?adapter.context(identity,{} as any,legacyQueue,'1'):adapter.approval(identity,{} as any,legacyQueue,'1')
 await expect(context).rejects.toThrow('Allocation approval is not supported')
 await expect(adapter.approve(identity,command)).rejects.toThrow('Allocation approval is not supported')
 expect(call).not.toHaveBeenCalled()
})
