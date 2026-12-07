import { aggregateFreight, freightDetails, publicFreight } from './fop-freight'
import { FopDataService } from './fop-data.service'
import { UsersService } from '../users/users.service'
import { FopDataProvider } from './fop-data.types'
import { FopFreightCandidate, FreightQuery } from './fop-freight.types'

const row = (id: string, extra: Partial<FopFreightCandidate> = {}): FopFreightCandidate => ({
  id, tenantId: 'tenant', documentNumber: `DL-${id}`, orderNumber: `SO-${id}`, trackingNumber: `YT-${id}`,
  carrierCode: 'YT', carrierName: '云途', channelName: '标准专线', warehouseCode: 'HZ', warehouse: '杭州仓',
  customerId: 'c1', customerCode: 'C001', customerName: 'Customer', department: { id: 'd1', name: '业务一部' }, owner: { id: 'e1', name: 'Ruth' },
  originalAmount: 700, originalCurrency: 'CNY', fxRateToUsd: 1 / 7, fxRateDate: '2026-01-01', fxRateSource: 'fixture', amount: 100, currency: 'USD',
  confirmedAt: '2026-01-15T01:00:00Z', reviewStatus: 'approved', costStatus: 'confirmed', ...extra,
})
const query: FreightQuery = { grain: 'month', year: 2026, warehouse: 'ALL' }
const now = new Date('2026-10-22T04:00:00Z')

