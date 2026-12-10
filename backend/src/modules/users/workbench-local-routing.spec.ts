import { FulfillmentOrdersController } from './workbench.controller'
import { LocalWorkbenchService } from '../workbench-replica/local-workbench.service'
import { ConfigService } from '@nestjs/config'

const req = { user: { userId: 'account', sessionVersion: 2 } } as any
describe('workbench query routing', () => {
  it('routes every ordinary list, detail and export locally across all five workbenches', async () => {
    const upstream = jest.fn(() => { throw new Error('ordinary query reached FOP') })
    const data = new Proxy({}, { get: () => upstream })
    const methods = ['getOrders', 'getStockOrders', 'getRmaOrders', 'getPurchaseReturns', 'getPurchaseGroups', 'getPurchaseGroupDetails', 'getReceiptNotices',
      'exportOrders', 'exportStockOrders', 'exportRmaOrders', 'exportPurchaseReturns', 'exportPurchaseGroups']
    const local: any = { enabled: true, mock: false }
    for (const method of methods) local[method] = jest.fn(async () => method.startsWith('export') ? Buffer.from('local export') : { source: 'local' })
    const controller = new FulfillmentOrdersController(data as any, {} as any, local)
    for (const queue of ['unpaid', 'review', 'dispatch', 'procurement', 'procurement_shipping', 'allocation', 'allocation_review', 'shipping', 'exceptions']) {
      const query = { queue, page: 1, pageSize: 50 }
      expect(await controller.getOrders(req, query as any)).toEqual({ source: 'local' })
      expect(local.getOrders).toHaveBeenLastCalledWith('account', query)
    }
    for (const method of methods.filter(name => name !== 'getOrders' && name !== 'getPurchaseGroupDetails')) {
      await (controller as any)[method](req, { mode: 'filtered' })
      expect(local[method]).toHaveBeenCalledWith('account', { mode: 'filtered' }, ...(method.startsWith('export') ? [2] : []))
    }
    await controller.getPurchaseGroupDetails(req, 'purchase-1', {} as any)
    expect(local.getPurchaseGroupDetails).toHaveBeenCalledWith('account', 'purchase-1', {})
    expect(upstream).not.toHaveBeenCalled()
    local.getOrders.mockRejectedValueOnce(new Error('local unavailable'))
    await expect(controller.getOrders(req, { queue: 'review', page: 1, pageSize: 50 })).rejects.toThrow('local unavailable')
    expect(upstream).not.toHaveBeenCalled()
  })
  it('keeps audit preview and submission on the execution service without writing local business state', async () => {
    const localAccess = jest.fn(() => { throw new Error('audit touched local query state') })
    const local = new Proxy({}, { get: () => localAccess })
    const approvals = { preview: jest.fn(async () => ({ source: 'fop' })), submit: jest.fn(async () => ({ source: 'fop' })) }
    const controller = new FulfillmentOrdersController({} as any, approvals as any, local as any)
    const preview = { queue: 'review', orderIds: ['o1'] }, submit = { queue: 'review', requestId: 'request-1', items: [] }
    expect(await controller.previewApproval(req, preview as any)).toEqual({ source: 'fop' })
    expect(await controller.submitApproval(req, submit as any)).toEqual({ source: 'fop' })
    expect(approvals.preview).toHaveBeenCalledWith('account', preview, 2)
    expect(approvals.submit).toHaveBeenCalledWith('account', submit, 2)
    expect(localAccess).not.toHaveBeenCalled()
  })
  it.each([undefined, { enabled: false }])('fails closed for missing/disabled local replica and never invokes historical list APIs', async local => {
    const old = jest.fn(() => { throw new Error('historical source accessed') })
    const controller = new FulfillmentOrdersController({ getOrders: old, getRmaOrders: old, getStockOrders: old, exportOrders: old } as any, {} as any, local as any)
    await expect(controller.getOrders(req, { queue: 'review', page: 1, pageSize: 50 })).rejects.toMatchObject({ response: { code: 'fop_feature_not_configured' } })
    expect(() => controller.getRmaOrders(req, {} as any)).toThrow('local replica')
    expect(() => controller.getStockOrders(req, {} as any)).toThrow('local replica')
    await expect(controller.exportOrders(req, {} as any)).rejects.toMatchObject({ status: 503 })
    expect(old).not.toHaveBeenCalled()
  })
  it('uses dedicated real APIs for inventories but preserves the explicit local mock', async () => {
    const remote = jest.fn(async () => ({ marker: 'real-dedicated' })), mock = jest.fn(async () => ({ marker: 'mock' }))
    const data = { getAllocationInventory: remote, getStockInventory: remote, getStockCustomers: remote }
    const local = { enabled: true, mock: false, getAllocationInventory: mock, getStockInventory: mock, getStockCustomers: mock }
    const controller = new FulfillmentOrdersController(data as any, {} as any, local as any)
    expect(await controller.getAllocationInventory(req, {} as any)).toEqual({ marker: 'real-dedicated' })
    expect(await controller.getStockInventory(req, {} as any)).toEqual({ marker: 'real-dedicated' })
    expect(await controller.getStockCustomers(req, {} as any)).toEqual({ marker: 'mock' })
    local.mock = true
    expect(await controller.getAllocationInventory(req, {} as any)).toEqual({ marker: 'mock' })
    expect(await controller.getStockInventory(req, {} as any)).toEqual({ marker: 'mock' })
  })
  it.each([undefined, { enabled: false }])('never queries remote contacts without a local dataset', async local => {
    const remote=jest.fn(()=>{throw Error('remote contacts reached')})
    const controller=new FulfillmentOrdersController({getRealtimeSupplierContacts:remote,getRealtimeSupplierChat:remote} as any,{} as any,local as any)
    expect(()=>controller.getSupplierFollowUps(req,'o1',{} as any)).toThrow('本地')
    expect(()=>controller.getSupplierChat(req,'o1','p1',{contactVersion:'v1'} as any)).toThrow('本地')
    expect(remote).not.toHaveBeenCalled()
  })
  it('blocks exports without a local dataset instead of falling through to old live exports', async () => {
    const old = jest.fn(() => { throw new Error('old live export reached') })
    const local = new LocalWorkbenchService({query:async()=>[]} as any, { findById: async () => ({ id: 'account', role: 'admin', sessionVersion: 2 }) } as any,
      new ConfigService({ WORKBENCH_READ_MODE: 'local', WORKBENCH_MOCK_ENABLED: 'false', FOP_QUERIES_PAUSED: 'true' }))
    const controller = new FulfillmentOrdersController({ exportOrders: old, exportStockOrders: old, exportRmaOrders: old, exportPurchaseReturns: old, exportPurchaseGroups: old } as any, {} as any, local)
    for (const method of ['exportOrders', 'exportStockOrders', 'exportRmaOrders', 'exportPurchaseReturns', 'exportPurchaseGroups'] as const) {
      await expect(controller[method](req, { mode: 'filtered' } as any)).rejects.toMatchObject({ status: 409 })
    }
    expect(old).not.toHaveBeenCalled()
  })
})

