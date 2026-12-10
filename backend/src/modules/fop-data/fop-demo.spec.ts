// Business/authorization assertions inspect source tables; shared single-sheet output has independent roundtrip coverage.
jest.mock('../workbench-export/single-sheet',()=>({...jest.requireActual('../workbench-export/single-sheet'),singleSheetWorkbook:jest.fn()}))
import * as ExcelJS from 'exceljs'
import { FopApprovalService } from './fop-approval.service'
import { ORGANIZATION_EMPLOYEE_SEEDS, ORGANIZATION_NODE_SEEDS } from '../organization/organization.seed'
import { FopDataService } from './fop-data.service'
import { FopDataProvider, FopOrderCandidate, FopIdentity, UnconfiguredFopDataProvider } from './fop-data.types'
import { UsersService } from '../users/users.service'
import { UserRole } from '../users/user.entity'

const users = { findById: async (id: string) => ({ id, role: UserRole.ADMIN, businessRole: 'admin', businessEmployeeId: 'employee-1', fopTenantId: null, fopUserId: null, workbenchRoles: [] }) } as unknown as UsersService
class OptInDemoProvider extends FopDataProvider {
  readonly source = 'mock' as const
  demoIdentity(id: string) { return { tenantId: `demo:${id}`, userId: id } }
  isConfigured() { return true }
  async resolvePermissions(subject: FopIdentity) { return { subject, allowedOrderIds: [] } }
  async listOrders() { return [] }
}

describe('explicit demo identity', () => {
  it('uses the authenticated local identity without requiring or changing a real FOP binding', async () => {
    const data = new FopDataService(users, new OptInDemoProvider())
    expect(await data.getDataAccess('alice')).toMatchObject({ source: 'mock', mode: 'demo', status: 'ready', binding: { tenantId: 'demo:alice', userId: 'alice' } })
  })
  it('allows local administrators to discover capabilities without an FOP connection', async () => {
    expect(await new FopDataService(users, new UnconfiguredFopDataProvider()).getDataAccess('alice')).toMatchObject({ status: 'ready', binding: null })
  })
})

/** 合并后的新筛选不能被旧金蝶分页入口静默忽略，否则会把待办当成已完成清单返回。 */
describe('legacy paged order filter compatibility', () => {
  function setupPagedOrders() {
    const queryOrders = jest.fn().mockResolvedValue({ items: [], total: 0 })
    const provider = Object.assign(new OptInDemoProvider(), { pagedOrders: true, queryOrders })
    return { queryOrders, service: new FopDataService(users, provider) }
  }

  it.each([
    { timeRange: '1w' as const },
    { shippingCountryCode: 'US' },
  ])('rejects unsupported upstream filter %j before querying pending orders', async filter => {
    const { service, queryOrders } = setupPagedOrders()
    await expect(service.getOrders('alice', { queue: 'review', page: 1, pageSize: 20, ...filter }))
      .rejects.toMatchObject({ response: { code: 'fop_feature_not_configured' } })
    expect(queryOrders).not.toHaveBeenCalled()
  })

  it('keeps ordinary pending-order pagination available when completed is false', async () => {
    const { service, queryOrders } = setupPagedOrders()
    await expect(service.getOrders('alice', { queue: 'review', page: 1, pageSize: 20, completed: false }))
      .resolves.toMatchObject({ items: [], total: 0 })
    expect(queryOrders).toHaveBeenCalledTimes(1)
  })
})

import { DemoFopDataProvider } from './fop-demo.provider'
import { FULFILLMENT_QUEUE_ROLES } from '../users/dto/workbench.dto'
const workspace = {
  source: 'mock' as const, canEdit: true as const,
  nodes: [{ id: 'org-1', name: 'HyperZone', kind: 'organization' as const, parentId: null, sortOrder: 0 },
    { id: 'marketing', name: '营销中心', kind: 'department' as const, parentId: 'org-1', sortOrder: 0 },
    { id: 'dept-1', name: 'North America', kind: 'department' as const, parentId: 'sales-1', sortOrder: 0 },
    { id: 'sales-1', name: '业务一部', kind: 'department' as const, parentId: 'marketing', sortOrder: 1 },
    { id: 'sales-2', name: '业务二部', kind: 'department' as const, parentId: 'marketing', sortOrder: 2 },
    { id: 'dept-2', name: 'Europe', kind: 'department' as const, parentId: 'sales-2', sortOrder: 1 }],
  employees: [{ id: 'employee-1', name: 'Alice Chen', code: 'EMP001', email: 'alice@example.test', departmentId: 'sales-1', workbenchRoles: ['sales'] },
    { id: 'employee-2', name: 'Ben Wu', code: 'EMP002', email: 'ben@example.test', departmentId: 'sales-2', workbenchRoles: ['sales'] }],
}
const organizations = { getWorkspace: async (_id: string) => workspace }
const env = { FOP_DATA_MODE: 'demo', NODE_ENV: 'development' }
const query = { from: '2026-10-01', to: '2026-10-21', year: 2026 }

