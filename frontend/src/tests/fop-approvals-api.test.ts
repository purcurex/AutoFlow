import { beforeEach, expect, it, vi } from 'vitest'
import api from '@/api'
import { previewOrderApproval, submitOrderApproval } from '@/api/fop-approvals'
vi.mock('@/api',()=>({default:{post:vi.fn()}}))
beforeEach(()=>vi.clearAllMocks())
it('rejects retired runtime queues before making a request',async()=>{
 await expect(previewOrderApproval('allocation_review' as any,['o'])).rejects.toThrow('配货单审核已移除')
 await expect(submitOrderApproval('allocation_review' as any,'r',[{orderId:'o',version:'v'}])).rejects.toThrow('配货单审核已移除')
 expect(api.post).not.toHaveBeenCalled()
})
it('retains fulfillment preview and submit contracts',async()=>{
 await previewOrderApproval('review',['o'])
 await submitOrderApproval('review','r',[{orderId:'o',version:'v'}])
 expect(api.post).toHaveBeenNthCalledWith(1,'/autoflow/integrations/fop/fulfillment-orders/approvals/preview',{queue:'review',orderIds:['o']},{timeout:120000})
 expect(api.post).toHaveBeenNthCalledWith(2,'/autoflow/integrations/fop/fulfillment-orders/approvals',{queue:'review',requestId:'r',items:[{orderId:'o',version:'v'}]},{timeout:120000})
})
