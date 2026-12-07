// Verify source field/filter/permission contracts independently of the shared layout, tested in single-sheet.spec.ts.
jest.mock('../workbench-export/single-sheet',()=>({...jest.requireActual('../workbench-export/single-sheet'),singleSheetWorkbook:jest.fn()}))
import { ConfigService } from '@nestjs/config'
import * as ExcelJS from 'exceljs'
import { LocalWorkbenchService } from './local-workbench.service'

const order = { id: 'o1', orderNumber: 'TO1', shopifyOrderNumber: '#1', customerName: 'Client', storeName: 'Shop', salesperson: 'Sales', warehouse: 'Hangzhou',
  amount: 20, currency: 'USD', paidAt: '2026-11-01T00:00:00Z', createdAt: '2026-11-01T00:00:00Z', reviewStatus: 'pending', paymentStatus: 'paid', items: [{ sku: 'SKU', name: 'Product', imageUrl: null, variant: '', quantity: 2 }] }
function setup() {
  const user = { id: 'account', role: 'admin', businessRole: 'admin', sessionVersion: 2, organizationWorkspaceOwnerId: 'workspace', workbenchRoles: [] }
  const company = { connection_id: 'connection', company_id: 'company', active_dataset_id: 'dataset', dataset_state: 'active', validated_at: new Date(), activated_at: new Date(),
    tenant_id: 'tenant', source_company_id: '10', workspace_owner_id: 'workspace', scope_version: '1', verified_at: new Date(), expires_at: new Date(Date.now() + 60_000), applied_watermarks: { _local: { projectionRevision: '7' } } }
  const proof = { scopeVersion: 'scope-1', ownershipVector: { orders: '7' } }
  const grant = { verified_at: company.verified_at, source_as_of: company.verified_at, expires_at: company.expires_at }
  const db = { query: jest.fn(async (sql: string) => sql.includes('hz_fop_resource_grants') ? [grant] : sql.includes('hz_fop_sync_streams') ? [{ stream_key: 'orders', source_scope_version: 'scope-1', applied_cursor: '7' }] : sql.includes('FROM hz_fop_connections') ? [company] : []) }
  const authorization = { refresh: jest.fn(async (_scope: unknown) => proof), ensure: jest.fn(async () => undefined) }
  const users = { findById: jest.fn(async () => user) }
  const service = new LocalWorkbenchService(db as any, users as any, new ConfigService({ WORKBENCH_READ_MODE: 'local', WORKBENCH_MOCK_ENABLED: 'false' }), authorization as any)
  let reads = 0
  const read = jest.spyOn(service, 'getOrders').mockImplementation(async (_id, query) => {
    reads++
    return { items: [structuredClone(order)], total: 1, page: query.page, pageSize: query.pageSize, source: 'fop',
      replica: { readMode: 'local', datasetId: company.active_dataset_id, revision: `company:${company.applied_watermarks._local.projectionRevision}` } } as any
  })
  return { service, authorization, company, user, users, grant, read, proof, readCount: () => reads }
}
describe('real local replica exports with offline authorization source', () => {
  it('exports the last local snapshot while FOP is unavailable and source leases have expired', async () => {
    const { service, authorization, company, grant } = setup()
    const expired=new Date('2026-01-01T00:00:00Z')
    company.verified_at=expired;company.expires_at=expired;grant.verified_at=expired;grant.source_as_of=expired;grant.expires_at=expired
    authorization.refresh.mockRejectedValue(new Error('FOP 429'))
    const buffer=await service.exportOrders('account',{queue:'review',mode:'filtered'},2)
    const book=new ExcelJS.Workbook();await book.xlsx.load(buffer as unknown as ExcelJS.Buffer)
    expect(book.getWorksheet('订单清单')?.getCell('A2').text).toBe('TO1')
    expect(authorization.refresh).not.toHaveBeenCalled()
    expect(authorization.ensure).not.toHaveBeenCalled()
  })
  it('rejects a local grant change before export delivery',async()=>{
    const {service,grant,read}=setup()
    const original=read.getMockImplementation()!
    let n=0
    read.mockImplementation(async(id,query)=>{
      const result=await original(id,query)
      if(++n===2)Object.assign(grant,{decision:'deny',grant_version:'2'})
      return result
    })
    await expect(service.exportOrders('account',{queue:'review',mode:'filtered'},2)).rejects.toMatchObject({response:{code:'workbench_replica_export_changed'}})
  })
  it.each(['dataset', 'revision', 'session', 'content'])('refuses delivery after %s changes during complete re-read', async change => {
    const { service, company, user, read } = setup()
    const original = read.getMockImplementation()!
    let n = 0
    read.mockImplementation(async (id, query) => {
      const result = await original(id, query)
      if (++n === 2) {
        if (change === 'dataset') company.active_dataset_id = 'replaced'
        if (change === 'revision') company.applied_watermarks._local.projectionRevision = '8'
        if (change === 'session') user.sessionVersion++
        if (change === 'content') result.items[0].amount = 99
      }
      return result
    })
    await expect(service.exportOrders('account', { queue: 'review', mode: 'filtered' }, 2)).rejects.toThrow()
    expect(read).toHaveBeenCalledTimes(2)
  })
})
