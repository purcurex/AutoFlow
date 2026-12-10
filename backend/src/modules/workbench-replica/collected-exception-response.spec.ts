import { ConfigService } from '@nestjs/config'
import { CollectedWorkbenchService } from './collected-workbench.service'

it('keeps exception fields and products while withholding the unused internal sync snapshot', async () => {
  const snapshot = { originalPayload: 'internal-record'.repeat(1000) }
  const display = { id: 'o1', orderNumber: 'TO1', items: [], amount: 23.5, currency: 'USD', timestampProjection: snapshot,
    exception: { type: 'allocation_exception', reason: '配货单报错', hours: null } }
  const db = { query: jest.fn(async () => [{ total: 1, quantity: 0, countries: [], rows: [{ display, raw: {} }] }]) }
  const service = new CollectedWorkbenchService(db as any, {} as any, new ConfigService())
  jest.spyOn(service as any, 'context').mockResolvedValue({ user: { role: 'admin' }, filter: { employeeIds: [] }, org: { employeeIds: [], members: [], departments: [] },
    batch: { id: 'b', company_id: '100000', metadata: {} }, signature: 'stable' })
  const result = await service.orders('u', { queue: 'exceptions' }, 'sales')
  expect(result.items[0].timestampProjection).toBeUndefined()
  expect(result.items[0]).toMatchObject({ id: 'o1', orderNumber: 'TO1', items: [], exception: { type: 'allocation_exception', reason: '配货单报错' } })
  expect(display.timestampProjection).toBe(snapshot)
  expect(result.total).toBe(1)
})

it.each(['unpaid', 'review', 'dispatch', 'procurement', 'shipping'])('%s omits internal sync snapshots without removing list business fields', async queue => {
  const snapshot = { originalPayload: 'internal-record'.repeat(1000) }
  const display = { id: 'o1', orderNumber: 'TO1', items: [], amount: 23.5, currency: 'USD', timestampProjection: snapshot }
  const db = { query: jest.fn(async (sql: string) => {
    if (sql.includes('count(*)')) return [{ total: 1, quantity: 0 }]
    if (sql.includes('AS display,raw FROM hz_fop_collected_orders')) return [{ display, raw: { id: 'o1' } }]
    return []
  }) }
  const service = new CollectedWorkbenchService(db as any, {} as any, new ConfigService())
  jest.spyOn(service as any, 'context').mockResolvedValue({ user: { role: 'admin' }, filter: { employeeIds: [] }, org: { employeeIds: [], members: [], departments: [] },
    batch: { id: 'b', company_id: '100000', metadata: { entityCaptures: Object.fromEntries(['dispatch', 'procurement', 'shipping'].map(kind => [kind, { coverage: 'full_parent_scan', companyId: '100000' }])) } }, signature: 'stable' })
  const result = await service.orders('u', { queue }, queue === 'procurement' ? 'procurement' : queue === 'shipping' ? 'warehouse' : queue === 'dispatch' ? 'dispatch' : 'sales')
  expect(result.items).toHaveLength(1)
  expect(result.items[0].timestampProjection).toBeUndefined()
  expect(result.items[0]).toMatchObject({ id: 'o1', orderNumber: 'TO1', items: [] })
  expect(display.timestampProjection).toBe(snapshot)
})
