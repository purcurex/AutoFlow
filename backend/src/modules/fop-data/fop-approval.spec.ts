import { FopApprovalService } from './fop-approval.service'
import { approvalVersion } from './fop-approval.types'
import { FopIntegrationUnavailableError } from './fop-data.types'
function setup(){
 const identity={tenantId:'t',userId:'u'}
 const target={tenantId:'t',orderId:'o',id:'o',number:'TO1',entity:'hzkj_orders',status:'B',eligible:true,reason:null,version:'v1'}
 const context={identity,order:{id:'o',orderNumber:'TO1'},inQueue:true,targets:[target]}
 const data={approvalContext:jest.fn().mockResolvedValue(context)}
 const provider={source:'fop',approveDocument:jest.fn().mockResolvedValue({status:'approved',message:'approved',warning:null})}
 const service=new FopApprovalService(data as any,provider as any)
 const request:any={queue:'review',requestId:'12345678-1234-4234-8234-123456789abc',items:[{orderId:'o',version:approvalVersion([target] as any)}]}
 return{service,data,provider,target,context,request}
}
it('rejects retired allocation preview and submit before any provider or database operation',async()=>{
 const {service,data,provider,request}=setup()
 await expect(service.preview('a',{queue:'allocation_review',orderIds:['o']} as any)).rejects.toMatchObject({status:400})
 await expect(service.submit('a',{...request,queue:'allocation_review'})).rejects.toMatchObject({status:400})
 expect(data.approvalContext).not.toHaveBeenCalled();expect(provider.approveDocument).not.toHaveBeenCalled()
})
it.each(['A','B','C'])('only audits submitted B, current status %s',async status=>{
 const {service,data,provider,target,context,request}=setup()
 const current={...target,status};data.approvalContext.mockResolvedValue({...context,targets:[current]})
 const preview=await service.preview('a',{queue:'review',orderIds:['o']})
 expect(preview.items[0].eligible).toBe(status==='B')
 await service.submit('a',{...request,items:[{orderId:'o',version:preview.items[0].version}]})
 expect(provider.approveDocument).toHaveBeenCalledTimes(status==='B'?1:0)
})
it('blocks stale versions and changed ownership before writing',async()=>{
 const x=setup();x.request.items[0].version='f'.repeat(64)
 expect((await x.service.submit('a',x.request)).items[0].status).toBe('blocked')
 expect(x.provider.approveDocument).not.toHaveBeenCalled()
 const y=setup();y.data.approvalContext.mockResolvedValueOnce(y.context).mockResolvedValueOnce(y.context).mockRejectedValue(new Error('ownership changed'))
 expect((await y.service.submit('a',y.request)).items[0].status).toBe('blocked');expect(y.provider.approveDocument).not.toHaveBeenCalled()
})
it.each([{tenantId:'other'},{orderId:'other'},{id:'other'},{entity:'hzkj_alloc_bill'}])('rejects mismatched target %j',async change=>{
 const x=setup();x.data.approvalContext.mockResolvedValue({...x.context,targets:[{...x.target,...change}]})
 await expect(x.service.preview('a',{queue:'review',orderIds:['o']})).rejects.toThrow()
 expect(x.provider.approveDocument).not.toHaveBeenCalled()
})
it('preserves warnings and stable request keys',async()=>{
 const x=setup();x.provider.approveDocument.mockResolvedValue({status:'approved',message:'approved',warning:'local sync pending'} as any)
 expect((await x.service.submit('a',x.request)).items[0].documents[0].warning).toBe('local sync pending')
 await x.service.submit('a',x.request)
 expect((x.provider.approveDocument.mock.calls as any)[0][1].idempotencyKey).toBe((x.provider.approveDocument.mock.calls as any)[1][1].idempotencyKey)
})
it('stops remaining batch after an uncertain write without retrying',async()=>{
 const x=setup();x.provider.approveDocument.mockRejectedValue(new Error('timeout'));x.request.items.push({orderId:'o2',version:x.request.items[0].version})
 const r=await x.service.submit('a',x.request)
 expect(r.items.map(r=>r.status)).toEqual(['unknown','blocked']);expect(x.provider.approveDocument).toHaveBeenCalledTimes(1)
})
it('reports disabled audit as not submitted',async()=>{
 const x=setup();x.provider.approveDocument.mockRejectedValue(new FopIntegrationUnavailableError('fop_approval_not_configured'))
 expect((await x.service.submit('a',x.request)).items[0]).toMatchObject({status:'blocked',code:'fop_approval_not_configured'})
})