describe('actual confirmed carrier freight', () => {
  it('uses original currency with explicit FX and strips unreviewed provider metadata', () => {
    const value = publicFreight({ ...row('a'), secret: 'private', owner: { id: 'e1', name: 'Ruth', secret: 'private' } } as FopFreightCandidate)
    expect(value.amount).toBe(100)
    expect(value).not.toHaveProperty('tenantId')
    expect(value).not.toHaveProperty('secret')
    expect(value.owner).toEqual({ id: 'e1', name: 'Ruth' })
  })
  it('rounds exact decimal currency products HALF_UP instead of rounding a binary intermediate', () => {
    expect(publicFreight(row('half-cent', { originalAmount: 1.5, fxRateToUsd: 0.15, amount: 0.23 })).amount).toBe(0.23)
    expect(() => publicFreight(row('wrong-rounding', { originalAmount: 1.5, fxRateToUsd: 0.15, amount: 0.22 }))).toThrow()
  })
  it.each([
    { originalCurrency: '' }, { fxRateToUsd: 0 }, { amount: 99 }, { amount: Infinity },
    { confirmedAt: '2026-02-30T00:00:00Z' }, { confirmedAt: '2026-01-01T00:00:00' },
    { carrierCode: 'UNKNOWN' }, { warehouseCode: '' }, { fxRateDate: '2026-02-30' },
    { customerName: { secret: true } }, { owner: { id: 'e1', name: {} } },
  ])('rejects unusable authorized cost snapshots: %j', bad => {
    expect(() => publicFreight({ ...row('a'), ...bad } as FopFreightCandidate)).toThrow()
  })
  it('groups UTC+8 confirmation from the first business year and excludes earlier baselines', () => {
    const data = aggregateFreight([row('dec', { amount: 50, originalAmount: 350, confirmedAt: '2025-12-15T00:00:00Z' }), row('jan', { confirmedAt: '2025-12-31T16:00:00Z' })], query, now)
    expect(data.periods).toHaveLength(10)
    expect(data.periods[9].partial).toBe(true)
    expect(data.series.map(s => s.id)).toEqual(['total', 'carrier:YT', 'carrier:4PX', 'carrier:WB', 'carrier:YW', 'carrier:JS', 'carrier:OTHER'])
    expect(data.series[0].values[0]).toEqual({ amount: 100, previousAmount: 0, delta: 100, percent: null })
    expect(data.totals.amount).toBe(100)
  })
  it('does not infer free cost from pending/zero costs or count unapproved and future facts', () => {
    const data = aggregateFreight([row('good'), row('pending', { costStatus: 'pending', amount: 0, originalAmount: 0, confirmedAt: null }), row('review', { reviewStatus: 'pending' }), row('future', { confirmedAt: '2026-10-23T00:00:00Z' })], query, now)
    expect(data.totals.amount).toBe(100)
    expect(data.billCount).toBe(1)
    expect(data.series[0].values[0].percent).toBeNull()
    expect(data.series[0].values[2].percent).toBe(0)
  })
  it('clips first-year weeks and annual buckets at 2026', () => {
    const weeks = aggregateFreight([], { grain: 'week', year: 2026, weekOf: '2026-01-02', warehouse: 'ALL' }, now)
    expect(weeks.periods).toHaveLength(1)
    expect(weeks.periods[0]).toMatchObject({ id: '2026-01-01', from: '2026-01-01', to: '2026-01-02', previousFrom: '2025-12-20', previousTo: '2025-12-26' })
    const years = aggregateFreight([], { ...query, grain: 'year' }, now)
    expect(years.periods.map(p => p.id)).toEqual(['2026'])
    expect(years.periods[0].previousFrom).toBe('2025-01-01')
  })
  it('reconciles carrier/warehouse totals and all-page drill amounts, including baseline drill', () => {
    const records = [row('a'), row('b', { carrierCode: '4PX', warehouseCode: 'SZ' }), row('c'), row('prior', { confirmedAt: '2025-12-15T00:00:00Z' })]
    const data = aggregateFreight(records, query, now)
    expect(data.series.slice(1).reduce((sum, s) => sum + s.totals.amount, 0)).toBe(data.totals.amount)
    const detail = freightDetails(records, { ...query, carrierCode: 'YT', periodId: '2026-01', workbenchRole: 'dispatch', page: 2, pageSize: 1 }, now)
    expect(detail.items).toHaveLength(1)
    expect(detail.total).toBe(2)
    expect(detail.totals).toEqual({ billCount: 2, amount: 200, originalAmounts: [{ currency: 'CNY', amount: 1400 }] })
    expect(freightDetails(records, { ...query, periodId: '2026-01', comparisonPeriod: 'previous', workbenchRole: 'dispatch', page: 1, pageSize: 20 }, now).totals.amount).toBe(0)
    expect(aggregateFreight(records, { ...query, warehouse: 'SZ' }, now).totals.amount).toBe(100)
  })
  it.each([{year:2025}, { year: 2027 }, { grain: 'week', weekOf: '2026-02-30' }, { grain: 'week', weekOf: '2027-01-01' }, { grain: 'week', weekOf: '2025-01-01' }])('rejects invalid/future or inconsistent period queries: %j', patch => {
    expect(() => aggregateFreight([], { ...query, ...patch } as FreightQuery, now)).toThrow()
  })
  it('rejects a period ID outside the returned window rather than broadening the detail query', () => {
    expect(() => freightDetails([], { ...query, periodId: '2026-12', workbenchRole: 'sales', page: 1, pageSize: 20 }, now)).toThrow()
  })
})

