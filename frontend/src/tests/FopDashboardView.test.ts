import {computed,defineComponent} from 'vue'
import {useWorkbenchRefresh} from '@/composables/useWorkbenchRefresh'
import WorkbenchRefreshControl from '@/components/autoflow/WorkbenchRefreshControl.vue'
import {invalidateSession} from '@/utils/session'
import { getWorkbenchQueryVersion, requestCollectedSync, getCollectedSyncStatus, getCollectedSyncJob } from '@/api/workbench-replica'
vi.mock('@/api/workbench-replica',()=>({getWorkbenchQueryVersion:vi.fn().mockResolvedValue({available:false,pollAfterMs:60000}),getCollectedSyncStatus:vi.fn().mockResolvedValue({allowed:false,enabled:false,job:null}),requestCollectedSync:vi.fn(),getCollectedSyncJob:vi.fn()}))
import { clearDashboardSnapshots } from '@/utils/dashboard-snapshot'
import { clearDashboardExceptionCache } from '@/utils/dashboard-exception-cache'
import { getFopOrders } from '@/api/fop-orders'
vi.mock('@/api/fop-orders',()=>({getFopOrders:vi.fn()}))
import { flushPromises, mount, RouterLinkStub, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FopDashboardView from '@/views/autoflow/FopDashboardView.vue'
import { getFopDataAccess } from '@/api/fop-access'
import { chartAccessFixture } from './chart-access-fixtures'
import { getFopDashboard, getFopDashboardCharts, type FopDashboardData } from '@/api/fop-dashboard'

vi.mock('@/composables/useWorkbenchAccess', () => ({ refreshWorkbenchAccess: vi.fn().mockResolvedValue({ roles: ['allocation'] }) }))
vi.mock('@/components/order-volume/OrderVolumeAnalysis.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/charts/LocalDashboardAnalytics.vue', () => ({ default: { props:['chartId','title'], template: '<section data-local-analytics>{{ title }}</section>' } }))
vi.mock('@/components/freight/LocalFreightAnalysis.vue', () => ({ default: { props: { mock: Boolean, mockAccess: Object }, template: '<section data-freight-analysis :data-mock="mock">物流运费分析</section>' } }))
vi.mock('@/components/layout', () => ({ AppLayout: { template: '<div><slot /></div>' } }))
vi.mock('@/api/fop-access', async importOriginal => ({ ...await importOriginal<object>(), getFopDataAccess: vi.fn().mockResolvedValue({ source: 'fop', status: 'ready', binding: { tenantId: 't', userId: 'u' } }) }))
vi.mock('@/components/charts/EChart.vue', () => ({ default: { name: 'EChart', props: ['option', 'label'], template: '<div class="chart-stub" />' } }))
vi.mock('@/api/fop-dashboard', async importOriginal => ({ ...await importOriginal<object>(), getFopDashboard: vi.fn(), getFopDashboardCharts: vi.fn() }))
const sample: FopDashboardData = {
  chartAccess: chartAccessFixture().charts, departmentReceipts: { currency: 'USD', months: [], departments: [] },
  source: 'fop', updatedAt: '2026-10-21T12:00:00Z',
  queues: { procurement: 5, review: 1, allocation: 2, dispatch: 3, shipping: 4 }, rates: [], registrations: [],
  exceptions: [{ id: 'AUTHORIZED-ORDER', customer: 'My customer', type: 'allocation_exception', reason: null, hours: 10 }],
  tasks: [{ id: 'allocation', kind: 'allocation', count: 2, time: '', priority: 'normal' }],
  receipts: { currency: 'USD', months: [], departments: [] },
}
const linkedQueue = (link: VueWrapper) => (link.props() as { to: { query: { queue: string } } }).to.query.queue
function dashboardFixture(data: FopDashboardData): FopDashboardData { return { ...data, departmentReceipts: { ...data.receipts, departments: data.receipts.departments.map(item => ({ ...item, salespeople: [] })) } } }
function mountView(stubLinks = true) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }, { path: '/workbench/:role', name: 'RoleWorkbench', component: { template: '<div />' } }, { path: '/workbench/:role/receipts', name: 'RoleWorkbenchReceipts', component: { template: '<div />' } }] })
  return mount(FopDashboardView, { global: { plugins: [router, createI18n({ legacy: false, locale: 'zh-CN', messages: {} })], stubs: stubLinks ? { RouterLink: RouterLinkStub } : {} } })
}
describe('FOP Dashboard interactions', () => {
  it('renders the last snapshot immediately while refresh is pending',async()=>{
    const first=mountView();await flushPromises();first.unmount()
    vi.mocked(getFopDashboard).mockImplementationOnce(()=>new Promise(()=>{}))
    const next=mountView()
    expect(next.findAll('.summary-card')[0]!.find('strong').text()).toBe('1')
    expect(next.find('.receipts-panel').exists()).toBe(true)
    next.unmount()
  })
  it('retains the snapshot on temporary refresh failure',async()=>{
    const first=mountView();await flushPromises();first.unmount()
    vi.mocked(getFopDashboard).mockRejectedValueOnce(new Error('offline'))
    const next=mountView();await flushPromises()
    expect(next.findAll('.summary-card')[0]!.find('strong').text()).toBe('1')
    next.unmount()
  })

  afterEach(() => vi.useRealTimers())
  beforeEach(() => { invalidateSession(); vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:false,enabled:false,job:null}); vi.mocked(getCollectedSyncJob).mockReset(); vi.mocked(getWorkbenchQueryVersion).mockReset().mockResolvedValue({available:false,pollAfterMs:60000}); vi.mocked(requestCollectedSync).mockClear(); clearDashboardSnapshots(); vi.mocked(getFopDashboardCharts).mockReset().mockResolvedValue(dashboardFixture(structuredClone(sample))); clearDashboardExceptionCache(); vi.mocked(getFopOrders).mockReset().mockResolvedValue({total:1,items:[{id:"authorized",orderNumber:"AUTHORIZED-ORDER",exception:{type:"allocation_exception",reason:"需要跟进配货"}}]} as never); vi.mocked(getFopDataAccess).mockClear(); vi.mocked(getFopDashboard).mockReset().mockResolvedValue(dashboardFixture(structuredClone(sample))) })
  it('refreshes pending card totals and exceptions when a local publication changes, without starting FOP collection',async()=>{
    vi.useFakeTimers(); vi.spyOn(document,'visibilityState','get').mockReturnValue('visible')
    const replica={readMode:'local' as const,dataMode:'collected' as const,datasetId:'b',revision:'r1',sourceSyncedAt:null}
    vi.mocked(getFopDashboard).mockResolvedValue({...dashboardFixture(sample),localAnalytics:true,replica} as any)
    vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v1',revision:'r1',publishing:false,pollAfterMs:60000})
    const wrapper=mountView();await flushPromises()
    expect(wrapper.findAll('.summary-card')[0]!.find('strong').text()).toBe('1')
    vi.mocked(getFopDashboard).mockResolvedValue({...dashboardFixture(sample),localAnalytics:true,replica:{...replica,revision:'r2'},queues:{...sample.queues,review:0,dispatch:4}} as any)
    vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:true,pollAfterMs:60000})
    await vi.advanceTimersByTimeAsync(60000);expect(getFopDashboard).toHaveBeenCalledTimes(1)
    vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',publishing:false,pollAfterMs:60000})
    await vi.advanceTimersByTimeAsync(60000);await flushPromises()
    expect(getFopDashboard).toHaveBeenCalledTimes(2)
    expect(vi.mocked(getFopDashboard).mock.lastCall?.[3]).toEqual({force:true})
    expect(wrapper.findAll('.summary-card')[0]!.find('strong').text()).toBe('0')
    // Initial load, two 60-second exception refreshes, then publication remount.
    expect(getFopOrders).toHaveBeenCalledTimes(4)
    expect(vi.mocked(getFopOrders).mock.lastCall?.[0]).toMatchObject({queue:'exceptions',page:1})
    await vi.advanceTimersByTimeAsync(10000);expect(getFopDashboard).toHaveBeenCalledTimes(2)
    expect(requestCollectedSync).not.toHaveBeenCalled();wrapper.unmount();vi.restoreAllMocks()
  })
  it('manual refresh starts or joins FOP sync, preserves rows and reloads once only after publication', async () => {
    vi.useFakeTimers(); vi.spyOn(document,'visibilityState','get').mockReturnValue('visible')
    const replica={readMode:'local' as const,dataMode:'collected' as const,datasetId:'b',revision:'r1',sourceSyncedAt:null}
    vi.mocked(getFopDashboard).mockResolvedValue({...dashboardFixture(sample),localAnalytics:true,replica})
    vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v1',revision:'r1',pollAfterMs:60000})
    vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true})
    vi.mocked(requestCollectedSync).mockResolvedValue({id:'job-1',state:'pending',entities:[]})
    vi.mocked(getCollectedSyncJob).mockResolvedValue({id:'job-1',state:'succeeded',entities:[]})
    const wrapper=mountView(); await flushPromises()
    try {
      expect(requestCollectedSync).not.toHaveBeenCalled()
      await wrapper.get('.dashboard-refresh').trigger('click'); await flushPromises()
      expect(requestCollectedSync).toHaveBeenCalledTimes(1)
      expect(wrapper.get('.dashboard-actions').text()).toContain('启动中')
      expect(wrapper.get('.summary-card strong').text()).toBe('1')
      expect(getFopDashboard).toHaveBeenCalledTimes(2)
      await wrapper.get('.dashboard-refresh').trigger('click'); await flushPromises()
      expect(requestCollectedSync).toHaveBeenCalledTimes(1)
      const reads=vi.mocked(getFopDashboard).mock.calls.length
      await vi.advanceTimersByTimeAsync(60000); await flushPromises()
      expect(getFopDashboard).toHaveBeenCalledTimes(reads)
      vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({available:true,version:'v2',revision:'r2',pollAfterMs:60000})
      vi.mocked(getFopDashboard).mockResolvedValue({...dashboardFixture(sample),localAnalytics:true,replica:{...replica,revision:'r2'},queues:{...sample.queues,review:9}})
      await vi.advanceTimersByTimeAsync(60000); await flushPromises()
      expect(getFopDashboard).toHaveBeenCalledTimes(reads+1)
      expect(wrapper.get('.summary-card strong').text()).toBe('9')
      expect(requestCollectedSync).toHaveBeenCalledTimes(1)
    } finally {wrapper.unmount();vi.restoreAllMocks()}
  })
  it('shares the dashboard task and identical feedback with the workbench refresh entry',async()=>{
    vi.mocked(getFopDashboard).mockResolvedValue({...dashboardFixture(sample),localAnalytics:true})
    vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:null})
    vi.mocked(requestCollectedSync).mockResolvedValue({id:'shared-ui',state:'running',entities:[]})
    vi.mocked(getCollectedSyncJob).mockResolvedValue({id:'shared-ui',state:'running',entities:[]})
    const dashboard=mountView();await flushPromises()
    await dashboard.get('.dashboard-refresh').trigger('click');await flushPromises()
    const local=vi.fn()
    const Host=defineComponent({components:{WorkbenchRefreshControl},setup(){useWorkbenchRefresh({replica:computed(()=>undefined),disabled:computed(()=>false),reload:vi.fn()});return{local}},template:'<WorkbenchRefreshControl @refresh="local" />'})
    const workbench=mount(Host,{global:{plugins:[createI18n({legacy:false,locale:'zh-CN',messages:{}})]}})
    try{
      await flushPromises()
      expect(dashboard.get('.dashboard-actions [role="status"]').text()).toBe('同步进行中')
      expect(workbench.get('.workbench-refresh-status > span').text()).toBe('同步进行中')
      expect(dashboard.get('.dashboard-refresh').attributes('disabled')).toBeDefined()
      expect(workbench.get('button').attributes('disabled')).toBeDefined()
      const reads=vi.mocked(getFopDashboard).mock.calls.length
      await dashboard.get('.dashboard-refresh').trigger('click');await workbench.get('button').trigger('click');await flushPromises()
      expect(requestCollectedSync).toHaveBeenCalledTimes(1);expect(getFopDashboard).toHaveBeenCalledTimes(reads);expect(local).not.toHaveBeenCalled()
    }finally{dashboard.unmount();workbench.unmount()}
  })
  it('keeps local results visible and reports a manual sync submission failure',async()=>{
    vi.mocked(getFopDashboard).mockResolvedValue({...dashboardFixture(sample),localAnalytics:true})
    vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true})
    vi.mocked(requestCollectedSync).mockRejectedValue({statusCode:429})
    const wrapper=mountView();await flushPromises()
    await wrapper.get('.dashboard-refresh').trigger('click');await flushPromises()
    expect(wrapper.get('.summary-card strong').text()).toBe('1')
    expect(wrapper.get('.dashboard-actions').text()).toContain('提交失败')
    expect(wrapper.get('.dashboard-refresh').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })
  it('shows authorized charts during a cold-start count outage and recovers without another login', async () => {
    vi.useFakeTimers(); vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const replica = { readMode: 'local' as const, dataMode: 'collected' as const, datasetId: 'b', revision: 'r1', sourceSyncedAt: null }
    vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({ available: true, version: 'v1', revision: 'r1', publishing: false, pollAfterMs: 60000 })
    vi.mocked(getFopDashboard).mockResolvedValueOnce({ ...dashboardFixture(sample), localAnalytics: true, replica, pendingUnavailable: true, retryAfterMs: 60000,
      queues: { review: null, dispatch: null, procurement: null, allocation: null, shipping: null },
      queueStates: { review: 'unavailable', dispatch: 'unavailable', procurement: 'unavailable', allocation: 'unavailable', shipping: 'unavailable' }, tasks: [] })
      .mockResolvedValue({ ...dashboardFixture(sample), localAnalytics: true, replica })
    const wrapper = mountView(); await flushPromises()
    try {
      expect(wrapper.findAll('[data-local-analytics]')).toHaveLength(5)
      expect(wrapper.find('.error-message').exists()).toBe(false)
      expect(wrapper.get('.summary-card strong').text()).toBe('加载失败')
      await vi.advanceTimersByTimeAsync(55000); expect(getFopDashboard).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(10000); await flushPromises()
      expect(wrapper.get('.summary-card strong').text()).toBe('1')
      expect(requestCollectedSync).not.toHaveBeenCalled()
    } finally { wrapper.unmount(); vi.restoreAllMocks() }
  })
  it('silently retains cached results on manual refresh and retries automatically', async () => {
    vi.useFakeTimers()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const replica = { readMode: 'local' as const, dataMode: 'collected' as const, datasetId: 'b', revision: 'r1', sourceSyncedAt: null }
    const cached = { ...dashboardFixture(sample), localAnalytics: true, replica }
    vi.mocked(getFopDashboard).mockResolvedValue(cached)
    vi.mocked(getWorkbenchQueryVersion).mockResolvedValue({ available: true, version: 'v1', revision: 'r1', publishing: false, pollAfterMs: 60000 })
    const wrapper = mountView(); await flushPromises()
    try {
      vi.mocked(getFopDashboard).mockResolvedValue({ ...cached, queryStale: true })
      for (let attempt = 0; attempt < 2; attempt++) {
        await wrapper.get('.dashboard-refresh').trigger('click'); await flushPromises()
        expect(wrapper.get('.summary-card strong').text()).toBe('1')
        expect(wrapper.find('.error-message').exists()).toBe(false)
      }
      vi.mocked(getFopDashboard).mockResolvedValue({ ...cached, queues: { ...sample.queues, review: 177 } })
      await vi.advanceTimersByTimeAsync(60000); await flushPromises()
      expect(wrapper.get('.summary-card strong').text()).toBe('177')
      expect(wrapper.find('.error-message').exists()).toBe(false)
      expect(requestCollectedSync).not.toHaveBeenCalled()
    } finally { wrapper.unmount(); vi.restoreAllMocks() }
  })
  it('loads exceptions without waiting for dashboard aggregates', async () => {
    vi.mocked(getFopDashboard).mockImplementationOnce(() => new Promise(() => {}))
    const wrapper = mountView(); await flushPromises()
    expect(getFopOrders).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('AUTHORIZED-ORDER')
    wrapper.unmount()
  })
  it('automatically refreshes legacy registration dates without submitting the form', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-17T00:00:00Z'))
    const wrapper = mountView(); await flushPromises()
    await wrapper.find('input[aria-label="开始日期"]').setValue('2026-09-01')
    await wrapper.find('input[aria-label="结束日期"]').setValue('2026-09-30')
    await vi.advanceTimersByTimeAsync(400); await flushPromises()
    expect(getFopDashboard).toHaveBeenCalledTimes(1)
    expect(getFopDashboardCharts).toHaveBeenCalledTimes(1)
    expect(vi.mocked(getFopDashboardCharts).mock.lastCall?.[0]).toMatchObject({ from: '2026-09-01', to: '2026-09-30' })
    wrapper.unmount()
  })
  it('mounts local charts without requesting legacy FOP access', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue({ ...dashboardFixture(sample), localAnalytics:true, analyticsConfigured:false })
    const wrapper=mountView(); await flushPromises()
    expect(wrapper.findAll('[data-local-analytics]').length).toBe(5)
    expect(wrapper.get('[data-freight-analysis]').attributes('data-mock')).toBe('false')
    expect(wrapper.text()).toContain('客户注册统计')
    expect(wrapper.find('.registration-panel').exists()).toBe(false)
    expect(getFopDataAccess).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('部门业绩分析')
    expect(wrapper.text()).not.toContain('分析图表尚未接入')
    wrapper.unmount()
  })
  it('retains authorized analysis panels when analytics is not connected', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue({ ...dashboardFixture(sample), analyticsConfigured: false })
    const wrapper = mountView(); await flushPromises()
    for (const title of ['订单量分析', '客户订单分析', '物流运费分析']) expect(wrapper.text()).toContain(title)
    expect(wrapper.findAll('[data-analytics-empty]').length).toBe(2)
    expect(wrapper.get('[data-freight-analysis]').attributes('data-mock')).toBe('false')
    expect(wrapper.text()).not.toContain('履约订单 $0.00')
    wrapper.unmount()
  })
  it('does not show a denied panel in the disconnected analytics shell', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue({ ...dashboardFixture(sample), analyticsConfigured: false, chartAccess: sample.chartAccess.map(c => ({ ...c, visible: c.chartId !== 'freight' })) })
    const wrapper = mountView(); await flushPromises()
    expect(wrapper.find('[data-analytics-empty="freight"]').exists()).toBe(false)
    expect(wrapper.find('[data-freight-analysis]').exists()).toBe(false)
    wrapper.unmount()
  })
  it('shows unintegrated queues explicitly while retaining the live pending review count', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue({ ...dashboardFixture(sample), analyticsConfigured: false, integratedQueues: ['review'],
      queues: { procurement: null, review: 32, allocation: null, dispatch: null, shipping: null }, tasks: [], exceptions: [] })
    const wrapper = mountView(); await flushPromises()
    const cards = wrapper.findAll('.summary-card')
    expect(cards[0]!.find('strong').text()).toBe('32')
    expect(cards.slice(1).every(card => card.find('strong').text() === '—')).toBe(true)
    expect(wrapper.find('.dashboard-footnote').text()).not.toContain('仅接入待审核')
    wrapper.unmount()
  })
  it('shows no-access and failures separately from genuine zero counts and disables unavailable entrances', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue({ ...dashboardFixture(sample),
      queues: { review: 0, dispatch: 3, procurement: null, allocation: null, shipping: null },
      queueStates: { review: 'ready', dispatch: 'ready', procurement: 'forbidden', allocation: 'unavailable', shipping: 'not_configured' },
    } as FopDashboardData)
    const wrapper = mountView(); await flushPromises()
    const cards = wrapper.findAll('.summary-card')
    expect(cards.map(card => card.find('strong').text())).toEqual(['0', '3', '无权限', '加载失败', '—'])
    expect(cards[0]!.findComponent(RouterLinkStub).props('to')).toMatchObject({ params: { role: 'sales' }, query: { queue: 'review' } })
    expect(cards.slice(2).every(card => !card.findComponent(RouterLinkStub).exists())).toBe(true)
    expect(cards[1]!.text()).not.toContain('已审核')
    wrapper.unmount()
  })
  it('provides both list counts and links for combined cards without nesting links', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue({ ...dashboardFixture(sample), queues: { ...sample.queues, procurement: 19, allocation: 7 },
      queueBreakdown: {
        procurement: [{ queue: 'procurement', count: 12, state: 'ready' }, { queue: 'procurement_shipping', count: 7, state: 'ready' }],
        allocation: [{ queue: 'allocation', count: 3, state: 'ready' }, { queue: 'allocation_review', count: 4, state: 'ready' }],
      },
    } as FopDashboardData)
    const wrapper = mountView(); await flushPromises()
    const purchase = wrapper.findAll('.summary-card')[2]!
    expect(purchase.find('strong').text()).toBe('19')
    expect(purchase.findComponent(RouterLinkStub).props('to')).toMatchObject({ params: { role: 'procurement' }, query: { queue: 'procurement' } })
    const links = purchase.find('.card-queues').findAllComponents(RouterLinkStub)
    expect(links.map(linkedQueue)).toEqual(['procurement', 'procurement_shipping'])
    expect(links.map((link: VueWrapper) => link.text())).toEqual(['待采购 12', '已采购待发货 7'])
    const taskLinks = wrapper.find('.task-panel').findAllComponents(RouterLinkStub)
    expect(taskLinks.map(linkedQueue)).toEqual(['review', 'dispatch', 'procurement', 'procurement_shipping', 'allocation', 'allocation_review', 'shipping'])
    expect(wrapper.findAll('.task-row')).toHaveLength(5)
    expect(wrapper.find('a a').exists()).toBe(false)
    wrapper.unmount()
  })
  it.each([0, 7])('navigates combined card headings and counts to default queues, including zero counts (%s)', async count => {
    vi.mocked(getFopDashboard).mockResolvedValue({ ...dashboardFixture(sample),
      queues: { ...sample.queues, procurement: count, allocation: count },
      queueBreakdown: {
        procurement: [{ queue: 'procurement', count, state: 'ready' }, { queue: 'procurement_shipping', count: 0, state: 'ready' }],
        allocation: [{ queue: 'allocation', count, state: 'ready' }, { queue: 'allocation_review', count: 0, state: 'ready' }],
      },
    })
    const wrapper = mountView(false); await flushPromises()
    const router = wrapper.vm.$router
    for (const [role, queue] of [['procurement', 'procurement'], ['allocation', 'allocation_review']]) {
      for (const selector of ['.card-top', 'strong']) {
        await router.push('/')
        await wrapper.get(`.summary-card.${role} ${selector}`).trigger('click')
        await flushPromises()
        expect(router.currentRoute.value).toMatchObject({ name: 'RoleWorkbench', params: { role }, query: { queue } })
      }
    }
    for (const [role, queues] of [['procurement', ['procurement', 'procurement_shipping']], ['allocation', ['allocation', 'allocation_review']]] as const) {
      const links = wrapper.findAll(`.summary-card.${role} .card-queues a`)
      for (const [index, queue] of queues.entries()) {
        await links[index]!.trigger('click'); await flushPromises()
        expect(router.currentRoute.value).toMatchObject({ name: 'RoleWorkbench', params: { role }, query: { queue } })
      }
    }
    expect(wrapper.find('a a').exists()).toBe(false)
    wrapper.unmount()
  })
  it('does not claim there are no pending tasks when a queue could not be counted', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue({ ...dashboardFixture(sample), tasks: [],
      queues: { review: 0, dispatch: null, procurement: null, allocation: null, shipping: null },
      queueStates: { review: 'ready', dispatch: 'unavailable', procurement: 'forbidden', allocation: 'forbidden', shipping: 'forbidden' },
    })
    const wrapper = mountView(); await flushPromises()
    expect(wrapper.find('.task-panel').text()).not.toContain('暂无待办任务')
    expect(wrapper.find('.task-panel').text()).toContain('待办统计尚不完整')
    wrapper.unmount()
  })
  it('refreshes access and dashboard data from the single status action and waits for data completion', async () => {
    const wrapper = mountView(); await flushPromises()
    expect(wrapper.findAll('button').filter(b => /刷新数据|刷新状态/.test(b.text()))).toHaveLength(1)
    let resolve!: (data: FopDashboardData) => void
    vi.mocked(getFopDashboard).mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const button = wrapper.findAll('button').find(b => b.text() === '刷新状态')!
    await button.trigger('click'); await flushPromises()
    expect(getFopDataAccess).toHaveBeenCalledTimes(2)
    expect(getFopDashboard).toHaveBeenCalledTimes(2)
    expect(button.attributes('disabled')).toBeDefined()
    resolve({ ...dashboardFixture(structuredClone(sample)), queues: { ...sample.queues, review: 9 } })
    await flushPromises()
    expect(wrapper.get('.summary-card strong').text()).toBe('9')
    expect(button.attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })
  it('independently switches department and salesperson charts to signed monthly changes, including December baselines', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue(dashboardFixture({ ...sample, receipts: { currency: 'USD', previousMonth: '2025-12', months: ['2026-01', '2026-02', '2026-03'],
      marketingCenter: { id: 'marketing', name: '营销中心', previousAmount: 80, amounts: [100, 50, 0] },
      departments: [{ id: 'sales1', name: '业务一部', previousAmount: 80, amounts: [100, 50, 0], salespeople: [
        { id: 'a', name: 'Ruth', previousAmount: 80, amounts: [100, 0, 0] },
        { id: 'b', name: 'Coco', previousAmount: 0, amounts: [0, 50, 0] },
      ] }],
    } } as FopDashboardData))
    const wrapper = mountView(); await flushPromises()
    const department = wrapper.find('.receipts-panel'), salesperson = wrapper.find('.salesperson-panel')
    const departmentDetails = department.find('details'), salespersonDetails = salesperson.find('details')
    expect((departmentDetails.element as HTMLDetailsElement).open).toBe(false)
    // A user may have manually collapsed either list before switching modes.
    ;(salespersonDetails.element as HTMLDetailsElement).open = false
    await salespersonDetails.trigger('toggle')
    const charts = () => wrapper.findAllComponents({ name: 'EChart' })
    expect(wrapper.find('h1').text()).toContain('Dashboard')
    expect(department.find('h2').text()).toContain('部门月度回款分析')
    expect(salesperson.find('h2').text()).toContain('业务员月度回款分析')
    expect(department.find('[aria-label="部门回款上月环比"]').exists()).toBe(true)
    await department.find('[aria-label="部门回款上月环比"]').setValue(true)
    expect((departmentDetails.element as HTMLDetailsElement).open).toBe(true)
    expect((salespersonDetails.element as HTMLDetailsElement).open).toBe(false)
    expect(charts()[0]!.props('option').series[0].data).toEqual([20, -50, -50])
    expect(charts()[1]!.props('option').series[0].data).toEqual([100, 50, 0])
    expect(department.findAll('tbody tr').at(-1)!.text()).toContain('+$20.00')
    expect(department.findAll('tbody tr').at(-1)!.text()).toContain('+25.00%')
    expect(department.findAll('tbody tr')[1]!.text()).toContain('-50.00%')
    expect(department.find('tfoot').text()).toContain('-$80.00')
    // Weighted rate = sum(delta) / sum(previous), never a sum of percentages.
    expect(department.find('tfoot').text()).toContain('-34.78%')
    const tooltip = charts()[0]!.props('option').tooltip.formatter([{ seriesIndex: 0, dataIndex: 0 }])
    expect(tooltip).toContain('+$20.00'); expect(tooltip).toContain('+25.00%')
    await salesperson.find('[aria-label="业务员回款上月环比"]').setValue(true)
    expect((salespersonDetails.element as HTMLDetailsElement).open).toBe(true)
    expect(charts()[1]!.props('option').series[1].data).toEqual([20, -100, 0])
    const rows = salesperson.findAll('tbody tr')
    expect(rows[1]!.text()).toContain('上月为0')
    expect(rows[0]!.text()).toContain('0.00%')
    expect(rows[0]!.text()).toContain('-100.00%')
    await department.find('[aria-label="部门回款上月环比"]').setValue(false)
    expect((departmentDetails.element as HTMLDetailsElement).open).toBe(true)
    expect(charts()[0]!.props('option').series[0].data).toEqual([100, 50, 0])
    expect(charts()[1]!.props('option').series[0].data).toEqual([20, -50, -50])
    await salesperson.find('[aria-label="业务员回款上月环比"]').setValue(false)
    expect((salespersonDetails.element as HTMLDetailsElement).open).toBe(true)
    // Manual collapse remains available; enabling MoM reveals the list again.
    ;(departmentDetails.element as HTMLDetailsElement).open = false
    await departmentDetails.trigger('toggle')
    await department.find('[aria-label="部门回款上月环比"]').setValue(true)
    expect((departmentDetails.element as HTMLDetailsElement).open).toBe(true)
    wrapper.unmount()
  })
  it('links fulfillment cards and tasks to workbenches, and exceptions to an authorized order', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('待履约')
    expect(wrapper.text()).not.toContain('待打单')
    expect(wrapper.text()).toContain('采购未完成 / 已采购待发货')
    expect(wrapper.text()).not.toContain('采购下单 / 采购付款待完成')
    expect(wrapper.text()).not.toContain('MOCK')
    expect(wrapper.findAll('.card-top span').map(node => node.text())).toEqual(['待审核', '待履约', '待采购', '待配货', '待出库'])
    const links = wrapper.findAllComponents(RouterLinkStub)
    for (const queue of ['review', 'dispatch', 'procurement', 'allocation', 'shipping']) {
      const role = ({ review: 'sales', procurement: 'procurement', allocation: 'allocation', dispatch: 'dispatch', shipping: 'warehouse' } as Record<string, string>)[queue]
      expect(links.some(link => { const to = link.props('to'); return typeof to !== 'string' && to.name === 'RoleWorkbench' && to.params?.role === role && to.query?.queue === queue })).toBe(true)
    }
    expect(links.some(link => { const to = link.props('to'); return typeof to !== 'string' && to.query?.orderNumber === 'AUTHORIZED-ORDER' })).toBe(true)
    expect(wrapper.text()).toContain('暂无可查看的回款统计')
    wrapper.unmount()
  })
  it('opens a monthly salesperson amount as authorized receipt details and shows its source breakdown', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue(dashboardFixture({ ...sample, receipts: { currency: 'USD', months: ['2026-02'], departments: [{ id: 'sales1', name: '业务一部', amounts: [125], breakdown: { fulfillment: [25], fullPaymentStock: [100] }, salespeople: [{ id: 'alice', name: 'Alice', amounts: [125], breakdown: { fulfillment: [25], fullPaymentStock: [100] } }] }] } }))
    const wrapper = mountView(); await flushPromises()
    const cell = wrapper.findAll('.salesperson-panel tbody td')[2]!
    expect(cell.find('button').exists()).toBe(true)
    expect(cell.find('button').attributes('title')).toContain('全款备货 $100.00')
    await cell.find('button').trigger('click'); await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.name).toBe('RoleWorkbenchReceipts')
    expect(wrapper.vm.$router.currentRoute.value.params.role).toBe('allocation')
    expect(wrapper.vm.$router.currentRoute.value.query).toMatchObject({ from: '2026-02-01', to: '2026-02-28', department: 'sales1', ownerId: 'alice', warehouse: 'ALL' })
    wrapper.unmount()
  })
  it('keeps department chart amounts as summaries without opening receipt records', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue(dashboardFixture({ ...sample, receipts: { currency: 'USD', months: ['2026-02'], departments: [{ id: 'sales1', name: '业务一部', amounts: [125], salespeople: [] }] } }))
    const wrapper = mountView(); await flushPromises()
    wrapper.findAllComponents({ name: 'EChart' })[0]!.vm.$emit('select', { seriesId: 'sales1', dataIndex: 0 })
    await flushPromises()
    expect(wrapper.vm.$router.currentRoute.value.query).toEqual({})
    expect(wrapper.vm.$router.currentRoute.value.query).not.toHaveProperty('ownerId')
    wrapper.unmount()
  })
  it('clamps current-month receipt links to today in UTC+8', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-21T16:05:00Z'))
    vi.mocked(getFopDashboard).mockResolvedValue(dashboardFixture({ ...sample, receipts: { currency: 'USD', months: ['2026-10'], departments: [{ id: 'sales1', name: '业务一部', amounts: [125], salespeople: [] }] } }))
    const wrapper = mountView()
    try {
      await flushPromises()
      await wrapper.find('.salesperson-panel tbody button').trigger('click'); await flushPromises()
      expect(wrapper.vm.$router.currentRoute.value.query).toMatchObject({ from: '2026-10-01', to: '2026-10-22' })
    } finally { wrapper.unmount(); vi.useRealTimers() }
  })
  it('waits for capabilities before exposing filters and labels results with the submitted query', async () => {
    let resolve!: (value: FopDashboardData) => void
    vi.mocked(getFopDashboard).mockReturnValueOnce(new Promise(r => { resolve = r }))
    const wrapper = mountView()
    const submitted = vi.mocked(getFopDashboard).mock.calls[0]![0]
    expect(wrapper.findAll('input[type=date]')).toHaveLength(0)
    resolve({ ...sample, registrations: [{ date: submitted.from, count: 1 }] }); await flushPromises()
    expect(wrapper.find('.registration-panel .chart-summary').text()).toContain(`${submitted.from} — ${submitted.to}`)
    expect(wrapper.get('.receipts-panel .receipt-summary').text()).toContain(String(submitted.year))
    expect(wrapper.find('.receipts-panel .info-tip-trigger').exists()).toBe(false)
    wrapper.unmount()
  })
  it('forwards date and year filters to the authorized aggregate provider', async () => {
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2027-11-17T00:00:00Z'))
    const wrapper = mountView()
    await flushPromises()
    const end = (wrapper.findAll('input[type=date]')[1]!.element as HTMLInputElement).value
    await wrapper.findAll('input[type=date]')[0]!.setValue(end)
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(getFopDashboardCharts).toHaveBeenLastCalledWith({ from:end,to:end,year:2027 }, {force:true})
    await wrapper.find('select[aria-label="回款年份"]').setValue(String(new Date().getFullYear() - 1))
    await flushPromises()
    expect(getFopDashboardCharts).toHaveBeenLastCalledWith({ from:'2026-01-01',to:'2026-12-31',year:2026 }, {force:false})
    expect((wrapper.get('select[aria-label="业务员回款年份"]').element as HTMLSelectElement).value).toBe('2027')
    expect(getFopDashboard).toHaveBeenCalledTimes(1)
    wrapper.unmount();vi.useRealTimers()
  })
  it('renders mock analytics using API department names and registration values', async () => {
    vi.mocked(getFopDashboard).mockResolvedValueOnce(dashboardFixture({ ...sample, source: 'mock',
      registrations: [{ date: '2026-10-20', count: 21 }, { date: '2026-10-21', count: 34 }],
      rates: [{ currency: 'USD', cnyPerUnit: 7.12 }],
      receipts: { currency: 'USD', months: ['2026-10'], departments: [{ id: 'sales1', name: '业务一部', amounts: [12345], salespeople: [{ id: 'alice', name: '林知远', amounts: [12345] }] }] },
    }))
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.text()).not.toContain('MOCK · DEMO')
    const charts = wrapper.findAllComponents({ name: 'EChart' })
    expect(charts[0]!.props('option').series[0].data).toEqual([21, 34])
    expect(charts[1]!.props('option').series[0]).toMatchObject({ name: '业务一部', data: [12345] })
    expect(wrapper.text()).not.toContain('统计接口待接通')
    wrapper.unmount()
  })
  it('adds per-column receipt total rows without adding department totals to member totals', async () => {
    vi.mocked(getFopDashboard).mockResolvedValue(dashboardFixture({ ...sample, receipts: { currency: 'USD', months: ['2026-01', '2026-02'], marketingCenter: { id: 'marketing', name: '营销中心', amounts: [0.1, 0.2] }, departments: [
      { id: 'sales1', name: '业务一部', amounts: [0.1, 0.2], salespeople: [{ id: 'a', name: 'Ruth', amounts: [0.1, 0.1] }, { id: 'b', name: 'Coco', amounts: [0, 0.1] }] },
      { id: 'sales2', name: '业务二部', amounts: [0, 0], salespeople: [] },
    ] } }))
    const wrapper = mountView(); await flushPromises()
    const footers = wrapper.findAll('.receipts-panel tfoot')
    expect(footers).toHaveLength(2)
    expect(footers[0]!.findAll('td').map(c => c.text())).toEqual(['$0.30', '$0.30', '$0.00'])
    expect(footers[1]!.findAll('td').map(c => c.text())).toEqual(['$0.30', '$0.20', '$0.10'])
    await wrapper.find('select[aria-label="业务员回款部门"]').setValue('sales2')
    expect(wrapper.find('.salesperson-panel tfoot').text()).toContain('$0.00')
    expect(wrapper.find('.salesperson-panel tfoot').text()).not.toContain('$0.30')
    wrapper.unmount()
  })

  it('shows only the selected department’s salespeople and retains that selection when the year changes', async () => {
    const dashboard: FopDashboardData = { ...sample, receipts: { currency: 'USD', months: ['2026-01', '2026-02'], departments: [
      { id: 'sales1', name: '业务一部', amounts: [30, 45], salespeople: [{ id: 'a', name: '林知远', amounts: [10, 20] }, { id: 'b', name: '许清和', amounts: [20, 25] }] },
      { id: 'sales2', name: '业务二部', amounts: [50, 60], salespeople: [{ id: 'c', name: '周雨桐', amounts: [50, 60] }] },
      { id: 'sales3', name: '业务三部', amounts: [0, 0], salespeople: [] },
      { id: 'sales4', name: '业务四部', amounts: [0, 0], salespeople: [] },
    ] } }
    vi.mocked(getFopDashboard).mockResolvedValue(dashboardFixture(dashboard))
    const wrapper = mountView()
    await flushPromises()
    const employeeChart = () => wrapper.findAllComponents({ name: 'EChart' }).find(chart => chart.props('label') === '业务员月度回款对比柱状图')!
    expect(employeeChart().props('option').series.map((series: {name: string}) => series.name)).toEqual(['业务一部 · 当前成员合计', '林知远', '许清和'])
    const filter = wrapper.find('select[aria-label="业务员回款部门"]')
    expect(filter.findAll('option').map(option => option.text())).toEqual(['业务一部', '业务二部', '业务三部', '业务四部'])
    await filter.setValue('sales2')
    expect(employeeChart().props('option').series).toEqual([expect.objectContaining({ name: '业务二部 · 当前成员合计', data: [50, 60] }), expect.objectContaining({ name: '周雨桐', data: [50, 60] })])
    expect(wrapper.find('.salesperson-panel .receipt-summary strong').text()).toBe('$110.00')
    expect(wrapper.find('.salesperson-panel table').text()).toContain('业务二部 · 当前成员合计')
    expect(wrapper.find('.salesperson-panel table').text()).not.toContain('林知远')
    expect(employeeChart().props('option').series.every((series: { stack?: string }) => !series.stack)).toBe(true)
    expect(getFopDashboard).toHaveBeenCalledTimes(1)
    await wrapper.find('select[aria-label="回款年份"]').setValue(String(new Date().getFullYear() - 1))
    await flushPromises()
    expect((filter.element as HTMLSelectElement).value).toBe('sales2')
    await filter.setValue('sales3')
    expect(employeeChart().props('option').series).toEqual([expect.objectContaining({ name: '业务三部 · 当前成员合计', data: [0, 0] })])
    expect(wrapper.text()).toContain('该部门在所选年份暂无业务员回款数据')
    await filter.setValue('sales1')
    vi.mocked(getFopDashboard).mockRejectedValueOnce({ code: 'fop_binding_required' })
    await wrapper.find('[data-testid="refresh-data-status"]').trigger('click')
    await flushPromises()
    expect(employeeChart()).toBeUndefined()
    expect(wrapper.text()).not.toContain('林知远')
    wrapper.unmount()
  })
  it('switches registration dimensions within the applied date range and clears them on revocation', async () => {
    const payload: FopDashboardData = { ...sample, registrations: [{ date: '2026-10-20', count: 12 }, { date: '2026-10-21', count: 18 }], registrationDepartments: [
      { id: 'sales1', name: '业务一部', counts: [5, 8], salespeople: [{ id: 'a', name: '林知远', counts: [2, 3] }, { id: 'b', name: '许清和', counts: [3, 5] }] },
      { id: 'sales2', name: '业务二部', counts: [7, 10], salespeople: [{ id: 'c', name: '周雨桐', counts: [7, 10] }] },
      { id: 'sales3', name: '业务三部', counts: [0, 0], salespeople: [] },
      { id: 'sales4', name: '业务四部', counts: [0, 0], salespeople: [] },
    ] }
    vi.mocked(getFopDashboard).mockResolvedValue(dashboardFixture(payload))
    vi.mocked(getFopDashboardCharts).mockResolvedValue(dashboardFixture(payload))
    const wrapper = mountView()
    await flushPromises()
    const chart = () => wrapper.findAllComponents({ name: 'EChart' }).find(item => item.props('label') === '每日注册会员趋势图')!
    expect(wrapper.find('.registration-panel').findAll('select')).toHaveLength(1)
    expect(wrapper.find('[aria-label="注册统计维度"]').findAll('option').map(item => item.text())).toEqual(['营销中心', '业务一部', '业务二部', '业务三部', '业务四部'])
    expect(chart().props('option').series.map((item: {name: string}) => item.name)).toEqual(['当前成员合计', '业务一部', '业务二部', '业务三部', '业务四部'])
    expect(wrapper.find('.chart-summary strong').text()).toBe('30')
    await wrapper.find('[aria-label="注册统计维度"]').setValue('sales1')
    expect(chart().props('option').series.map((item: {name: string}) => item.name)).toEqual(['业务一部 · 当前成员合计', '林知远', '许清和'])
    expect(wrapper.find('.registration-data-list').text()).toContain('业务一部 · 当前成员合计')
    expect(wrapper.find('.registration-data-list').text()).toContain('13')
    expect(wrapper.find('.registration-data-list').find('details').exists()).toBe(false)
    await wrapper.find('[aria-label="注册统计维度"]').setValue('sales2')
    expect(chart().props('option').series).toEqual([expect.objectContaining({ name: '业务二部 · 当前成员合计', data: [7, 10] }), expect.objectContaining({ name: '周雨桐', data: [7, 10] })])
    expect(wrapper.find('.chart-summary strong').text()).toBe('17')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect((wrapper.find('[aria-label="注册统计维度"]').element as HTMLSelectElement).value).toBe('sales2')
    expect(chart().props('option').xAxis.data).toEqual(['2026-10-20', '2026-10-21'])
    vi.mocked(getFopDashboard).mockRejectedValueOnce({ code: 'fop_binding_required' })
    await wrapper.find('[data-testid="refresh-data-status"]').trigger('click')
    await flushPromises()
    expect(chart()).toBeUndefined()
    expect(wrapper.text()).not.toContain('周雨桐')
    wrapper.unmount()
  })
  it('places the marketing aggregate first without counting it twice or adding it to the salesperson filter', async () => {
    vi.mocked(getFopDashboard).mockResolvedValueOnce(dashboardFixture({ ...sample, registrations: [{ date: '2026-01-01', count: 3 }], receipts: { currency: 'USD', months: ['2026-01'], marketingCenter: { id: 'marketing', name: '营销中心', amounts: [100] }, departments: [
      { id: 'sales1', name: '业务一部', amounts: [40], salespeople: [] },
      { id: 'sales2', name: '业务二部', amounts: [60], salespeople: [] },
    ] } }))
    const wrapper = mountView()
    await flushPromises()
    const charts = wrapper.findAllComponents({ name: 'EChart' })
    const chart = charts[1]!
    const aggregateColor = charts[0]!.props('option').series[0].itemStyle.color
    expect(chart.props('option').series[0].itemStyle.color).toBe(aggregateColor)
    expect(charts[2]!.props('option').series[0].itemStyle.color).toBe(aggregateColor)
    expect(chart.props('option').series[1].itemStyle.color).not.toBe(aggregateColor)
    expect(charts[2]!.props('option').series[0].data).toEqual([40])
    expect(chart.props('option').series.map((item: {name: string}) => item.name)).toEqual(['营销中心', '业务一部', '业务二部'])
    expect(wrapper.find('.receipt-summary strong').text()).toBe('$100.00')
    expect(wrapper.find('[aria-label="业务员回款部门"]').text()).not.toContain('营销中心')
    wrapper.unmount()
  })
  it('clears previous counts and customer data when authorization is revoked', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('AUTHORIZED-ORDER')
    vi.mocked(getFopDashboard).mockRejectedValueOnce({ code: 'fop_binding_required' })
    await wrapper.find('[data-testid="refresh-data-status"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role=alert]').text()).toContain('业务数据暂不可查看')
    expect(wrapper.text()).not.toContain('AUTHORIZED-ORDER')
    expect(wrapper.findAll('.summary-card strong').map(node => node.text())).toEqual(['—', '—', '—', '—', '—'])
    expect(wrapper.findAll('.task-row')).toHaveLength(5)
    expect(wrapper.find('.task-panel').findAllComponents(RouterLinkStub)).toHaveLength(0)
    expect(wrapper.find('.task-panel').text()).not.toContain('单待处理')
    wrapper.unmount()
  })
})