describe('isolated mock FOP dataset', () => {
  it('keeps paid logistics selections complete and every dispatched carrier represented by a channel', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const orders = await provider.listOrders(identity, await provider.resolvePermissions(identity))
    for (const order of orders.filter(row => row.paymentStatus === 'paid' || row.fulfillmentProgress.shopifySync === 'synced')) {
      if (order.fulfillmentProgress.shopifySync === 'synced') {
        expect(order.dispatchDocuments?.length).toBeGreaterThan(0)
        expect(order.dispatchDocuments?.every(d => d.status === 'approved')).toBe(true)
        expect(order.shopifySyncedAt).toBeTruthy()
      } else expect(order.shopifySyncedAt).toBeNull()
      order.dispatchDocuments?.forEach((doc, i) => {
        if (doc.status === 'approved') {
          expect(order.logisticsInfo?.[i]?.channelName).toBeTruthy()
          expect(order.logisticsInfo?.[i]?.shopifyTracking?.number).toBeTruthy()
        }
      })
      expect(order.carrier).toBeTruthy()
      expect(order.logisticsChannels?.length).toBeGreaterThan(0)
      for (const group of order.logisticsInfo ?? []) expect(order.logisticsChannels?.some(channel => channel.name?.startsWith(group.carrierName!))).toBe(true)
    }
  })
  it('keeps demo customer payment time equal to the document receipt date, including missing dates', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const orders = await provider.listOrders(identity, await provider.resolvePermissions(identity))
    expect(orders.length).toBeGreaterThan(0)
    expect(orders.every(order => order.consumerPaidAt === order.paidAt)).toBe(true)
  })
  it('provides stable stock payment examples and retains unpaid stock only without a payment range', async () => {
    jest.setSystemTime(new Date('2026-10-31T08:00:00Z'))
    const provider = new DemoFopDataProvider(organizations, env)
    const service = new FopDataService(users, provider)
    for (const lifecycle of ['unpaid', 'pending_procurement', 'received'] as const) {
      const result = await service.getStockOrders('alice', { lifecycle, ...(lifecycle === 'unpaid' ? {} : { timeRange: '1w' as const }), page: 1, pageSize: 100 })
      expect(new Set(result.items.map(row=>row.owner.id))).toEqual(new Set(['employee-1','employee-2']))
      expect(result.items.every(row=>!!row.createdAt && Date.parse(row.createdAt) <= Date.now())).toBe(true)
      if (lifecycle === 'unpaid') {
        expect(result.items.every(row => row.paidAt === null)).toBe(true)
        expect((await service.getStockOrders('alice', { lifecycle, timeRange: '1w', page: 1, pageSize: 100 })).total).toBe(0)
      } else expect(result.items.every(row => !!row.paidAt && Date.parse(row.paidAt) >= Date.now() - 7 * 86400000 && Date.parse(row.paidAt) <= Date.now())).toBe(true)
    }
    const first = await service.getStockOrders('alice', { timeRange:'1w', page:1, pageSize:100 })
    jest.setSystemTime(new Date('2026-11-01T08:00:00Z'))
    const second = await service.getStockOrders('alice', { timeRange:'1w', page:1, pageSize:100 })
    expect(second.items.filter(row=>row.id.includes(':lifecycle:')).map(row=>[row.id,row.createdAt])).toEqual(first.items.filter(row=>row.id.includes(':lifecycle:')).map(row=>[row.id,row.createdAt]))
  })
  it('provides recent completed outbound examples for every salesperson even after the monthly history ends', async () => {
    jest.setSystemTime(new Date('2026-10-30T12:00:00Z'))
    const service = new FopDataService(users, new DemoFopDataProvider(organizations, env))
    const query = { queue: 'shipping' as const, completed: true, page: 1, pageSize: 100 }
    const result = await service.getOrders('alice', query)
    expect(new Set(result.items.map(row => row.owner?.id))).toEqual(new Set(workspace.employees.map(employee => employee.id)))
  })
  it.each(['review', 'dispatch', 'procurement', 'allocation_review', 'shipping'] as const)('returns a default week of completed %s records independently of pending queues', async queue => {
    const service = new FopDataService(users, new DemoFopDataProvider(organizations, env))
    const query = { queue, completed: true, page: 1, pageSize: 100 }
    const result = await service.getOrders('alice', query)
    expect(result.total).toBeGreaterThan(0)
    expect(result.items.every(order => order.reviewStatus === 'approved')).toBe(true)
    if (queue === 'dispatch') expect(result.items.every(order => order.fulfillmentProgress.shopifySync === 'synced')).toBe(true)
    if (queue === 'procurement') expect(result.items.every(order => order.procurementProgress?.purchaseOrder === 'ordered' && order.procurementProgress?.supplierPayment === 'paid')).toBe(true)
    if (queue === 'allocation_review') expect(result.items.every(order => order.fulfillmentProgress.allocationReview === 'approved')).toBe(true)
    if (queue === 'shipping') expect(result.items.every(order => order.fulfillmentProgress.outbound === 'completed')).toBe(true)
  })
  it.each(['review', 'dispatch', 'procurement', 'allocation_review', 'shipping'] as const)('filters completed %s by customer payment before paging and Excel, preserving independent phase dates', async queue => {
    // JSZip yields via setImmediate while building the real Excel workbook.
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] }).setSystemTime(new Date('2026-10-21T12:00:00Z'))
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const grant = await provider.resolvePermissions(identity)
    const seeds = await provider.listOrders(identity, grant)
    provider.resolvePermissions = async () => grant
    const examples = [
      { orderNumber: 'RECENT-PHASE-OLD-PAYMENT', phaseAt: '2026-10-20T12:00:00Z', consumerPaidAt: '2026-08-01T12:00:00Z' },
      { orderNumber: 'OLD-PHASE-RECENT-PAYMENT', phaseAt: '2026-08-01T12:00:00Z', consumerPaidAt: '2026-10-20T12:00:00Z' },
      { orderNumber: 'MISSING-PAYMENT', phaseAt: '2026-10-20T12:00:00Z', consumerPaidAt: null },
      { orderNumber: 'MISSING-PHASE-TIME', phaseAt: null, consumerPaidAt: '2026-10-19T12:00:00Z' },
      { orderNumber: 'INVALID-PAYMENT', phaseAt: '2026-10-20T12:00:00Z', consumerPaidAt: '2026-02-30T12:00:00Z' },
      { orderNumber: 'FUTURE-PAYMENT', phaseAt: '2026-10-20T12:00:00Z', consumerPaidAt: '2026-10-22T12:00:00Z' },
      { orderNumber: 'RECENT-PHASE-OLDER-PAYMENT', phaseAt: '2026-10-21T12:00:00Z', consumerPaidAt: '2026-10-18T12:00:00Z' },
    ]
    provider.listOrders = async () => examples.map<FopOrderCandidate>(({ phaseAt, ...example }, index) => ({
      ...seeds[index], ...example, amount: 100, currency: 'USD', items: [{ sku: 'A', name: 'Item', imageUrl: null, variant: '', quantity: 2 }],
      cancelled: false, paymentStatus: 'paid', reviewStatus: 'approved', createdAt: '2026-10-20T12:00:00Z', paidAt: '2026-10-20T12:00:00Z',
      reviewedAt: phaseAt, dispatchApprovedAt: phaseAt, procurementCompletedAt: phaseAt, allocationApprovedAt: phaseAt, outboundCompletedAt: phaseAt,
      procurementProgress: { purchaseOrder: 'ordered', supplierPayment: 'paid', alibabaOrder: 'pushed' },
      fulfillmentProgress: { allocationCreated: true, shopifySync: 'synced', supplierShipment: 'shipped', stockReadiness: 'ready', allocationReview: 'approved', outbound: 'completed' },
    }))
    const service = new FopDataService(users, provider)
    const filters = { queue, completed: true }
    const first = await service.getOrders('alice', { ...filters, page: 1, pageSize: 1 })
    expect(first.total).toBe(3)
    expect(first.items.map(row => row.orderNumber)).toEqual(['OLD-PHASE-RECENT-PAYMENT'])
    expect(first.totals).toMatchObject({ orderCount: 3, itemQuantity: 6, amountsByCurrency: [{ currency: 'USD', amount: 300 }] })
    const second = await service.getOrders('alice', { ...filters, page: 2, pageSize: 1 })
    expect(second.items.map(row => row.orderNumber)).toEqual(['MISSING-PHASE-TIME'])
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await service.exportOrders('alice', { ...filters, mode: 'filtered' }) as never)
    expect(workbook.getWorksheet('订单清单')!.getColumn(1).values.slice(2, 5)).toEqual(['OLD-PHASE-RECENT-PAYMENT', 'MISSING-PHASE-TIME', 'RECENT-PHASE-OLDER-PAYMENT'])
    await expect(service.exportOrders('alice', { ...filters, mode: 'selected', orderIds: [seeds[0].id] })).rejects.toMatchObject({ status: 409 })
  })
  it.each([
    [{ productAmount: 100, shippingFee: 12, taxAmount: 2.5, discountAmount: 5, internalNote: 'private' }, { productAmount: 100, shippingFee: 12, taxAmount: 2.5, discountAmount: 5 }],
    [{ productAmount: 0, shippingFee: 0, taxAmount: 0, discountAmount: 0 }, { productAmount: 0, shippingFee: 0, taxAmount: 0, discountAmount: 0 }],
    [{ productAmount: '', shippingFee: Infinity, discountAmount: '5' }, { productAmount: null, shippingFee: null, taxAmount: null, discountAmount: null }],
    [undefined, null],
  ])('normalizes amount details without changing the stored order total (%j)', async (input, expected) => {
    const provider = new DemoFopDataProvider(organizations, env)
    const original = provider.listOrders.bind(provider)
    jest.spyOn(provider, 'listOrders').mockImplementation(async (...args) => (await original(...args)).map(order => ({ ...order, amount: 109.5, amountBreakdown: input } as unknown as FopOrderCandidate)))
    const result = await new FopDataService(users, provider).getOrders('alice', { queue: 'review', page: 1, pageSize: 50 })
    expect(result.items.length).toBeGreaterThan(0)
    expect(result.items[0]).toMatchObject({ amount: 109.5, amountBreakdown: expected })
    expect((result.items[0] as unknown as { amountBreakdown: unknown }).amountBreakdown).toEqual(expected)
  })
  it('does not assign customer orders to directory staff who only have operational sales-workbench access', async () => {
    const provider = new DemoFopDataProvider({ getWorkspace: async () => ({ ...workspace, employees: [...workspace.employees, { ...workspace.employees[0], id: 'coordinator', code: 'staff', salesOwner: false }] }) }, env)
    const identity = provider.demoIdentity('alice')!
    const orders = await provider.listOrders(identity, await provider.resolvePermissions(identity))
    expect(orders.length).toBeGreaterThan(0)
    expect(orders.some(order => order.owner?.id === 'coordinator')).toBe(false)
  })
  beforeEach(() => { jest.useFakeTimers().setSystemTime(new Date('2026-10-21T12:00:00Z')) })
  afterEach(() => jest.useRealTimers())
  it('excludes same-named descendants rather than assigning them to a direct marketing department', async () => {
    const nested = { ...workspace, nodes: [{ id: 'nested', name: '业务一部', kind: 'department' as const, parentId: 'sales-1', sortOrder: 0 }, ...workspace.nodes], employees: [{ ...workspace.employees[0], departmentId: 'nested' }, workspace.employees[1]] }
    const provider = new DemoFopDataProvider({ getWorkspace: async () => nested }, env)
    const identity = provider.demoIdentity('alice')!
    const grant = await provider.resolvePermissions(identity)
    expect(grant.organizationSummaries?.[0].departments.map(d => d.departmentId)).toEqual(['sales-1', 'sales-2'])
    const orders = await provider.listOrders(identity, grant)
    const mine = orders.filter(row => row.owner?.id === 'employee-1')
    expect(mine.length).toBe(0)
    const result = await new FopDataService(users, provider).getOrders('alice', { queue: 'review', page: 1, pageSize: 50 })
    expect(result.departments.map(d => d.id)).toEqual(['sales-2'])
    expect((await new FopDataService(users, provider).getOrders('alice', { queue: 'review', departmentId: 'sales-1', page: 1, pageSize: 50 })).total).toBe(0)
  })
  it('excludes same-named departments outside Marketing Center from administrator orders', async () => {
    const outside = { ...workspace, nodes: [{ id: 'outside-sales', name: '业务一部', kind: 'department' as const, parentId: 'org-1', sortOrder: 5 }, ...workspace.nodes], employees: [...workspace.employees, { ...workspace.employees[0], id: 'outside', departmentId: 'outside-sales' }] }
    const provider = new DemoFopDataProvider({ getWorkspace: async () => outside }, env)
    const identity = provider.demoIdentity('alice')!
    const grant = await provider.resolvePermissions(identity)
    expect(grant.organizationSummaries?.[0].departments.map(d => d.departmentId)).toEqual(['sales-1', 'sales-2'])
    const orders = await provider.listOrders(identity, grant)
    expect(orders.some(row => row.owner?.id === 'outside')).toBe(false)
    expect(orders.some(row => row.salesDepartmentCode === 'sales1')).toBe(true)
  })
  it.each(['missing', 'duplicate', 'detached'] as const)('returns no demo business facts for a %s Marketing Center hierarchy', async state => {
    const nodes = state === 'missing' ? workspace.nodes.filter(node => node.id !== 'marketing')
      : state === 'detached' ? workspace.nodes.map(node => node.id === 'marketing' ? { ...node, parentId: 'missing-company' } : node)
      : [...workspace.nodes, { id: 'duplicate-marketing', name: '营销中心', kind: 'department' as const, parentId: 'org-1', sortOrder: 0 }]
    const provider = new DemoFopDataProvider({ getWorkspace: async () => ({ ...workspace, nodes }) }, env)
    const identity = provider.demoIdentity('alice')!, permission = await provider.resolvePermissions(identity)
    expect((await provider.listOrders(identity, permission)).length).toBe(0)
    expect(permission.organizationSummaries!.every(summary => !summary.departments.length)).toBe(true)
    const analytics = await provider.getAnalytics(identity, permission, query)
    expect(analytics.registrationEntries).toEqual([])
    expect(analytics.registrations.every(row => row.count === 0)).toBe(true)
  })
  it('keeps demo customer display names free of salesperson suffixes', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = provider.demoIdentity('alice')!
    const rows = await provider.listOrders(identity, await provider.resolvePermissions(identity))
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every(row => !row.customerName.includes(row.owner!.name))).toBe(true)
  })
  it('audits a submitted fulfillment order, exits the review queue and is idempotent', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const data = new FopDataService(users, provider), approval = new FopApprovalService(data, provider)
    const queue = 'review' as const
    const before = await data.getOrders('alice', { queue, page: 1, pageSize: 100 })
    const preview = await approval.preview('alice', { queue, orderIds: before.items.map(o => o.id).slice(0, 50) })
    const item = preview.items.find(i => i.eligible)!
    expect(item).toBeDefined()
    expect(preview.items.every(row => row.documents.length === 1)).toBe(true)
    const query = { queue, requestId: '12345678-1234-4234-8234-123456789abc', items: [{ orderId: item.orderId, version: item.version }] }
    expect((await approval.submit('alice', query)).items[0].status).toBe('approved')
    expect((await data.getOrders('alice', { queue, page: 1, pageSize: 100 })).total).toBe(before.total - 1)
    expect((await approval.submit('alice', query)).items[0].status).toBe('already_approved')
  })
  it('rejects retired allocation preview and submission without changing demo facts or invoking approval', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const data = new FopDataService(users, provider), approval = new FopApprovalService(data, provider)
    const queue = 'allocation_review' as const
    const before = await data.getOrders('alice', { queue, page: 1, pageSize: 100 })
    const item = before.items.find(row => row.items.length > 1)!
    expect(item).toBeDefined()
    const identity = provider.demoIdentity('alice')!, grant = await provider.resolvePermissions(identity)
    const sourceBefore = structuredClone(await provider.listOrders(identity, grant))
    const context = jest.spyOn(data, 'approvalContext')
    const targets = jest.spyOn(provider, 'approvalTargets')
    const execute = jest.spyOn(provider, 'approveDocument')
    const rejected = { status: 400, message: '配货单审核已移除，请在 FOP 操作' }
    await expect(approval.preview('alice', { queue, orderIds: [item.id] } as any)).rejects.toMatchObject(rejected)
    await expect(approval.submit('alice', { queue, requestId: '12345678-1234-4234-8234-123456789abc', items: [{ orderId: item.id, version: 'f'.repeat(64) }] } as any)).rejects.toMatchObject(rejected)
    expect(context).not.toHaveBeenCalled()
    expect(targets).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
    expect(await provider.listOrders(identity, grant)).toEqual(sourceBefore)
    expect(await data.getOrders('alice', { queue, page: 1, pageSize: 100 })).toEqual(before)
  })
  it('provides order-specific single and multiple supplier examples without launching real demo accounts', async () => {
    const data = new FopDataService(users, new DemoFopDataProvider(organizations, env))
    const orders = await data.getOrders('alice', { queue: 'procurement_shipping', page: 1, pageSize: 100 })
    const pages = await Promise.all(orders.items.map(row => data.getSupplierFollowUps('alice', row.id)))
    expect(pages.some(page => page.items.length > 1)).toBe(true)
    expect(pages.some(page => page.items.some(item => item.availability === 'missing_account'))).toBe(true)
    const page = pages.find(page => page.items.some(item => item.availability === 'ready'))!
    const item = page.items.find(item => item.availability === 'ready')!
    expect(await data.getSupplierChat('alice', page.orderId, item.purchaseOrderId, item.contactVersion)).toMatchObject({ mode: 'demo', source: 'mock', url: null })
    const other = pages.find(other => other.orderId !== page.orderId)!
    await expect(data.getSupplierChat('alice', other.orderId, item.purchaseOrderId, item.contactVersion)).rejects.toMatchObject({ status: 404 })
  })
  it('requires explicit nonproduction opt-in', () => {
    expect(new DemoFopDataProvider(organizations, {}).isConfigured()).toBe(false)
    expect(new DemoFopDataProvider(organizations, { ...env, NODE_ENV: 'production' }).isConfigured()).toBe(false)
    expect(new DemoFopDataProvider(organizations, env).isConfigured()).toBe(true)
  })
  it('populates all authorized queues with attributed items and consistent dashboard counts', async () => {
    const data = new FopDataService(users, new DemoFopDataProvider(organizations, env))
    const dashboard = await data.getDashboard('alice', query)
    let count = 0
    for (const queue of Object.keys(FULFILLMENT_QUEUE_ROLES) as (keyof typeof FULFILLMENT_QUEUE_ROLES)[]) {
      const orders = await data.getOrders('alice', { queue, page: 1, pageSize: 100 })
      expect(orders.source).toBe('mock')
      expect(orders.total).toBeGreaterThan(10)
      count += orders.total
      expect(orders.items[0]).toMatchObject({ organization: { id: 'org-1', name: 'HyperZone' }, department: { id: expect.any(String), name: expect.any(String) }, owner: { id: expect.any(String), name: expect.any(String) } })
      expect(orders.items[0].items[0]).toMatchObject({ sku: expect.any(String), productId: expect.any(String), imageUrl: expect.stringContaining('data:image/svg+xml'), quantity: expect.any(Number) })
      expect(orders.items[0]).not.toHaveProperty('tenantId')
      if (queue in dashboard.queues) {
        const companion = queue === 'procurement' ? 'procurement_shipping' : queue === 'allocation' ? 'allocation_review' : undefined
        const extra = companion ? (await data.getOrders('alice', { queue: companion, page: 1, pageSize: 100 })).total : 0
        expect(dashboard.queues[queue as keyof typeof dashboard.queues]).toBe(orders.total + extra)
      }
    }
    expect(count).toBeGreaterThan(100)
    expect(dashboard.source).toBe('mock')
    expect(dashboard.registrations).toHaveLength(21)
    expect(dashboard.rates.length).toBeGreaterThan(2)
    expect(dashboard.tasks.every(task => /^\d{2}:\d{2}$/.test(task.time))).toBe(true)
    expect(dashboard.receipts.months).toHaveLength(10)
    expect(dashboard.receipts.departments.map(dept => dept.name)).toEqual(['业务一部', '业务二部', '业务三部', '业务四部'])
    expect((dashboard.receipts.departments as {amounts:number[]}[])[0].amounts.some((amount: number) => amount > 0)).toBe(true)
  })
  it('provides two and three product orders in every pending queue without duplicating orders', async () => {
    const data = new FopDataService(users, new DemoFopDataProvider(organizations, env))
    for (const queue of Object.keys(FULFILLMENT_QUEUE_ROLES) as (keyof typeof FULFILLMENT_QUEUE_ROLES)[]) {
      const result = await data.getOrders('alice', { queue, page: 1, pageSize: 100 })
      expect(result.items.some(row => row.items.length === 2)).toBe(true)
      expect(result.items.some(row => row.items.length === 3)).toBe(true)
      expect(new Set(result.items.map(row => row.id)).size).toBe(result.items.length)
      expect(result.totals.orderCount).toBe(result.total)
      expect(result.items.every(row => new Set(row.items.map(item => item.sku)).size === row.items.length)).toBe(true)
    }
  })
  it('provides independent purchase placement and supplier payment stages for paid fulfillment orders', async () => {
    const data = new FopDataService(users, new DemoFopDataProvider(organizations, env))
    const result = await data.getOrders('alice', { queue: 'procurement', page: 1, pageSize: 100 })
    expect(result.items.every(row => row.paymentStatus === 'paid' && row.reviewStatus === 'approved')).toBe(true)
    expect(new Set(result.items.map(row => row.procurementProgress?.purchaseOrder))).toEqual(new Set(['not_ordered', 'ordered']))
    expect(new Set(result.items.map(row => row.procurementProgress?.supplierPayment))).toEqual(new Set(['not_required', 'unpaid', 'refunded']))
    expect(result.items.every(row => row.procurementProgress?.purchaseOrder !== 'ordered' || row.procurementProgress?.supplierPayment !== 'paid')).toBe(true)
    const purchased = await data.getOrders('alice', { queue: 'procurement_shipping', page: 1, pageSize: 100 })
    expect(purchased.items.every(row => row.procurementProgress?.purchaseOrder === 'ordered' && row.procurementProgress?.supplierPayment === 'paid')).toBe(true)
    expect(purchased.items.some(row => row.fulfillmentProgress.supplierShipment === 'partial')).toBe(true)
  })
  it('keeps demo procurement payment instants stable across refresh with normal, orange and red examples', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-10-28T10:00:00Z'))
    try {
      const data = new FopDataService(users, new DemoFopDataProvider(organizations, env))
      const first = await data.getOrders('alice', { queue: 'procurement_shipping', page: 1, pageSize: 100 })
      const ages = first.items.map(row => Date.now() - Date.parse(row.procurementPaidAt!))
      expect(ages.some(age => age >= 0 && age <= 24 * 3600000)).toBe(true)
      expect(ages.some(age => age > 24 * 3600000 && age <= 48 * 3600000)).toBe(true)
      expect(ages.some(age => age > 48 * 3600000)).toBe(true)
      jest.setSystemTime(new Date('2026-10-28T10:01:00Z'))
      const second = await data.getOrders('alice', { queue: 'procurement_shipping', page: 1, pageSize: 100 })
      expect(second.items.map(o => o.procurementPaidAt)).toEqual(first.items.map(o => o.procurementPaidAt))
    } finally { jest.useRealTimers() }
  })
  it('shows six independently grouped supplier shipment aging examples with stable payment times', async () => {
    const data = new FopDataService(users, new DemoFopDataProvider(organizations, env))
    const query = { queue: 'procurement_shipping' as const, search: '发货演示', page: 1, pageSize: 20 }
    const result = await data.getPurchaseGroups('alice', query)
    expect(result.total).toBe(6)
    expect(new Set(result.items.map(g => g.purchase!.supplier.id)).size).toBe(6)
    expect(result.items.map(g => [Math.round((Date.now() - Date.parse(g.purchase!.paidAt!)) / 3600000), g.shipment]).sort())
      .toEqual([[12, 'pending'], [30, 'pending'], [60, 'pending'], [12, 'partial'], [30, 'partial'], [60, 'partial']].sort())
    expect(result.items.every(g => g.orderCount === 1 && g.quantity === 4)).toBe(true)
    const details = await data.getPurchaseGroupDetails('alice', result.items[0].id, query)
    expect(details.items).toHaveLength(1)
    expect(details.items[0].lines[0].shippedQuantity).toBe(result.items[0].shipment === 'partial' ? 2 : 0)
    const next = await data.getPurchaseGroups('alice', query)
    expect(next.items.map(g => [g.id, g.purchase!.paidAt])).toEqual(result.items.map(g => [g.id, g.purchase!.paidAt]))
    expect((await data.getPurchaseGroups('alice', { ...query, queue: 'procurement' })).total).toBe(0)
  })
  it('preserves outstanding purchase payment instants across UTC+8 midnight', async () => {
    jest.setSystemTime(new Date('2026-10-28T15:59:59Z'))
    const data = new FopDataService(users, new DemoFopDataProvider(organizations, env))
    const query = { queue: 'procurement_shipping' as const, page: 1, pageSize: 100 }
    const first = await data.getOrders('alice', query)
    expect(first.items.length).toBeGreaterThan(0)
    jest.setSystemTime(new Date('2026-10-28T16:00:01Z'))
    const second = await data.getOrders('alice', query)
    expect(second.items.map(({ id, procurementPaidAt, createdAt, paidAt }) => ({ id, procurementPaidAt, createdAt, paidAt })))
      .toEqual(first.items.map(({ id, procurementPaidAt, createdAt, paidAt }) => ({ id, procurementPaidAt, createdAt, paidAt })))
  })
  it('normalizes absent procurement facts to unknown and strips arbitrary procurement metadata', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const original = provider.listOrders.bind(provider)
    provider.listOrders = async (identity, grant) => (await original(identity, grant)).map(row => {
      Reflect.deleteProperty(row, 'procurementProgress')
      return row
    })
    const data = new FopDataService(users, provider)
    const missing = await data.getOrders('alice', { queue: 'procurement', page: 1, pageSize: 100 })
    expect(missing.total).toBe(0)
    const review = await data.getOrders('alice', { queue: 'review', page: 1, pageSize: 100 })
    expect(review.items.length).toBeGreaterThan(0)
    expect(review.items[0].procurementProgress).toEqual({ purchaseOrder: 'unknown', supplierPayment: 'unknown', purchaseApplication: 'unknown', alibabaOrder: 'unknown', logisticsGate: 'unknown' })
    provider.listOrders = async (identity, grant) => (await original(identity, grant)).map(row => ({ ...row, procurementProgress: { purchaseOrder: 'ordered', supplierPayment: 'unpaid', secret: 'private metadata' } }))
    const result = await data.getOrders('alice', { queue: 'procurement', page: 1, pageSize: 100 })
    expect(result.items[0].procurementProgress).toEqual({ purchaseOrder: 'ordered', supplierPayment: 'unpaid', purchaseApplication: 'unknown', alibabaOrder: 'unknown', logisticsGate: 'unknown' })
    provider.listOrders = async (identity, grant) => (await original(identity, grant)).map(row => {
      Reflect.set(row, 'procurementProgress', { purchaseOrder: 'invalid', supplierPayment: 'paid' })
      return row
    })
    await expect(data.getOrders('alice', { queue: 'procurement', page: 1, pageSize: 100 })).rejects.toMatchObject({ response: { code: 'fop_unavailable' } })
  })
  it('provides draft, submitted and approved dispatch documents without changing the pending Shopify queue', async () => {
    const data = new FopDataService(users, new DemoFopDataProvider(organizations, env))
    const result = await data.getOrders('alice', { queue: 'dispatch', page: 1, pageSize: 100 })
    expect(new Set(result.items.flatMap(row => row.dispatchDocuments?.map(doc => doc.status) ?? []))).toEqual(new Set(['draft', 'submitted', 'approved']))
    expect(result.items.some(row => (row.dispatchDocuments?.length ?? 0) > 1)).toBe(true)
    expect(result.items.every(row => row.paymentStatus === 'paid' && row.fulfillmentProgress.shopifySync === 'pending')).toBe(true)
    expect(result.items.every(row => row.reviewStatus === 'approved')).toBe(true)
  })
  it('rejects an unsupported partial Shopify status instead of counting it as a pending task', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const original = provider.listOrders.bind(provider)
    provider.listOrders = async (identity, grant) => (await original(identity, grant)).map(row => {
      Reflect.set(row.fulfillmentProgress, 'shopifySync', 'partial')
      return row
    })
    const data = new FopDataService(users, provider)
    await expect(data.getOrders('alice', { queue: 'dispatch', page: 1, pageSize: 100 })).rejects.toMatchObject({ response: { code: 'fop_unavailable' } })
    await expect(data.getDashboard('alice', query)).rejects.toMatchObject({ response: { code: 'fop_unavailable' } })
  })
  it('keeps missing dispatch facts unknown, distinguishes confirmed empty documents and whitelists document fields', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const original = provider.listOrders.bind(provider)
    provider.listOrders = async (identity, grant) => (await original(identity, grant)).map(row => {
      Reflect.deleteProperty(row, 'dispatchDocuments')
      return row
    })
    const data = new FopDataService(users, provider)
    const missing = await data.getOrders('alice', { queue: 'dispatch', page: 1, pageSize: 100 })
    expect(missing.items.every(row => row.dispatchDocuments === null)).toBe(true)
    provider.listOrders = async (identity, grant) => (await original(identity, grant)).map(row => ({ ...row, dispatchDocuments: [] }))
    expect((await data.getOrders('alice', { queue: 'dispatch', page: 1, pageSize: 100 })).items.every(row => row.dispatchDocuments?.length === 0)).toBe(true)
    provider.listOrders = async (identity, grant) => (await original(identity, grant)).map(row => ({ ...row, dispatchDocuments: [{ id: row.id + ':dispatch', number: 'FY-001', status: 'submitted' as const, secret: 'private' }] }))
    expect((await data.getOrders('alice', { queue: 'dispatch', page: 1, pageSize: 100 })).items[0].dispatchDocuments).toEqual([{ id: missing.items[0].id + ':dispatch', number: 'FY-001', status: 'submitted' }])
  })
  it.each([
    {}, [null], [{ id: 'd1', number: 'FY-001', status: 'paid' }],
    [{ id: '', number: 'FY-001', status: 'approved' }],
    [{ id: 'd1', number: 'FY-001', status: 'approved' }, { id: 'd1', number: 'FY-002', status: 'draft' }],
  ].map(invalid => [invalid]))('rejects malformed dispatch documents: %j', async invalid => {
    const provider = new DemoFopDataProvider(organizations, env)
    const original = provider.listOrders.bind(provider)
    provider.listOrders = async (identity, grant) => (await original(identity, grant)).map(row => {
      Reflect.set(row, 'dispatchDocuments', invalid)
      return row
    })
    await expect(new FopDataService(users, provider).getOrders('alice', { queue: 'dispatch', page: 1, pageSize: 100 })).rejects.toMatchObject({ response: { code: 'fop_unavailable' } })
  })
  it('uses independent fulfillment facts, excludes unpaid orders, and counts overlapping queues once per order', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const grant = await provider.resolvePermissions(identity)
    const seeds = await provider.listOrders(identity, grant)
    const progress = { allocationCreated: true, shopifySync: 'synced', supplierShipment: 'shipped', stockReadiness: 'ready', allocationReview: 'approved', outbound: 'completed' } as const
    const examples = [
      { orderNumber: 'PAID-REVIEW', reviewStatus: 'pending' as const, fulfillmentProgress: { ...progress, shopifySync: 'pending' as const } },
      { orderNumber: 'UNPAID-REVIEW', reviewStatus: 'pending' as const, paymentStatus: 'unpaid' as const },
      { orderNumber: 'OVERLAP', fulfillmentProgress: { ...progress, shopifySync: 'pending' as const, supplierShipment: 'pending' as const, stockReadiness: 'incomplete' as const, allocationReview: 'pending' as const, outbound: 'pending' as const } },
      { orderNumber: 'READY-REVIEW', fulfillmentProgress: { ...progress, allocationReview: 'pending' as const, outbound: 'pending' as const } },
      { orderNumber: 'READY-OUTBOUND', fulfillmentProgress: { ...progress, outbound: 'pending' as const } },
      { orderNumber: 'PARTIAL', fulfillmentProgress: { ...progress, shopifySync: 'pending' as const, supplierShipment: 'partial' as const, stockReadiness: 'incomplete' as const, allocationReview: 'pending' as const, outbound: 'pending' as const } },
      { orderNumber: 'PARTIAL-OUTBOUND', fulfillmentProgress: { ...progress, outbound: 'partial' as const } },
      { orderNumber: 'CANCELLED', cancelled: true, fulfillmentProgress: { ...progress, shopifySync: 'pending' as const } },
      { orderNumber: 'REFUNDED', paymentStatus: 'refunded' as const, fulfillmentProgress: { ...progress, outbound: 'pending' as const } },
      { orderNumber: 'UNKNOWN', fulfillmentProgress: { allocationCreated: true, shopifySync: 'unknown', supplierShipment: 'unknown', stockReadiness: 'unknown', allocationReview: 'unknown', outbound: 'unknown' } as const },
      { orderNumber: 'COMPLETE' },
    ]
    provider.listOrders = async () => {
      const rows = examples.map<FopOrderCandidate>((row, index) => ({ ...seeds[index], reviewStatus: 'approved', paymentStatus: 'paid', cancelled: false, exception: null,
        // Deliberately conflicting legacy fields must not drive the new queues.
        procurementStatus: 'purchased', allocationStatus: 'allocated', dispatchStatus: 'dispatched', shippingStatus: 'shipped',
        procurementProgress: { purchaseOrder: 'ordered', supplierPayment: ['OVERLAP', 'PARTIAL'].includes(row.orderNumber) ? 'unpaid' : 'paid' },
        fulfillmentProgress: progress, ...row,
      }))
      return [...rows, rows[2]]
    }
    const data = new FopDataService(users, provider)
    const expected = { review: ['PAID-REVIEW'], dispatch: ['OVERLAP', 'PARTIAL'], procurement: ['OVERLAP', 'PARTIAL'], allocation: ['OVERLAP', 'PARTIAL'], allocation_review: ['READY-REVIEW'], shipping: ['READY-OUTBOUND', 'PARTIAL-OUTBOUND'] }
    for (const queue of Object.keys(expected) as (keyof typeof expected)[]) {
      const result = await data.getOrders('alice', { queue, page: 1, pageSize: 100 })
      expect(result.items.map(row => row.orderNumber).sort()).toEqual(expected[queue].sort())
      expect(result.totals.orderCount).toBe(expected[queue].length)
    }
    const dashboard = await data.getDashboard('alice', query)
    expect(dashboard.queues).toEqual({ review: 1, dispatch: 2, procurement: 2, allocation: 3, shipping: 2 })
    expect(dashboard.tasks.map(task => task.kind)).toEqual(['review', 'dispatch', 'procurement', 'allocation', 'shipping'])
  })
  it('fails closed for missing or invalid progress instead of inventing pending counts', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const original = provider.listOrders.bind(provider)
    provider.listOrders = async (identity, grant) => (await original(identity, grant)).map(row => {
      Reflect.deleteProperty(row, 'fulfillmentProgress')
      return row
    })
    const data = new FopDataService(users, provider)
    await expect(data.getDashboard('alice', query)).rejects.toMatchObject({ response: { code: 'fop_unavailable' } })
    await expect(data.getOrders('alice', { queue: 'allocation', page: 1, pageSize: 20 })).rejects.toMatchObject({ response: { code: 'fop_unavailable' } })
  })
  it('displays the oldest task payment time in UTC+8 across timestamp offsets', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const listOrders = provider.listOrders.bind(provider)
    provider.listOrders = async (identity, grant) => (await listOrders(identity, grant)).map((row, index) => ({
      ...row, paidAt: index === 0 ? '2026-10-01T23:30:00-04:00' : '2026-10-02T02:00:00Z',
    }))
    const dashboard = await new FopDataService(users, provider).getDashboard('alice', query)
    expect(dashboard.tasks.find(task => task.kind === 'review')?.time).toBe('10:00')
  })
  it('assigns demo customer orders to sales employees rather than operational collaborators', async () => {
    const current = structuredClone(workspace)
    current.nodes.push({ id: 'purchasing', name: '采购管理', kind: 'department', parentId: 'org-1', sortOrder: 9 })
    current.employees.push({ id: 'buyer', name: 'Buyer', code: 'EMP003', email: 'buyer@example.test', departmentId: 'purchasing', workbenchRoles: ['procurement'] })
    const provider = new DemoFopDataProvider({ getWorkspace: async () => current }, env)
    const identity = provider.demoIdentity('alice')!
    const rows = await provider.listOrders(identity, await provider.resolvePermissions(identity))
    expect(new Set(rows.map(r => r.owner?.id))).toEqual(new Set(['employee-1', 'employee-2']))
  })
  it('isolates tenants and rejects forged identity or another tenant grant', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const a = { tenantId: 'demo:alice', userId: 'alice' }, b = { tenantId: 'demo:bob', userId: 'bob' }
    const grantA = await provider.resolvePermissions(a), grantB = await provider.resolvePermissions(b)
    expect(grantA.allowedOrderIds.some(id => grantB.allowedOrderIds.includes(id))).toBe(false)
    await expect(provider.listOrders(b, grantA)).rejects.toThrow()
    await expect(provider.listReceipts(b, grantA)).rejects.toThrow()
    await expect(provider.resolvePermissions({ tenantId: 'demo:alice', userId: 'bob' })).rejects.toThrow()
    const rows = await provider.listOrders(a, { subject: a, allowedOrderIds: [grantA.allowedOrderIds[0]] })
    expect(rows).toHaveLength(1)
    expect(rows[0].tenantId).toBe('demo:alice')
    const receipts = await provider.listReceipts(a, { ...grantA, allowedOrderIds: [], allowedReceiptIds: [grantA.allowedReceiptIds![0]] })
    expect(receipts).toHaveLength(1)
    expect(receipts[0].tenantId).toBe('demo:alice')
    expect(await provider.listReceipts(a, { ...grantA, allowedReceiptIds: [] })).toEqual([])
  })
  it('provides six named demo carriers with independent warehouse and monthly distributions', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const grant = await provider.resolvePermissions(identity)
    const orders = await provider.listOrders(identity, grant)
    const labels = { YT: '云途YT', '4PX': '4PX', WB: '万邦WB', YW: '燕文YW', JS: '极速JS', OTHER: '其他' }
    expect(orders.every(order => order.carrierCode && order.carrier === labels[order.carrierCode as keyof typeof labels])).toBe(true)
    const current = orders.filter(order => order.createdAt.startsWith('2026'))
    for (const code of Object.keys(labels)) {
      const rows = current.filter(order => order.carrierCode === code)
      expect(new Set(rows.map(order => order.warehouseCode))).toEqual(new Set(['HZ', 'SZ']))
      expect(new Set(rows.map(order => order.createdAt.slice(0, 7))).size).toBeGreaterThan(1)
    }
    const yt = current.filter(order => order.carrierCode === 'YT').length
    const other = current.filter(order => order.carrierCode === 'OTHER').length
    expect(yt).toBeGreaterThan(other)
  })
  it('provides independent actual freight with six carriers, explicit FX, prior-year baseline and scoped IDs', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const grant = await provider.resolvePermissions(identity)
    expect(grant.analyticsScopes).toContain('freight')
    const rows = await provider.listFreight(identity, grant)
    expect(new Set(rows.map(r => r.carrierCode))).toEqual(new Set(['YT', '4PX', 'WB', 'YW', 'JS', 'OTHER']))
    expect(new Set(rows.map(r => r.originalCurrency)).size).toBeGreaterThan(1)
    expect(rows.some(r => r.confirmedAt?.startsWith('2021-'))).toBe(true)
    const data = new FopDataService(users, provider)
    const summary = await data.getFreight('alice', { grain: 'month', year: 2026, warehouse: 'ALL' })
    expect(summary.series.every(series => series.totals.amount > 0)).toBe(true)
    const detail = await data.getFreightDetails('alice', { grain: 'month', year: 2026, warehouse: 'ALL', workbenchRole: 'dispatch', page: 1, pageSize: 1 })
    expect(detail.totals.amount).toBe(summary.totals.amount)
    expect(detail.total).toBe(summary.billCount)
    expect(await provider.listFreight(identity, { ...grant, allowedFreightIds: [] })).toEqual([])
    await expect(provider.listFreight({ tenantId: 'demo:bob', userId: 'bob' }, grant)).rejects.toThrow()
  })
  it('reflects employee renaming and reassignment on the next refresh', async () => {
    const current = structuredClone(workspace)
    const provider = new DemoFopDataProvider({ getWorkspace: async () => current }, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const grant = await provider.resolvePermissions(identity)
    const old = (await provider.listOrders(identity, grant)).find(order => order.owner?.id === 'employee-1')!
    current.employees[0].name = 'Alice Renamed'
    current.employees[0].departmentId = 'sales-2'
    const updated = (await provider.listOrders(identity, grant)).find(order => order.id === old.id)!
    expect(updated).toMatchObject({ owner: { name: 'Alice Renamed' }, department: { id: 'sales-2', name: '业务二部' }, salesDepartmentCode: 'sales2' })
    const receipt = (await provider.listReceipts(identity, grant)).find(row => row.owner?.id === 'employee-1')!
    expect(receipt).toMatchObject({ owner: { name: 'Alice Renamed' }, department: { id: 'sales-2', name: '业务二部' }, salesDepartmentCode: 'sales2' })
  })
  it('uses range and year filters for charts while keeping queues stable and receipts scoped', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const data = new FopDataService(users, provider)
    const first = await data.getDashboard('alice', query)
    const second = await data.getDashboard('alice', { from: '2026-10-10', to: '2026-10-12', year: 2026 })
    expect(second.registrations).toHaveLength(3)
    expect(second.registrations).toEqual(first.registrations.slice(9, 12))
    expect(second.queues).toEqual(first.queues)
    expect(second.receipts.months).toHaveLength(10)
    await expect(data.getDashboard('alice', {...query,year:2025})).rejects.toThrow('Invalid dashboard date range or year')
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const receipts = await provider.listReceipts(identity, await provider.resolvePermissions(identity))
    const paid = receipts.filter(receipt => receipt.paymentStatus === 'paid' && receipt.reviewStatus === 'approved' && receipt.receiptReviewStatus === 'approved' && receipt.sourceType !== 'deposit_stock' && !receipt.cancelled && receipt.currency === 'USD' && receipt.paidAt?.startsWith('2026'))
    const expectedCents = paid.reduce((sum, receipt) => sum + Math.round(receipt.amount * 100), 0)
    expect(Math.round((first.receipts.departments as {amounts:number[]}[]).reduce((sum, dept) => sum + dept.amounts.reduce((a, b) => a + b, 0), 0) * 100)).toBe(expectedCents)
  })
  it('reconciles each department with its salespeople and excludes non-sales departments', async () => {
    const current = structuredClone(workspace)
    current.employees.push({ ...current.employees[0], id: 'employee-3', name: 'Another salesperson', code: 'EMP003' })
    current.employees.push({ ...current.employees[0], id: 'employee-4', name: 'Warehouse owner', code: 'EMP004', departmentId: 'org-1' })
    const provider = new DemoFopDataProvider({ getWorkspace: async () => current }, env)
    const dashboard = await new FopDataService(users, provider).getDashboard('alice', query)
    expect(dashboard.receipts.departments[0].salespeople.map(person => person.id)).toEqual(['employee-1', 'employee-3'])
    for (const department of dashboard.receipts.departments) {
      department.amounts.forEach((amount, month) => expect(Math.round(amount * 100)).toBe(department.salespeople.reduce((sum, person) => sum + Math.round(person.amounts[month] * 100), 0)))
    }
    expect(dashboard.receipts.departments.flatMap(dept => dept.salespeople).map(person => person.id)).not.toContain('employee-4')
  })
  it('reconciles daily registrations by department and employee within the selected range', async () => {
    const data = new FopDataService(users, new DemoFopDataProvider(organizations, env))
    const first = await data.getDashboard('alice', query)
    const narrowed = await data.getDashboard('alice', { ...query, from: '2026-10-10', to: '2026-10-12' })
    expect(first.registrationDepartments.map(dept => dept.id)).toEqual(['sales1', 'sales2'])
    for (const [day, total] of first.registrations.entries()) {
      expect(total.count).toBe(first.registrationDepartments.reduce((sum, dept) => sum + dept.counts[day], 0))
      for (const dept of first.registrationDepartments) expect(dept.counts[day]).toBe(dept.salespeople.reduce((sum, person) => sum + person.counts[day], 0))
    }
    expect(narrowed.registrationDepartments[0].counts).toEqual(first.registrationDepartments[0].counts.slice(9, 12))
    expect(first.registrationDepartments[0].salespeople[0].id).toBe('employee-1')
    expect(first.receipts.marketingCenter?.amounts.map(amount => Math.round(amount * 100))).toEqual(first.receipts.months.map((_, month) => first.receipts.departments.reduce((sum, dept) => sum + Math.round(dept.amounts[month] * 100), 0)))
  })
  it('does not expose registration dimensions or marketing totals without those analytics grants', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const grant = await provider.resolvePermissions(identity)
    jest.spyOn(provider, 'resolvePermissions').mockResolvedValue({ ...grant, analyticsScopes: ['rates'], organizationSummaries: [] })
    const dashboard = await new FopDataService(users, provider).getDashboard('alice', query)
    expect(dashboard.registrations).toEqual([])
    expect(dashboard.registrationDepartments).toEqual([])
    expect(dashboard.receipts.marketingCenter).toBeNull()
  })
  it('uses the confirmed bilingual sales roster, including partners, across registrations and receipts', async () => {
    const reference = {
      nodes: ORGANIZATION_NODE_SEEDS.map((node, sortOrder) => ({ id: node.key, name: node.name, parentId: node.parent, kind: (node.parent ? 'department' : 'organization') as 'department' | 'organization', sortOrder })),
      employees: ORGANIZATION_EMPLOYEE_SEEDS.map(employee => ({ id: employee.code, code: employee.code, name: employee.name, email: 'mock@example.test', departmentId: employee.department, workbenchRoles: employee.roles })),
    }
    // A warehouse employee in a sales department must not become a salesperson.
    reference.employees.push({ id: 'warehouse', code: 'WAREHOUSE', name: 'Non-sales staff', email: 'mock@example.test', departmentId: 'sales1', workbenchRoles: ['warehouse'] })
    const dashboard = await new FopDataService(users, new DemoFopDataProvider({ getWorkspace: async () => reference }, env)).getDashboard('alice', query)
    expect(dashboard.registrationDepartments.map(dept => dept.salespeople.length)).toEqual([4, 4, 5, 1])
    const names = dashboard.registrationDepartments.flatMap(dept => dept.salespeople.map(person => person.name))
    expect(names).not.toContain('曹可滢（Ruth）')
    expect(names).toContain('杨莹（Kiki）')
    expect(names.every(name => /（[A-Za-z]+）$/.test(name))).toBe(true)
    expect(names).not.toContain('Non-sales staff')
    expect(dashboard.receipts.departments.flatMap(dept => dept.salespeople.map(person => person.name)).sort()).toEqual([...names].sort())
    for (const leader of ['陈艳群', '崔雨婷', '刘梦', '袁倩倩', '黄音音']) expect(names.some(name => name.startsWith(leader))).toBe(false)
  })
  it('provides a separate profit contribution ledger with frozen monthly snapshots, dated adjustments and current estimated events', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const grant = await provider.resolvePermissions(identity)
    expect(grant.analyticsScopes).toContain('sales_profit')
    const profits = await provider.listProfits(identity, grant)
    expect(profits.some(row => row.status === 'settled' && row.recognitionDate === null)).toBe(true)
    expect(profits.some(row => row.status === 'settled' && row.recognitionDate !== null && row.amount < 0)).toBe(true)
    expect(profits.some(row => row.status === 'estimated' && row.freightBasis === 'estimated' && row.recognitionMonth === '2026-10')).toBe(true)
    expect(profits.some(row => Date.parse(row.knownAt) > Date.now())).toBe(true)
    expect(await provider.listProfits(identity, { ...grant, allowedProfitIds: [] })).toEqual([])
    await expect(provider.listProfits(identity, { ...grant, analyticsScopes: ['receipts'] })).rejects.toThrow()
    const data = new FopDataService(users, provider)
    const monthly = await data.getSalesPerformance('alice', { from: '2026-01-01', to: '2026-10-21', grain: 'month', ownerId: 'employee-1' })
    expect(monthly).toMatchObject({ source: 'mock', selectedOwner: { id: 'employee-1' }, canSelectOwner: true })
    expect(monthly.totals.settledGrossProfit).toBeGreaterThan(0)
    expect(monthly.totals.estimatedGrossProfit).toBeGreaterThan(0)
    const daily = await data.getSalesPerformance('alice', { from: '2026-09-01', to: '2026-09-30', grain: 'day', ownerId: 'employee-1' })
    expect(daily.totals.settledGrossProfit).toBeNull()
    expect(daily.unallocatedSettlements).toHaveLength(1)
    const details = await data.getSalesPerformanceDetails('alice', { from: '2026-01-01', to: '2026-10-21', grain: 'month', ownerId: 'employee-1', kind: 'profit', page: 1, pageSize: 1 })
    expect(details.totals).toEqual(monthly.totals)
    expect(details.profits.every(row => Date.parse(row.knownAt) <= Date.now())).toBe(true)
  })
  it('still enforces local workbench roles in demo mode', async () => {
    const restricted = { findById: async () => ({ role: UserRole.USER, businessRole: 'department_manager', businessEmployeeId: 'employee-1', workbenchRoles: ['sales'], fopTenantId: null, fopUserId: null }) } as unknown as UsersService
    const data = new FopDataService(restricted, new DemoFopDataProvider(organizations, env))
    await expect(data.getOrders('alice', { queue: 'shipping', page: 1, pageSize: 20 })).rejects.toThrow('Workbench access denied')
    const dash = await data.getDashboard('alice', query)
    expect(dash.queues.shipping).toBeNull()
    expect(dash.queueStates.shipping).toBe('forbidden')
    expect(dash.queues.review).toBeGreaterThan(0)
  })
  it('uses the same descendant-department scope for the dispatch card and its list', async () => {
    const manager = { findById: async () => ({ role: UserRole.USER, businessRole: 'department_manager', dataDisplayScope: 'department' as const, businessDepartmentId: 'marketing', workbenchRoles: ['dispatch'] }) } as unknown as UsersService
    const service = new FopDataService(manager, new DemoFopDataProvider(organizations, env))
    const list = await service.getOrders('alice', { queue: 'dispatch', page: 1, pageSize: 1 })
    expect(list.total).toBeGreaterThan(0)
    const dashboard = await service.getDashboard('alice', query)
    expect(dashboard.queues.dispatch).toBe(list.total)
    expect(dashboard.queues.review).toBeNull()
  })
})

