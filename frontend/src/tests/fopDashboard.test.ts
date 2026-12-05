// Cache policy is covered separately; these fixtures exercise chart interactions.
vi.mock('@/api/analytics-cache-scope', () => ({ getAnalyticsCacheScope: vi.fn(async () => ({ cacheable: false })) }))
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getWorkbenchDashboardCounts } from '@/api/workbench-dashboard'
import { getFopDashboard, localDate } from '@/api/fop-dashboard'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/api/workbench-dashboard', async original => ({ ...await original<object>(), getWorkbenchDashboardCounts: vi.fn() }))
vi.mock('@/api/index', () => ({ default: { get } }))
describe('user-scoped dashboard provider', () => {
  const now = new Date('2026-10-21T12:00:00Z')
  beforeEach(() => { get.mockReset(); vi.mocked(getWorkbenchDashboardCounts).mockResolvedValue({ queues: { review: 1 } } as never) })
  it('uses the authenticated backend for aggregates and excludes supplied scope identifiers', async () => {
    const response = { source: 'fop', queues: { review: 1 } }
    get.mockResolvedValue(response)
    expect(await getFopDashboard({ from: '2026-10-15', to: '2026-10-21', year: 2026, userId: 'forged' } as Parameters<typeof getFopDashboard>[0], now)).toEqual(response)
    expect(get).toHaveBeenCalledWith('/autoflow/integrations/fop/dashboard', { params: { from: '2026-10-15', to: '2026-10-21', year: 2026, includeQueues: false }, timeout: 180000 })
  })
  it('uses UTC+8 for the day and year boundary even when the browser is in another timezone', async () => {
    const boundary = new Date('2026-12-31T16:01:00Z')
    expect(localDate(boundary)).toBe('2027-01-01')
    get.mockResolvedValue({ source: 'fop' })
    await expect(getFopDashboard({ from: '2027-01-01', to: '2027-01-01', year: 2027 }, boundary)).resolves.toEqual({ source: 'fop', queues: { review: 1 } })
  })
  it('returns a permission failure instead of synthetic counts', async () => {
    get.mockRejectedValue({ code: 'fop_binding_required' })
    await expect(getFopDashboard({ from: '2026-10-15', to: '2026-10-21', year: 2026 }, now)).rejects.toEqual({ code: 'fop_binding_required' })
  })
  it.each([
    ['2026-10-22', '2026-10-21'], ['2026-02-30', '2026-03-01'], ['invalid', '2026-10-21'], ['2024-01-01', '2026-10-21'],
  ])('rejects invalid or unbounded date intervals (%s — %s)', async (from, to) => {
    await expect(getFopDashboard({ from, to, year: 2026 }, now)).rejects.toThrow()
    expect(get).not.toHaveBeenCalled()
  })
})


it.each([503, 429])('keeps workbench counts and schedules recovery when independent analytics fail (%s)', async statusCode => {
  get.mockRejectedValue({ statusCode })
  vi.mocked(getWorkbenchDashboardCounts).mockResolvedValue({ queues: { review: 42 } } as never)
  const result = await getFopDashboard({ from: '2026-10-15', to: '2026-10-21', year: 2026 }, new Date('2026-10-21T12:00:00Z'))
  expect(result).toMatchObject({ queues: { review: 42 }, analyticsUnavailable: true, chartAccess: [], retryAfterMs: statusCode === 429 ? 60000 : 10000 })
})

it('uses the longer retry interval when analytics are rate limited and counts have a transient failure', async () => {
  get.mockRejectedValue({ statusCode: 429 })
  vi.mocked(getWorkbenchDashboardCounts).mockRejectedValue({ statusCode: 503 })
  const result = await getFopDashboard({ from: '2026-10-15', to: '2026-10-21', year: 2026 }, new Date('2026-10-21T12:00:00Z'))
  expect(result).toMatchObject({ analyticsUnavailable: true, pendingUnavailable: true, retryAfterMs: 60000 })
})

it.each([{ statusCode: 503 }, { statusCode: 429 }, { statusCode: 409, code: 'local_data_changed' }])('keeps authorized charts available on a cold-start count failure %j', async cause => {
  get.mockResolvedValue({ source: 'fop', localAnalytics: true, chartAccess: [{ chartId: 'department_receipts', visible: true }] })
  vi.mocked(getWorkbenchDashboardCounts).mockRejectedValue(cause)
  const result = await getFopDashboard({ from: '2026-10-15', to: '2026-10-21', year: 2026 }, new Date('2026-10-21T12:00:00Z'))
  expect(result).toMatchObject({ localAnalytics: true, chartAccess: [{ chartId: 'department_receipts', visible: true }], pendingUnavailable: true,
    retryAfterMs: cause.statusCode === 429 ? 60000 : cause.statusCode === 409 ? 5000 : 10000,
    queues: { review: null, dispatch: null, procurement: null, allocation: null, shipping: null },
    queueStates: { review: 'unavailable', dispatch: 'unavailable', procurement: 'unavailable', allocation: 'unavailable', shipping: 'unavailable' }, tasks: [] })
})

it.each([{ statusCode: 403 }, { statusCode: 503, code: 'timestamp_ownership_projection_pending' }])('never degrades a scope failure into an accessible dashboard %j', async cause => {
  get.mockResolvedValue({ source: 'fop', localAnalytics: true, chartAccess: [] })
  vi.mocked(getWorkbenchDashboardCounts).mockRejectedValue(cause)
  await expect(getFopDashboard({ from: '2026-10-15', to: '2026-10-21', year: 2026 }, new Date('2026-10-21T12:00:00Z'))).rejects.toEqual(cause)
})