describe('independent freight resource authorization', () => {
  beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(now) })
  afterEach(() => jest.useRealTimers())
  const setup = (records = [row('a')], extraGrant = {}, extraUser = {}) => {
    const user = { id: 'u', role: 'admin', businessRole: 'admin', workbenchRoles: ['dispatch'], fopTenantId: 'tenant', fopUserId: 'fop-user', ...extraUser }
    const provider = { source: 'mock', isConfigured: () => true, administratorIdentity: async () => null,
      resolvePermissions: async () => ({ subject: { tenantId: 'tenant', userId: 'fop-user' }, allowedOrderIds: [], allowedFreightIds: records.map(r => r.id), analyticsScopes: ['freight'], ...extraGrant }),
      listFreight: jest.fn(async () => records), listOrders: jest.fn(async () => { throw new Error('Orders not needed') }),
    }
    return { user, provider, service: new FopDataService({ findById: async () => user } as unknown as UsersService, provider as unknown as FopDataProvider) }
  }
  it('queries freight independently from order access, with no implicit order data fetch', async () => {
    const { service, provider } = setup()
    expect((await service.getFreight('u', query)).totals.amount).toBe(100)
    expect(provider.listOrders).not.toHaveBeenCalled()
  })
  it('denies missing cost scope; empty/missing cost IDs never fetch data', async () => {
    const { service, provider } = setup(undefined, { analyticsScopes: ['receipts'] })
    await expect(service.getFreight('u', query)).rejects.toMatchObject({ status: 403 })
    expect(provider.listFreight).not.toHaveBeenCalled()
    const empty = setup(undefined, { allowedFreightIds: undefined })
    expect((await empty.service.getFreight('u', query)).billCount).toBe(0)
    expect(empty.provider.listFreight).not.toHaveBeenCalled()
  })
  it.each(['salesperson','department_manager','admin'])('limits a nonadministrator %s with an explicit freight grant to own records', async businessRole => {
    const records=[row('own'),row('colleague',{owner:{id:'e2',name:'Colleague'}}),row('peer',{owner:{id:'e3',name:'Peer'},department:{id:'d2',name:'业务二部'}})]
    const {service,provider}=setup(records,{}, {role:'user',businessRole,businessEmployeeId:'e1',businessDepartmentId:'d1',chartPermissions:[{chartId:'freight',visibility:'allow',dataScope:'inherit',summaryMode:'inherit',summaryDepartments:[],details:'allow',export:'allow'}]})
    expect(await service.getFreight('u',query)).toMatchObject({billCount:1,totals:{amount:100},chartAccess:{dataScope:'self'}})
    const details=await service.getFreightDetails('u',{...query,workbenchRole:'dispatch',page:1,pageSize:20})
    expect(details.items.map(item=>item.id)).toEqual(['own'])
    expect(details.totals).toMatchObject({billCount:1,amount:100})
    expect(provider.listOrders).not.toHaveBeenCalled()
  })
  it('gives system administrators company scope while retaining independent freight grants', async () => {
    const records = [row('own'), row('other', { owner: { id: 'e2', name: 'Other' } }), row('not-granted'), row('foreign', { tenantId: 'another' })]
    const account = { role: 'admin', businessRole: 'none', businessEmployeeId: 'e1', workbenchRoles: [] }
    expect((await setup(records, { allowedFreightIds: ['own', 'other', 'foreign'] }, account).service.getFreight('u', query)).billCount).toBe(2)
    await expect(setup(records, { analyticsScopes: ['receipts'] }, account).service.getFreight('u', query)).rejects.toMatchObject({ status: 403 })
  })
  it('rejects malformed ancestry before a string substring can satisfy a department scope', async () => {
    const candidate = row('bad-path', { department: { id: 'd10', name: 'Other department' } })
    Object.assign(candidate, { departmentPathIds: 'd10' })
    const scoped = setup([candidate], {}, { businessRole: 'department_manager', dataDisplayScope: 'department' as const, businessDepartmentId: 'd1' })
    await expect(scoped.service.getFreight('u', query)).rejects.toMatchObject({ status: 503 })
  })
  it('rejects duplicate authorized delivery facts and sanitized malformed cost errors', async () => {
    await expect(setup([row('same'), row('same')]).service.getFreight('u', query)).rejects.toMatchObject({ status: 503 })
    await expect(setup([row('bad', { fxRateToUsd: 0 })]).service.getFreight('u', query)).rejects.toMatchObject({ status: 503 })
  })
  it('discards data when business authorization changes while fetching costs', async () => {
    const s = setup()
    s.provider.listFreight.mockImplementation(async () => { s.user.role = 'user'; s.user.businessRole = 'none'; return [row('a')] })
    await expect(s.service.getFreight('u', query)).rejects.toMatchObject({ status: 403 })
  })
  it('allows administrator detail and rejects a nonadministrator with the same workbench role', async () => {
    const s = setup()
    expect((await s.service.getFreightDetails('u', { ...query, workbenchRole: 'dispatch', page: 1, pageSize: 20 })).totals.amount).toBe(100)
    const nonadmin=setup(undefined, {}, { role:'user',businessRole:'admin' })
    await expect(nonadmin.service.getFreightDetails('u', { ...query, workbenchRole: 'dispatch', page: 1, pageSize: 20 })).rejects.toMatchObject({ status: 403 })
    expect(nonadmin.provider.listFreight).not.toHaveBeenCalled()
  })
})