describe('analytics boundary validation', () => {
  beforeEach(() => { jest.useFakeTimers().setSystemTime(new Date('2026-10-21T12:00:00Z')) })
  afterEach(() => jest.useRealTimers())
  it('fails closed on malformed upstream chart values', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    jest.spyOn(provider, 'getAnalytics').mockResolvedValue({ subject: { tenantId: 'demo:alice', userId: 'alice' }, rates: [{ currency: 'USD', cnyPerUnit: NaN }], registrations: [{ date: '2026-10-12', count: -1 }] })
    await expect(new FopDataService(users, provider).getDashboard('alice', query)).rejects.toMatchObject({ status: 503 })
  })
  it('rejects analytics that belongs to a different employee', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    jest.spyOn(provider, 'getAnalytics').mockResolvedValue({ subject: { tenantId: 'demo:bob', userId: 'bob' }, rates: [], registrations: [] })
    await expect(new FopDataService(users, provider).getDashboard('alice', query)).rejects.toMatchObject({ status: 403 })
  })
  it('computes receipts using only the permission allowlist', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const grant = await provider.resolvePermissions(identity)
    const one = (await provider.listReceipts(identity, grant)).find(receipt => receipt.paymentStatus === 'paid' && receipt.reviewStatus === 'approved' && receipt.receiptReviewStatus === 'approved' && receipt.sourceType === 'full_payment_stock' && receipt.paidAt?.startsWith('2026'))!
    jest.spyOn(provider, 'resolvePermissions').mockResolvedValue({ ...grant, allowedOrderIds: [], allowedReceiptIds: [one.id] })
    const dashboard = await new FopDataService(users, provider).getDashboard('alice', query)
    expect(dashboard.receipts.departments).toHaveLength(4)
    const department = dashboard.receipts.departments.find(dept => dept.id === one.salesDepartmentCode)!
    expect(dashboard.receipts.departments.flatMap(dept => dept.salespeople)).toMatchObject([{ id: one.owner!.id, name: one.owner!.name, previousAmount: 0, amounts: department.amounts }])
    expect(dashboard.receipts.departments.flatMap(dept => dept.amounts).reduce((a, b) => a + b, 0)).toBe(one.amount)
  })
  it('includes authorized December receipt baselines without counting them as current-year receipts', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    const identity = { tenantId: 'demo:alice', userId: 'alice' }
    const grant = await provider.resolvePermissions(identity)
    const template = (await provider.listReceipts(identity, grant)).find(receipt => receipt.paymentStatus === 'paid' && receipt.reviewStatus === 'approved' && receipt.receiptReviewStatus === 'approved' && receipt.sourceType !== 'deposit_stock' && receipt.owner?.id === 'employee-1')!
    const receipts = [
      { ...template, id: 'dec', documentNumber: 'DEC', paidAt: '2025-12-15T12:00:00Z', amount: 80 },
      { ...template, id: 'jan', documentNumber: 'JAN', paidAt: '2026-01-15T12:00:00Z', amount: 100 },
      { ...template, id: 'excluded', documentNumber: 'EXCLUDED', paidAt: '2025-12-15T12:00:00Z', amount: 9999 },
    ]
    jest.spyOn(provider, 'resolvePermissions').mockResolvedValue({ ...grant, allowedOrderIds: [], allowedReceiptIds: ['dec', 'jan'] })
    jest.spyOn(provider, 'listReceipts').mockResolvedValue(receipts)
    const dashboard = await new FopDataService(users, provider).getDashboard('alice', query)
    expect(dashboard.receipts).toMatchObject({ previousMonth: '2025-12', marketingCenter: { previousAmount: 80 } })
    const department = dashboard.receipts.departments.find(dept => dept.id === template.salesDepartmentCode)!
    expect(department).toMatchObject({ previousAmount: 80, salespeople: [{ id: 'employee-1', previousAmount: 80 }] })
    expect(department.amounts.reduce((sum, amount) => sum + amount, 0)).toBe(100)
  })
  it('does not manufacture an identity when demo mode is disabled', () => {
    expect(new DemoFopDataProvider(organizations, { NODE_ENV: 'development' }).demoIdentity('alice')).toBeNull()
    expect(new DemoFopDataProvider(organizations, { ...env, NODE_ENV: 'production' }).demoIdentity('alice')).toBeNull()
  })
})