it('never falls back to FOP dashboard analytics when local collection is unavailable',()=>{
 const upstream=jest.fn(()=>{throw new Error('FOP 429')})
 const controller=new FulfillmentOrdersController({getDashboard:upstream} as any,{} as any,{enabled:true,mock:false} as any)
 expect(()=>controller.getDashboard(req,{} as any)).toThrow('Local dashboard')
 expect(upstream).not.toHaveBeenCalled()
})
it('routes stock supplier queries and launch to the collected local reader',async()=>{
 const upstream=jest.fn(()=>{throw Error('upstream reached')}),supplierContacts=jest.fn().mockResolvedValue({source:'fop',items:[]})
 const controller=new FulfillmentOrdersController(new Proxy({},{get:()=>upstream}) as any,{} as any,{enabled:true,mock:false} as any,{enabled:true,supplierContacts} as any)
 await controller.getStockSupplierFollowUps(req,'s1')
 await controller.getStockSupplierChat(req,'s1','p1',{contactVersion:'a'.repeat(64)})
 expect(supplierContacts).toHaveBeenNthCalledWith(1,'account',{context:'stock',orderId:'s1',queue:'procurement_shipping'})
 expect(supplierContacts).toHaveBeenNthCalledWith(2,'account',{context:'stock',orderId:'s1',queue:'procurement_shipping'},{purchaseOrderId:'p1',contactVersion:'a'.repeat(64)})
 expect(upstream).not.toHaveBeenCalled()
})

it('retires historical remote analytics routes before touching any provider',async()=>{
 const remote=jest.fn(()=>{throw Error('FOP reached')})
 const controller=new FulfillmentOrdersController(new Proxy({},{get:()=>remote}) as any,{} as any,{enabled:true,mock:false} as any)
 for(const method of ['getOrderVolume','searchCustomers','getVolumeOrders','getReceipts','getVolumeReceipts','getFreight','getFreightDetails','getSalesPerformance','getSalesPerformanceDetails']){
  await expect((controller as any)[method](req,{})).rejects.toMatchObject({status:410,response:{code:'legacy_analytics_retired'}})
 }
 expect(remote).not.toHaveBeenCalled()
})
it('reads the stock customer selector from the published local catalogue',async()=>{
 const remote=jest.fn(()=>{throw Error('remote customer query')})
 const collected:any={enabled:true,stockCustomers:jest.fn(async()=>({items:[{id:'c1',name:'Client',code:'C1'}],total:1}))}
 const controller=new FulfillmentOrdersController({getStockCustomers:remote} as any,{} as any,undefined,collected)
 expect((await controller.getStockCustomers(req,{search:'Client'})).total).toBe(1)
 expect(collected.stockCustomers).toHaveBeenCalledWith('account',{search:'Client'});expect(remote).not.toHaveBeenCalled()
})