it('hides denied charts even when a stale payload contains their old numbers', async () => {
  vi.mocked(getFopDashboard).mockResolvedValue({ ...sample, chartAccess: [], registrations: [{ date: '2026-10-20', count: 999 }], receipts: { currency: 'USD', months: ['2026-10'], departments: [{ id: 'sales1', amounts: [900], salespeople: [{ id: 'hidden', name: 'Hidden employee', amounts: [900] }] }] } } as FopDashboardData)
  const wrapper = mountView(); await flushPromises()
  expect(wrapper.find('.registration-panel').exists()).toBe(false)
  expect(wrapper.find('.receipts-panel').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('Hidden employee')
  wrapper.unmount()
})
it('shows independent department summaries without record drilldown or employee spillover', async () => {
  vi.mocked(getFopDashboard).mockResolvedValue({ ...sample, chartAccess: [{ chartId: 'department_receipts', visible: true, scopeLabel: '业务二部组织汇总', dataScope: 'none', summaryOnly: true, summaryDepartments: ['sales2'], canViewDetails: false, canExport: false }], departmentReceipts: { currency: 'USD', months: ['2026-10'], departments: [{ id: 'sales2', name: '业务二部', amounts: [765], salespeople: [] }] } } as FopDashboardData)
  const wrapper = mountView(); await flushPromises()
  expect(wrapper.text()).toContain('$765.00')
  expect(wrapper.find('.receipts-panel h2').text()).toBe('部门月度回款分析')
  expect(wrapper.find('.salesperson-panel').exists()).toBe(false)
  expect(wrapper.find('.receipts-panel .receipt-link').exists()).toBe(false)
  wrapper.unmount()
})

it('labels partial record aggregates as scoped subtotals rather than complete organization totals', async () => {
  vi.mocked(getFopDashboard).mockResolvedValue({ ...sample, chartAccess: chartAccessFixture().charts.map(item => ({ ...item, dataScope: 'self', summaryDepartments: [] })), registrations: [{ date: '2026-10-20', count: 2 }], registrationDepartments: [{ id: 'sales1', name: '业务一部', counts: [2], salespeople: [{ id: 'self', name: '本人', counts: [2] }] }], receipts: { currency: 'USD', months: ['2026-10'], departments: [{ id: 'sales1', name: '业务一部', amounts: [125], salespeople: [{ id: 'self', name: '本人', amounts: [125] }] }] } })
  const wrapper = mountView(); await flushPromises()
  expect(wrapper.find('.registration-panel').text()).toContain('本人合计')
  expect(wrapper.find('.registration-panel').text()).not.toContain('营销中心合计')
  expect(wrapper.find('.salesperson-panel').text()).toContain('本人合计')
  expect(wrapper.find('.salesperson-panel').text()).not.toContain('蓝紫色为部门合计')
  wrapper.unmount()
})


it('shows workbench pending totals before slow analytics complete', async () => {
  let finish!: (data: FopDashboardData) => void
  vi.mocked(getFopDashboard).mockImplementation((_query, _now, publish) => {
    publish?.({ queues: { review: 33, dispatch: null, procurement: null, allocation: null, shipping: null }, tasks: [] })
    return new Promise(resolve => { finish = resolve })
  })
  const wrapper = mountView(); await flushPromises()
  expect(wrapper.findAll('.summary-card')[0]!.find('strong').text()).toBe('33')
  finish(dashboardFixture(sample)); await flushPromises(); wrapper.unmount()
})