describe('business role data scope', () => {
  beforeEach(() => { jest.useFakeTimers().setSystemTime(new Date('2026-10-21T12:00:00Z')) })
  afterEach(() => jest.useRealTimers())
  const user = (scope: object) => ({ role: UserRole.USER, workbenchRoles: ['sales', 'allocation', 'dispatch', 'warehouse', 'procurement'], ...scope })
  const service = (account: object, provider = new DemoFopDataProvider(organizations, env)) => new FopDataService({ findById: async () => ({ ...account }) } as unknown as UsersService, provider)
  it('filters orders, queues, registrations and receipts before calculating totals', async () => {
    const admin = service(user({ businessRole: 'admin', businessEmployeeId: 'employee-1' }))
    const manager = service(user({ businessRole: 'department_manager', dataDisplayScope: 'department' as const, businessDepartmentId: 'sales-1', businessEmployeeId: 'employee-1' }))
    const sales = service(user({ businessRole: 'salesperson', businessEmployeeId: 'employee-1' }))
    const all = await admin.getDashboard('alice', query)
    const dept = await manager.getDashboard('alice', query)
    const own = await sales.getDashboard('alice', query)
    expect(dept.registrations).toEqual(own.registrations)
    expect(dept.receipts.departments).toEqual(own.receipts.departments)
    expect(dept.receipts.marketingCenter?.amounts).toEqual(own.receipts.marketingCenter?.amounts)
    expect(dept.registrations.reduce((sum, row) => sum + row.count, 0)).toBeLessThan(all.registrations.reduce((sum, row) => sum + row.count, 0))
    expect(dept.registrationDepartments.flatMap(row => row.salespeople).map(row => row.id)).toEqual(['employee-1'])
    expect(dept.receipts.departments[1].amounts.every(value => value === 0)).toBe(true)
    for (const queue of Object.keys(FULFILLMENT_QUEUE_ROLES) as (keyof typeof FULFILLMENT_QUEUE_ROLES)[]) {
      const scoped = await manager.getOrders('alice', { queue, page: 1, pageSize: 100 })
      expect(scoped.total).toBeGreaterThan(0)
      expect(scoped.items.every(row => row.owner?.id === 'employee-1')).toBe(true)
      const personal = await sales.getOrders('alice', { queue, page: 1, pageSize: 100 })
      expect(personal.total).toBeGreaterThan(0)
      expect(personal.items.every(row => row.owner?.id === 'employee-1')).toBe(true)
      if (queue in dept.queues) {
        const companion = queue === 'procurement' ? 'procurement_shipping' : queue === 'allocation' ? 'allocation_review' : undefined
        const extra = companion ? (await manager.getOrders('alice', { queue: companion, page: 1, pageSize: 100 })).total : 0
        expect(dept.queues[queue as keyof typeof dept.queues]).toBe(scoped.total + extra)
      }
      // 待支付与其他清单同样按角色隔离：管理员可跨人员，经理及业务员不能跨授权范围。
      const foreignAccount = admin
      const foreign = (await foreignAccount.getOrders('alice', { queue, page: 1, pageSize: 100 })).items.find(row => row.owner?.id === 'employee-2')!
      expect((await manager.getOrders('alice', { queue, page: 1, pageSize: 1, orderNumber: foreign.orderNumber })).total).toBe(0)
      expect((await sales.getOrders('alice', { queue, page: 1, pageSize: 1, orderNumber: foreign.orderNumber })).total).toBe(0)
    }
  })
  it('grants business administrators every workbench without needing system administrator privileges', async () => {
    const data = service({ role: UserRole.USER, businessRole: 'admin', workbenchRoles: [] })
    expect((await data.getOrders('alice', { queue: 'shipping', page: 1, pageSize: 10 })).total).toBeGreaterThan(0)
  })
  it.each([{ businessRole: 'salesperson' }, { businessRole: 'department_manager', dataDisplayScope: 'department' as const }])('fails closed when a required assignment is missing: %j', async scope => {
    await expect(service(user(scope)).getDashboard('alice', query)).rejects.toMatchObject({ response: { code: 'business_scope_required' } })
  })
  it('discards results if the role is revoked while the provider is loading', async () => {
    const account = user({ businessRole: 'admin' }) as any
    const provider = new DemoFopDataProvider(organizations, env)
    const original = provider.listOrders.bind(provider)
    provider.listOrders = async (...args) => { const result = await original(...args); account.businessRole = 'salesperson'; account.businessEmployeeId = 'employee-1'; return result }
    await expect(service(account, provider).getDashboard('alice', query)).rejects.toMatchObject({ response: { code: 'fop_binding_changed' } })
  })
  it('never exposes unscoped legacy aggregate analytics to managers', async () => {
    const provider = new DemoFopDataProvider(organizations, env)
    provider.getAnalytics = async identity => ({ subject: identity, rates: [], registrations: [{ date: query.from, count: 999999 }] })
    const resolve = provider.resolvePermissions.bind(provider)
    provider.resolvePermissions = async identity => ({ ...await resolve(identity), organizationSummaries: [] })
    expect((await service(user({ businessRole: 'department_manager', dataDisplayScope: 'department' as const, businessDepartmentId: 'sales-1' }), provider).getDashboard('alice', query)).registrations).toEqual([])
  })
})


describe('demo independent organization summary', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-10-21T12:00:00Z')))
  afterEach(() => jest.useRealTimers())
  it('gives each owner more than ten distinct current customers without sharing another owner customer ID', async () => {
    const provider = new DemoFopDataProvider(organizations, env), identity = provider.demoIdentity('alice')!
    const orders = await provider.listOrders(identity, await provider.resolvePermissions(identity))
    const one = new Set(orders.filter(o => o.owner?.id === 'employee-1').map(o => o.customerId))
    const two = new Set(orders.filter(o => o.owner?.id === 'employee-2').map(o => o.customerId))
    expect(one.size).toBeGreaterThan(10); expect(two.size).toBeGreaterThan(10)
    expect([...one].some(id => two.has(id))).toBe(false)
    expect(orders.every(o => o.currentCustomerOwner?.id === o.owner?.id)).toBe(true)
  })
  it('returns authorized department metrics with empty raw-resource grants and no record identity', async () => {
    const provider = new DemoFopDataProvider(organizations, env), identity = provider.demoIdentity('alice')!
    const grant = await provider.resolvePermissions(identity)
    const context = { ...grant, allowedOrderIds: [], allowedReceiptIds: [] }
    const result = await provider.getOrganizationSummary(identity, context, { chartId: 'department_receipts', departments: ['sales1'], from: '2026-01-01', to: '2026-10-21' })
    expect(result.rows.length).toBeGreaterThan(0)
    expect(result.rows.every(r => r.salesDepartmentCode === 'sales1' && r.currency === 'USD')).toBe(true)
    expect(result.rows.some(r => r.sourceType === 'full_payment_stock' && r.amount! > 0)).toBe(true)
    for (const row of result.rows) for (const key of ['owner', 'customerId', 'documentId', 'orderId']) expect(row).not.toHaveProperty(key)
    await expect(provider.getOrganizationSummary(identity, { ...context, organizationSummaries: [] }, { chartId: 'department_receipts', departments: ['sales1'], from: '2026-01-01', to: '2026-10-21' })).rejects.toThrow()
  })
})
