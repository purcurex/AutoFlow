<script setup lang="ts">
import { uiText } from '@/i18n/ui-text'
import { localQueryRetryDelay } from '@/api/fop-access'
import { installDashboardPanelSnap } from '@/utils/dashboard-panel-snap'
import { peekDashboardSnapshot, saveDashboardSnapshot, clearDashboardSnapshots } from '@/utils/dashboard-snapshot'
import { isWorkbenchScopeError } from '@/api/workbench-dashboard'
import { businessYears, BUSINESS_START_DATE } from '@/utils/business-years'
import type { DashboardPending } from '@/api/workbench-dashboard'
import DashboardExceptions from '@/components/charts/DashboardExceptions.vue'
import type { ChartId } from '@/api/fop-chart-access'
import { onSessionReset } from '@/utils/session'
import { useDateRangeQuery } from '@/composables/useDateRangeQuery'
import { formatChartCurrency } from '@/utils/currency'
import { sumMoney } from '@/utils/tableTotals'
import TableTotals from '@/components/ui/TableTotals.vue'
import ReceiptChangeValue from '@/components/charts/ReceiptChangeValue.vue'
import { receiptChanges, totalReceiptChange, formatReceiptChange } from '@/utils/receiptChanges'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ClipboardCheck, Clock3, PackageCheck, RefreshCw, ShoppingCart, Send, Truck, Users, Wallet } from 'lucide-vue-next'
import { refreshWorkbenchAccess } from '@/composables/useWorkbenchAccess'
import { RouterLink, useRouter } from 'vue-router'
import { defaultWorkbenchQueue, roleForQueue, workbenchOrderLocation, queueNames } from '@/utils/workbench'
import { useI18n } from 'vue-i18n'
import { AppLayout } from '@/components/layout'
import LocalDashboardAnalytics from '@/components/charts/LocalDashboardAnalytics.vue'
import OrderVolumeAnalysis from '@/components/order-volume/OrderVolumeAnalysis.vue'
import FreightAnalysis from '@/components/freight/LocalFreightAnalysis.vue'
import EChart, { type ChartClick } from '@/components/charts/EChart.vue'
import WorkCalendar from '@/components/WorkCalendar.vue'
import FopDataAccessNotice from '@/components/FopDataAccessNotice.vue'
import { fopAccessError } from '@/api/fop-access'
import { useTheme } from '@/composables/useTheme'
import { useWorkbenchRefresh } from '@/composables/useWorkbenchRefresh'
import { getFopDashboard, getFopDashboardCharts, localDate, type FopDashboardData, type ReceiptSeries, type DashboardQueueState } from '@/api/fop-dashboard'

const dashboardViewport = ref<HTMLElement | null>(null)
const dashboardCards = ref<HTMLElement | null>(null)
let stopPanelSnap: (() => void) | undefined
const { locale } = useI18n()
const router = useRouter()
const { isDark } = useTheme()
const zh = computed(() => String(locale.value).startsWith('zh'))
const text = (cn: string, en: string) => zh.value ? cn : en
const today = new Date()
const from = ref([`${localDate(today).slice(0,7)}-01`, BUSINESS_START_DATE].sort().at(-1)!)
const to = ref(localDate(today))
const currentYear = Number(localDate(today).slice(0, 4))
const year = ref(currentYear)
const salespersonYear = ref(currentYear)
const chartBusy = ref({ registrations:false, department_receipts:false, salesperson_receipts:false })
const chartErrors = ref({ registrations:"", department_receipts:"", salesperson_receipts:"" })
const chartRequests = { registrations:0, department_receipts:0, salesperson_receipts:0 }
const years = businessYears(currentYear)
const data = ref<FopDashboardData | undefined>(peekDashboardSnapshot({from:from.value,to:to.value,year:year.value}))
const dashboardMode = ref<'local'|'remote'|undefined>(data.value ? data.value.localAnalytics ? 'local' : 'remote' : undefined)
const pendingData = ref<DashboardPending>()
const pending = computed(() => pendingData.value ?? data.value)
const chart = (id: ChartId) => data.value?.chartAccess?.find(item => item.chartId === id)
const visible = (id: ChartId) => chart(id)?.visible === true
const canDetails = (id: ChartId) => visible(id) && chart(id)?.canViewDetails === true && !chart(id)?.summaryOnly
const retryAfterMs=ref<number>()
const busy = ref(false)
const syncActions = useWorkbenchRefresh({
  replica: computed(() => data.value?.replica),
  retryAfterMs:computed(()=>retryAfterMs.value),
  disabled: computed(() => busy.value),
  reload: () => { void refresh(true) },
}, () => !!document.querySelector('[role="dialog"]'))
const manualSyncRequested = ref(false)
const manualSyncNotice = computed(() => {
  if (!manualSyncRequested.value) return ''
  const messages: Record<string, [string,string]> = {
    starting:['同步启动中','Starting sync'], syncing:['同步中','Syncing'], not_started:['未启动','Not started'],
    synced:['同步任务完成','Sync task completed'], sync_failed:['同步未完成，保留本地数据','Sync incomplete; local data retained'],
    submit_failed:['同步提交失败，保留本地数据','Sync submission failed; local data retained'],
    sync_unavailable:['同步暂不可用，保留本地数据','Sync unavailable; local data retained'],
    connection_retry:['连接重试中，保留本地数据','Reconnecting; local data retained'],
  }
  const label=messages[syncActions.notice.value]
  return label ? text(...label) : syncActions.syncing.value ? text('正在提交同步','Submitting sync') : ''
})
function manualRefresh() {
  if (busy.value) return
  manualSyncRequested.value = true
  void refresh(true)
  void syncActions.request()
}
const error = ref('')
const appliedRange = ref('')
const appliedYear = ref(year.value)
const dataLocale = computed(() => zh.value ? 'zh-CN' : 'en-US')
const number = (value: number) => new Intl.NumberFormat(dataLocale.value).format(value)
const money = (value: number) => formatChartCurrency(value, dataLocale.value)
const updated = computed(() => data.value ? new Date(data.value.updatedAt).toLocaleTimeString(dataLocale.value, { hour12: false, timeZone: 'Asia/Shanghai' }) : '—')
const registrationScope = ref('marketing')
const registrationDepartment = computed(() => data.value?.registrationDepartments?.find(item => item.id === registrationScope.value))
const recordTotalLabel = (id: ChartId) => chart(id)?.dataScope === 'self' ? text('本人合计', 'My total') : text('当前成员合计', 'Current members total')
const registrationScopeName = computed(() => chart('registrations')?.summaryDepartments.length ? registrationScope.value === 'marketing' ? text('统计部门', 'Reporting departments') : registrationDepartment.value?.name ?? '' : recordTotalLabel('registrations'))
const registrationSeries = computed(() => {
  if (!data.value?.registrations.length) return []
  if (registrationScope.value === 'marketing') return [
    { id: 'marketing', name: chart('registrations')?.summaryDepartments.length ? text('统计部门合计', 'Department summary total') : recordTotalLabel('registrations'), counts: data.value.registrations.map(item => item.count) },
    ...(data.value.registrationDepartments ?? []).map(item => ({ id: item.id, name: item.name, counts: item.counts })),
  ]
  const department = registrationDepartment.value
  return department ? [{ id: `total:${department.id}`, name: chart('registrations')?.summaryDepartments.includes(department.id as never) ? `${department.name}${text('合计', ' total')}` : `${department.name} · ${recordTotalLabel('registrations')}`, counts: department.counts }, ...(chart('registrations')?.summaryOnly ? [] : department.salespeople)] : []
})
// Aggregate and individuals are peer series, but the headline must count only once.
const registrationTotal = computed(() => registrationSeries.value[0]?.counts.reduce((sum, count) => sum + count, 0) ?? 0)
const receiptSeries = computed(() => data.value?.departmentReceipts ? [...(data.value.departmentReceipts.marketingCenter ? [data.value.departmentReceipts.marketingCenter] : []), ...data.value.departmentReceipts.departments] : [])
// Preserve each month's source index so all amount columns stay aligned after sorting.
const receiptRows = computed(() => (data.value?.departmentReceipts?.months ?? [])
  .map((month, index) => ({ month, index }))
  .sort((left, right) => right.month.localeCompare(left.month)))
const receiptTotal = computed(() => sumMoney(data.value?.departmentReceipts?.departments.flatMap(item => item.amounts) ?? []))
const salespersonReceiptRows = computed(() => (data.value?.receipts.months ?? []).map((month, index) => ({ month, index })).sort((a, b) => b.month.localeCompare(a.month)))
const departments = computed<Record<string, string>>(() => ({ sales1: text('业务一部', 'Sales I'), sales2: text('业务二部', 'Sales II'), sales3: text('业务三部', 'Sales III'), sales4: text('业务四部', 'Sales IV') }))
const selectedDepartmentId = ref('sales1')
const departmentMom = ref(false), salespersonMom = ref(false)
const departmentDetailsOpen = ref(false), salespersonDetailsOpen = ref(true)
// Mode changes reveal details, while manual disclosure state remains independent.
watch(departmentMom, enabled => { if (enabled) departmentDetailsOpen.value = true })
watch(salespersonMom, enabled => { if (enabled) salespersonDetailsOpen.value = true })
const selectedDepartment = computed(() => data.value?.receipts.departments.find(department => department.id === selectedDepartmentId.value))
const salespeople = computed(() => selectedDepartment.value?.salespeople ?? [])
const salespersonSeries = computed(() => {
  const department = selectedDepartment.value
  if (!department) return []
  return [
    { id: `total:${department.id}`, name: `${department.name || departments.value[department.id] || department.id} · ${recordTotalLabel('salesperson_receipts')}`, amounts: department.amounts, previousAmount: department.previousAmount, breakdown: department.breakdown, previousBreakdown: department.previousBreakdown },
    ...department.salespeople,
  ]
})
const selectedDepartmentTotal = computed(() => sumMoney(selectedDepartment.value?.amounts ?? []))
const changesFor = (series: ReceiptSeries) => {
  const receipts = receiptSeries.value.includes(series) ? data.value?.departmentReceipts : data.value?.receipts
  return receiptChanges(series, receipts?.months ?? [], receipts?.previousMonth)
}
const changeTotalFor = (series: ReceiptSeries) => totalReceiptChange(changesFor(series))
const latestReceiptMonth = computed(() => data.value?.departmentReceipts?.months.at(-1) ?? '')
const latestMarketingChange = computed(() => {
  const receipts = data.value?.departmentReceipts
  if (!receipts?.departments.length) return undefined
  const total = receipts.marketingCenter ?? { id: 'marketing', amounts: receipts.months.map((_, index) => sumMoney(receipts.departments.map(dept => dept.amounts[index] ?? 0))), previousAmount: receipts.departments.every(dept => dept.previousAmount != null) ? sumMoney(receipts.departments.map(dept => dept.previousAmount!)) : null }
  return receiptChanges(total, receipts.months, receipts.previousMonth).at(-1)
})
const latestDepartmentChange = computed(() => selectedDepartment.value ? changesFor(selectedDepartment.value).at(-1) : undefined)
const momHint = computed(() => text('差额 = 本月 − 上月；比例 = 差额 ÷ 上月。1 月对比上年 12 月；本月为截至目前数据。', 'Change = this month − prior month; rate = change ÷ prior month. January compares with December; the current month is to date.'))

const taskNames = computed(() => ({ review: text('审核履约订单', 'Review fulfillment orders'), dispatch: text('同步 Shopify 发货', 'Sync Shopify fulfillment'), procurement: text('跟进采购付款与供应商发货', 'Follow up purchase payment and supplier shipment'), allocation: text('跟进配货与配货单审核', 'Follow up allocation and approval'), shipping: text('跟进仓库打包与出库', 'Follow up warehouse packing and outbound') }))
const queueStateLabel = (state?: DashboardQueueState) => state === 'forbidden' ? text('无权限', 'No access') : state === 'unavailable' ? text('加载失败', 'Load failed') : '—'
const cards = computed(() => ([
  { id: 'review', label: text('待审核', 'Pending review'), hint: text('履约订单待审核', 'Fulfillment orders awaiting review'), value: pending.value?.queues.review, icon: ClipboardCheck, color: 'review' },
  { id: 'dispatch', label: text('待履约', 'Pending fulfillment'), hint: text('已支付 · Shopify 待履约', 'Paid · Shopify fulfillment pending'), value: pending.value?.queues.dispatch, icon: Send, color: 'fulfillment' },
  { id: 'procurement', label: text('待采购', 'Pending procurement'), hint: text('采购未完成 / 已采购待发货', 'Purchase incomplete / supplier shipment pending'), value: pending.value?.queues.procurement, icon: ShoppingCart, color: 'procurement' },
  { id: 'allocation', label: text('待配货', 'Pending allocation'), hint: text('配货单未审核 · 未齐套 / 已齐套', 'Incomplete allocation / approval pending'), value: pending.value?.queues.allocation, icon: PackageCheck, color: 'allocation' },
  { id: 'shipping', label: text('待出库', 'Pending outbound'), hint: text('已配货 · 待打包出库', 'Allocated · packing / outbound pending'), value: pending.value?.queues.shipping, icon: Truck, color: 'shipping' },
] as const).map(card => ({ ...card,
  location: workbenchOrderLocation(defaultWorkbenchQueue(roleForQueue(card.id))),
  state: pending.value?.queueStates?.[card.id] ?? (typeof card.value === 'number' ? 'ready' : 'not_configured'),
  parts: pending.value?.queueBreakdown?.[card.id] ?? [],
})))
const pendingIncomplete = computed(() => !!pending.value && cards.value.some(card => card.state === 'not_configured' || card.state === 'unavailable'))

const exceptionRevision = ref(0)
let requestId = 0
const dateQuery = useDateRangeQuery(from, to, () => refreshChart('registrations'), () => ({ min: BUSINESS_START_DATE, max: localDate(today) }))
async function refresh(force = false) {
  dateQuery.cancel()
  if (!dateQuery.isValid()) return
  dateQuery.markApplied()
  if (force) exceptionRevision.value++
  busy.value = true
  error.value = ''
  const id = ++requestId
  const submitted = { from: from.value, to: to.value, year: year.value }
  try {
    const result = await getFopDashboard(submitted, undefined, counts => { if (id === requestId) pendingData.value = counts }, { force })
    if (id !== requestId) return
    if(result.analyticsUnavailable && data.value && appliedRange.value===`${submitted.from} — ${submitted.to}`)throw {statusCode:503,retryAfterMs:result.retryAfterMs}
    saveDashboardSnapshot(submitted,result)
    data.value = result
    retryAfterMs.value=result.retryAfterMs??(result.queryStale?10000:undefined)
    if(result.pendingUnavailable)pendingData.value=undefined
    // Cached results remain usable while the local query retries; this is not a page error.
    dashboardMode.value = result.localAnalytics ? 'local' : 'remote'
    if (!result.receipts.departments.some(department => department.id === selectedDepartmentId.value)) selectedDepartmentId.value = result.receipts.departments[0]?.id ?? 'sales1'
    if (registrationScope.value !== 'marketing' && !result.registrationDepartments?.some(department => department.id === registrationScope.value)) registrationScope.value = 'marketing'
    appliedRange.value = `${submitted.from} — ${submitted.to}`
    appliedYear.value = submitted.year
  } catch (cause) {
    if (id === requestId) { retryAfterMs.value=(cause as {retryAfterMs?:number})?.retryAfterMs??localQueryRetryDelay(cause);if(isWorkbenchScopeError(cause)){clearDashboardSnapshots();data.value=undefined;pendingData.value=undefined} error.value = fopAccessError(cause, zh.value) }
  } finally { if (id === requestId) busy.value = false }
}
type IndependentChart = keyof typeof chartRequests
async function refreshChart(kind: IndependentChart, force = false) {
  if (kind === 'registrations') { if (!dateQuery.isValid()) return; dateQuery.markApplied() }
  const id = ++chartRequests[kind], session = requestId
  chartBusy.value[kind] = true; chartErrors.value[kind] = ''
  const selectedYear = kind === 'salesperson_receipts' ? salespersonYear.value : year.value
  const submitted = kind === 'registrations' ? { from:from.value, to:to.value, year:currentYear }
    : { from:`${selectedYear}-01-01`, to:[`${selectedYear}-12-31`,localDate(today)].sort()[0]!, year:selectedYear }
  try {
    const result = await getFopDashboardCharts(submitted, { force })
    if (id !== chartRequests[kind] || session !== requestId || !data.value) return
    if (kind === 'registrations') {
      data.value.registrations = result.registrations
      data.value.registrationDepartments = result.registrationDepartments
      appliedRange.value = `${submitted.from} — ${submitted.to}`
    } else if (kind === 'department_receipts') { data.value.departmentReceipts = result.departmentReceipts; appliedYear.value = submitted.year }
    else data.value.receipts = result.receipts
  } catch (cause) {
    if (id === chartRequests[kind] && session === requestId) {
      chartErrors.value[kind] = fopAccessError(cause, zh.value)
      if (data.value) {
        if (kind === 'registrations') { data.value.registrations=[]; data.value.registrationDepartments=[] }
        else if (kind === 'department_receipts') data.value.departmentReceipts={currency:'USD',months:[],departments:[]}
        else data.value.receipts={currency:'USD',months:[],departments:[]}
      }
    }
  } finally { if (id === chartRequests[kind]) chartBusy.value[kind] = false }
}
const offSession = onSessionReset(() => { manualSyncRequested.value=false; dashboardMode.value = undefined; requestId++; for (const key of Object.keys(chartRequests) as IndependentChart[]) { chartRequests[key]++; chartBusy.value[key]=false; chartErrors.value[key]='' } data.value = undefined; pendingData.value = undefined; busy.value = false; error.value = ''; appliedRange.value = ''; registrationScope.value = 'marketing'; selectedDepartmentId.value = 'sales1' })
onBeforeUnmount(() => { stopPanelSnap?.(); requestId++; offSession() })
onMounted(() => {
  if (dashboardViewport.value && dashboardCards.value) stopPanelSnap = installDashboardPanelSnap(dashboardViewport.value, dashboardCards.value)
  void refresh()
})
const axisColor = computed(() => isDark.value ? '#94a3b8' : '#8793a7')
const gridColor = computed(() => isDark.value ? '#293241' : '#edf0f7')
// Use one aggregate color in every chart; detail colors retain their order across views.
const aggregateColor = '#94A5DD'
const detailColors = ['#64BDB1', '#E7B96C', '#E49AA5', '#A996D1', '#79B7D2', '#B3BF78']
const detailColor = (index: number) => detailColors[index % detailColors.length]!
const receiptColor = (id: string) => id === data.value?.departmentReceipts?.marketingCenter?.id
  ? aggregateColor
  : detailColor(Math.max(0, data.value?.departmentReceipts?.departments.findIndex(item => item.id === id) ?? 0))
const common = computed(() => ({
  animationDuration: 400,
  textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: axisColor.value },
  aria: { enabled: true },
  tooltip: { trigger: 'axis', renderMode: 'richText', backgroundColor: isDark.value ? '#1e293b' : '#ffffff', borderColor: gridColor.value, textStyle: { color: isDark.value ? '#e2e8f0' : '#334155' } },
}))
const registrationOption = computed(() => ({
  ...common.value,
  color: [aggregateColor, ...detailColors],
  legend: { type: 'scroll', top: 8, left: 12, right: 50, textStyle: { color: axisColor.value } },
  grid: { left: 42, right: 24, top: 65, bottom: 42 },
  toolbox: { right: 16, top: 35, feature: chart('registrations')?.canExport ? { saveAsImage: { title: text('下载图表', 'Save chart'), type: 'svg' } } : {} },
  xAxis: { type: 'category', boundaryGap: false, data: data.value?.registrations.map(item => item.date) ?? [], axisLabel: { formatter: (value: string) => value.slice(5), color: axisColor.value, hideOverlap: true }, axisLine: { lineStyle: { color: gridColor.value } }, axisTick: { show: false } },
  yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: gridColor.value, type: 'dashed' } }, axisLabel: { color: axisColor.value } },
  series: registrationSeries.value.map((item, index) => ({ name: item.name, type: 'line', smooth: true, symbol: 'circle', symbolSize: index === 0 ? 6 : 5, showSymbol: false, itemStyle: { color: index === 0 ? aggregateColor : detailColor(index - 1) }, lineStyle: { width: index === 0 ? 3 : 2 }, areaStyle: index === 0 ? { color: aggregateColor, opacity: 0.07 } : undefined, emphasis: { focus: 'series' }, data: item.counts })),
}))
// Keep the full history available while opening the viewport at the latest six months.
const receiptZoomRange = computed(() => {
  const monthCount = data.value?.receipts.months.length ?? 0
  return { startValue: Math.max(0, monthCount - 6), endValue: Math.max(0, monthCount - 1) }
})
const receiptBaseOption = computed(() => ({
  ...common.value,
  color: [aggregateColor, ...detailColors],
  grid: { left: 62, right: 20, top: 62, bottom: 80 },
  legend: { type: 'scroll', top: 4, left: 'center', textStyle: { color: axisColor.value }, itemWidth: 12, itemHeight: 9 },
  xAxis: { type: 'category', data: data.value?.receipts.months ?? [], axisLabel: { color: axisColor.value, hideOverlap: true }, axisTick: { show: false }, axisLine: { lineStyle: { color: gridColor.value } } },
  yAxis: { type: 'value', axisLabel: { color: axisColor.value, formatter: (value: number) => `${value / 1000}K` }, splitLine: { lineStyle: { color: gridColor.value } } },
  dataZoom: [{ ...receiptZoomRange.value, type: 'slider', bottom: 12, height: 22, borderColor: gridColor.value, fillerColor: 'rgba(148,165,221,.14)', dataBackground: { lineStyle: { color: '#c5cee9' }, areaStyle: { color: '#e7ebf6' } }, handleStyle: { color: aggregateColor, borderColor: aggregateColor }, moveHandleStyle: { color: aggregateColor }, selectedDataBackground: { lineStyle: { color: aggregateColor }, areaStyle: { color: '#c5cee9' } } }],
}))
function collectionsOption(series: ReceiptSeries[], compare: boolean, colors: string[], receipts?: FopDashboardData['receipts']) {
  const changes = series.map(changesFor)
  return {
    ...receiptBaseOption.value,
    xAxis: { ...receiptBaseOption.value.xAxis, data: receipts?.months ?? [] },
    dataZoom: receiptBaseOption.value.dataZoom.map(zoom => ({ ...zoom, startValue: Math.max(0, (receipts?.months.length ?? 0) - 6), endValue: Math.max(0, (receipts?.months.length ?? 0) - 1) })),
    tooltip: { ...common.value.tooltip, confine: true, ...(compare ? {
      formatter: (raw: unknown) => {
        const points = (Array.isArray(raw) ? raw : [raw]) as { seriesIndex: number; dataIndex: number }[]
        const month = receipts?.months[points[0]?.dataIndex ?? 0] ?? ''
        return [month + text(' · 较上月', ' · Month over month'), ...points.map(point => {
          const item = series[point.seriesIndex]
          const value = formatReceiptChange(changes[point.seriesIndex]?.[point.dataIndex], dataLocale.value)
          return `${item?.name || departments.value[item?.id ?? ''] || ''}: ${value.amount}  (${value.percent})`
        })].join('\n')
      },
    } : { valueFormatter: (value: unknown) => typeof value === 'number' ? money(value) : '—', formatter: (raw: unknown) => {
      const points = (Array.isArray(raw) ? raw : [raw]) as { seriesIndex: number; dataIndex: number }[]
      return [receipts?.months[points[0]?.dataIndex ?? 0] ?? '', ...points.flatMap(point => {
        const item = series[point.seriesIndex]; if (!item) return []
        return [`${item.name || departments.value[item.id] || item.id}: ${money(item.amounts[point.dataIndex] ?? 0)}`, receiptBreakdown(item, point.dataIndex)].filter(Boolean)
      })].join('\n')
    } }) },
    yAxis: { ...receiptBaseOption.value.yAxis },
    series: series.map((item, index) => ({
      id: item.id, name: item.name || departments.value[item.id] || item.id, type: 'bar', barMaxWidth: 22, barGap: '25%',
      itemStyle: { color: colors[index], borderRadius: compare ? 2 : [4, 4, 0, 0] }, emphasis: { focus: 'series' },
      ...(compare && index === 0 ? { markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: axisColor.value, width: 1, type: 'solid', opacity: 0.45 }, data: [{ yAxis: 0 }] } } : {}),
      data: compare ? changes[index]!.map(value => value.delta) : item.amounts,
    })),
  }
}
function receiptBreakdown(series?: ReceiptSeries, index?: number) {
  if (!series?.breakdown) return ''
  const amount = (values: number[]) => index === undefined ? sumMoney(values) : values[index] ?? 0
  return `${text('履约订单', 'Fulfillment')} ${money(amount(series.breakdown.fulfillment))} · ${text('全款备货', 'Full-payment stocking')} ${money(amount(series.breakdown.fullPaymentStock))}`
}
const marketingBreakdown = computed(() => {
  const receipts = data.value?.departmentReceipts
  if (!receipts || !receipts.departments.length && !receipts.marketingCenter) return ''
  if (receipts.marketingCenter?.breakdown) return receiptBreakdown(receipts.marketingCenter)
  if (!receipts.departments.every(department => department.breakdown)) return ''
  return receiptBreakdown({ id: 'marketing', amounts: [], breakdown: { fulfillment: receipts.departments.flatMap(department => department.breakdown!.fulfillment), fullPaymentStock: receipts.departments.flatMap(department => department.breakdown!.fullPaymentStock) } })
})
async function openReceipts(month: string, department?: string, ownerId?: string) {
  if (!canDetails('salesperson_receipts')) return
  const id = requestId
  try {
    const access = await refreshWorkbenchAccess()
    if (id !== requestId) return
    const role = access.roles[0]
    if (!role) { error.value = text('暂无可访问的岗位工作台。', 'No workbench is available.'); return }
    const [year, number] = month.split('-').map(Number)
    const last = new Date(Date.UTC(year!, number!, 0)).getUTCDate()
    const from = `${month}-01`, monthEnd = `${month}-${String(last).padStart(2, '0')}`, today = localDate(new Date())
    const to = monthEnd < today ? monthEnd : today
    if (from > to) return
    await router.push({ name: 'RoleWorkbenchReceipts', params: { role }, query: { from, to, warehouse: 'ALL', chartId: 'salesperson_receipts', ...(department ? { department } : {}), ...(ownerId ? { ownerId } : {}) } })
  } catch (cause) { if (id === requestId) { data.value = undefined; pendingData.value = undefined; error.value = fopAccessError(cause, zh.value) } }
}
function selectReceipt(event: ChartClick, employees: boolean) {
  if (!employees || !canDetails('salesperson_receipts')) return
  if (event.dataIndex === undefined || event.seriesId === undefined || (employees ? salespersonMom.value : departmentMom.value)) return
  const month = data.value?.receipts.months[event.dataIndex]
  const series = (employees ? salespersonSeries.value : receiptSeries.value).find(item => item.id === event.seriesId)
  if (month && series) void openReceipts(month, employees ? selectedDepartmentId.value : series.id === data.value?.departmentReceipts?.marketingCenter?.id ? undefined : series.id, employees && !series.id.startsWith('total:') ? series.id : undefined)
}
const receiptOption = computed(() => collectionsOption(receiptSeries.value, departmentMom.value, receiptSeries.value.map(item => receiptColor(item.id)), data.value?.departmentReceipts))
const salespersonOption = computed(() => collectionsOption(salespersonSeries.value, salespersonMom.value, salespersonSeries.value.map((_, index) => index === 0 ? aggregateColor : detailColor(index - 1)), data.value?.receipts))
</script>

<template>
  <AppLayout>
    <main class="app-page fop-dashboard" :aria-busy="busy">
      <div class="dashboard-fixed">
      <header class="dashboard-heading">
        <h1>Dashboard <span class="overview-badge">{{ text('业务概览', 'BUSINESS OVERVIEW') }}</span></h1>
        <div v-if="dashboardMode !== 'remote'" class="dashboard-actions">
          <div class="dashboard-update" aria-live="polite">
            <span>{{ text('数据更新', 'Data updated') }} {{ updated }} · UTC+8</span>
          <span v-if="manualSyncNotice" role="status">{{ manualSyncNotice }}</span>
          </div>
          <button type="button" class="btn btn-secondary workbench-refresh dashboard-refresh" :disabled="busy" :aria-busy="busy || syncActions.syncing.value" :title="text('刷新本地数据并请求FOP增量同步', 'Refresh local data and request FOP incremental sync')" @click="manualRefresh">
            <RefreshCw :size="14" :class="{ spinning: busy || syncActions.syncing.value }" aria-hidden="true" />{{ text('刷新', 'Refresh') }}
          </button>
        </div>
        <FopDataAccessNotice v-else class="dashboard-access-notice" :busy="busy" @recheck="refresh(true)" />
      </header>
      <section ref="dashboardCards" class="summary-grid" :aria-label="text('履约概览', 'Fulfillment overview')">
        <article v-for="card in cards" :key="card.id" class="summary-card hz-fulfillment-card" :class="card.color" :data-fulfillment="card.id" :aria-label="card.label">
          <component :is="card.state === 'ready' ? RouterLink : 'div'" v-bind="card.state === 'ready' ? { to: card.location, 'aria-label': text(`查看${card.label}清单`, `View ${card.label} orders`) } : {}" class="card-content">
            <div class="card-top"><span>{{ card.label }}</span><component :is="card.icon" :size="21" :stroke-width="1.6" class="hz-card-icon" /></div>
            <strong>{{ card.value === undefined ? '—' : card.state !== 'ready' ? queueStateLabel(card.state) : number(card.value ?? 0) }}</strong><p v-if="card.parts.length <= 1">{{ card.hint }}</p>
          </component>
          <div v-if="card.parts.length > 1" class="card-queues">
            <component :is="part.state === 'ready' ? RouterLink : 'span'" v-for="part in card.parts" :key="part.queue" v-bind="part.state === 'ready' ? { to: workbenchOrderLocation(part.queue) } : {}">
              {{ queueNames[part.queue][zh ? 0 : 1] }} {{ part.state === 'ready' ? number(part.count ?? 0) : queueStateLabel(part.state) }}
            </component>
          </div>
          <span class="hz-card-decoration" aria-hidden="true" />
        </article>
      </section>
      </div>

      <section ref="dashboardViewport" class="dashboard-scroll" data-page-scroll-target tabindex="0" :aria-label="text('Dashboard 数据面板', 'Dashboard data panels')">
      <p v-if="data?.analyticsUnavailable" class="dashboard-footnote" role="alert">{{ text('统计图表加载失败，待办统计以各卡片显示为准。', 'Analytics failed to load. Pending counts are shown on each card.') }}</p>
      <p v-if="error" class="error-message" role="alert">{{ error }}</p>
      <WorkCalendar data-dashboard-panel class="dashboard-calendar" />

      <div class="insights-grid">
        <section v-if="!data?.localAnalytics && visible('registrations')" data-dashboard-panel class="dashboard-panel registration-panel">
          <div class="panel-top statistics-heading"><h2><Users :size="17" />{{ text('每日注册会员统计', 'Daily registrations') }}</h2><div class="statistics-filters">
            <label class="year-filter">{{ text('统计维度', 'Dimension') }}<select v-model="registrationScope" :disabled="chartBusy.registrations" :aria-label="text('注册统计维度', 'Registration dimension')"><option value="marketing">{{ text('营销中心', 'Sales & Marketing') }}</option><option v-for="department in data?.registrationDepartments" :key="department.id" :value="department.id">{{ uiText(department.name) }}</option></select></label>
          </div></div>
          <form class="date-filter" @submit.prevent="refreshChart('registrations',true)">
            <label><span>{{ text('开始日期', 'Start date') }}</span><input v-model="from" type="date" required :min="BUSINESS_START_DATE" :max="to || localDate(today)" :aria-label="text('开始日期', 'Start date')" /></label><span class="date-dash">—</span>
            <label><span>{{ text('结束日期', 'End date') }}</span><input v-model="to" type="date" required :min="from" :max="localDate(today)" :aria-label="text('结束日期', 'End date')" /></label>
            <button class="query-button" :disabled="chartBusy.registrations" type="submit">{{ text('查询', 'Apply') }}</button>
          </form>

          <div class="chart-summary"><strong>{{ registrationSeries.length ? number(registrationTotal) : '—' }}</strong><span>{{ registrationScopeName }} · {{ text('区间新增会员', 'new members in range') }}</span><small>{{ appliedRange }}</small></div>
          <div class="registration-chart"><p v-if="!registrationSeries.length" class="empty-message">{{ data?.registrations.length ? text('所选维度暂无注册数据', 'No registration data for this dimension') : text('暂无可查看的注册统计', 'No registration statistics available') }}</p><EChart v-else :can-export="chart('registrations')?.canExport === true" :option="registrationOption" :label="text('每日注册会员趋势图', 'Daily registration trend')" /></div>
          <div v-if="registrationSeries.length" class="data-details registration-data-list">
            <div class="registration-list-heading"><h3>{{ text('注册会员数据清单', 'Registration data') }}</h3></div>
            <div class="table-scroll"><table><thead><tr><th>{{ text('统计对象', 'Department / salesperson') }}</th><th>{{ text('区间合计', 'Period total') }}</th><th v-for="item in data?.registrations" :key="item.date">{{ item.date.slice(5) }}</th></tr></thead><tbody><tr v-for="series in registrationSeries" :key="series.id" :class="{ 'aggregate-cell': series === registrationSeries[0] }"><td>{{ series.name }}</td><td>{{ number(series.counts.reduce((sum, count) => sum + count, 0)) }}</td><td v-for="(item, index) in data?.registrations" :key="item.date">{{ number(series.counts[index] ?? 0) }}</td></tr></tbody><TableTotals><th scope="row">{{ text('合计', 'Total') }}</th><td>{{ number(registrationTotal) }}</td><td v-for="(item, index) in data?.registrations" :key="item.date">{{ number(registrationSeries[0]?.counts[index] ?? 0) }}</td></TableTotals></table></div>
          </div>
        <p v-if="chartErrors.registrations" role="alert">{{ chartErrors.registrations }}</p></section>

        <div class="activity-column">
          <section data-dashboard-panel class="dashboard-panel task-panel">
            <div class="panel-top"><h2><Clock3 :size="17" />{{ text('履约待办', 'Fulfillment Tasks') }}</h2><span class="subtle-label">{{ text('按优先级处理', 'PRIORITY QUEUE') }}</span></div>
            <div class="activity-list">
              <component :is="task.state === 'ready' && task.parts.length <= 1 ? RouterLink : 'div'" v-for="task in cards" :key="task.id" v-bind="task.state === 'ready' && task.parts.length <= 1 ? { to: workbenchOrderLocation(task.id) } : {}" class="task-row">
                <span class="task-icon"><component :is="task.icon" :size="20" /></span><div><p class="row-heading">{{ taskNames[task.id] }}</p><p class="row-description">{{ task.state === 'ready' ? `${number(task.value ?? 0)} ${text('单待处理', 'orders pending')}` : queueStateLabel(task.state) }}</p>
                  <div v-if="task.parts.length > 1" class="task-queues">
                    <RouterLink v-for="part in task.parts.filter(part => part.state === 'ready')" :key="part.queue" :to="workbenchOrderLocation(part.queue)">{{ queueNames[part.queue][zh ? 0 : 1] }} {{ number(part.count ?? 0) }}</RouterLink>
                  </div>
                </div><span v-if="task.state === 'ready' && (task.value ?? 0) > 0" class="priority" :class="task.id === 'allocation' ? 'normal' : 'high'">{{ task.id === 'allocation' ? text('常规', 'Normal') : text('优先', 'Priority') }}</span>
              </component>
              <p v-if="pendingIncomplete" class="empty-message">{{ text('待办统计尚不完整，请查看上方卡片状态。', 'Pending counts are incomplete. Check the cards above.') }}</p>
            </div>
            <footer>{{ text('点击任务查看对应清单', 'Select a task to view its list.') }}</footer>
          </section>
          <DashboardExceptions data-dashboard-panel v-if="!error || data" :key="exceptionRevision" :force-refresh="exceptionRevision > 0" />
        </div>
      </div>

      <section v-if="!data?.localAnalytics && visible('department_receipts')" data-dashboard-panel class="dashboard-panel receipts-panel">
        <div class="panel-top receipts-heading statistics-heading"><div><h2><Wallet :size="17" />{{ text('部门月度回款分析', 'Monthly collections by department') }}</h2></div><div class="statistics-filters"><label class="year-filter">{{ text('年份', 'Year') }}<select v-model.number="year" :aria-label="text('回款年份', 'Collections year')" :disabled="chartBusy.department_receipts" @change="refreshChart('department_receipts')"><option v-for="item in years" :key="item" :value="item">{{ item }}</option></select></label><label class="mom-filter"><input v-model="departmentMom" type="checkbox" :aria-label='uiText("部门回款上月环比")'>{{ text('上月环比', 'Month-over-month') }}</label></div></div>
        <div v-if="departmentMom" class="receipt-summary mom-summary"><span>{{ latestReceiptMonth }} · {{ text('营销中心较上月', 'Sales & Marketing change') }}</span><ReceiptChangeValue :value="latestMarketingChange" /><small>{{ momHint }}</small></div>
        <div v-else class="receipt-summary"><span>{{ appliedYear }} {{ text('年部门回款合计', 'department collections total') }}</span><strong>{{ data?.departmentReceipts.departments.length ? money(receiptTotal) : '—' }}</strong><small>{{ marketingBreakdown }}{{ marketingBreakdown ? ' · ' : '' }}{{ text('近 6 个月，可向左查看历史。', 'Latest 6 months; scroll left for history.') }}</small></div>
        <div class="receipts-chart"><p v-if="!data?.departmentReceipts.departments.length" class="empty-message">{{ text('暂无可查看的回款统计', 'No collections statistics available') }}</p><EChart v-else :option="receiptOption" :can-export="chart('department_receipts')?.canExport === true" :label="text('各部门月度回款对比柱状图', 'Monthly collections by department')" /></div>
        <details :open="departmentDetailsOpen" class="data-details" @toggle="departmentDetailsOpen = ($event.target as HTMLDetailsElement).open"><summary>{{ departmentMom ? text('部门环比明细 · 差额 / 比例', 'Department changes · Amount / Rate') : text('查看回款明细数据', 'View collections data') }}</summary><div class="table-scroll"><table class="receipt-table" :style="{ minWidth: `${160 + receiptSeries.length * 132}px` }"><colgroup><col class="receipt-month-column"><col v-for="item in receiptSeries" :key="item.id"></colgroup><thead><tr><th>{{ text('月份', 'Month') }}</th><th v-for="dept in receiptSeries" :key="dept.id" :class="{ 'aggregate-cell': dept.id === data?.departmentReceipts.marketingCenter?.id }">{{ uiText(dept.name || departments[dept.id] || dept.id) }}</th></tr></thead><tbody><tr v-for="{ month, index } in receiptRows" :key="month"><td>{{ month }}</td><td v-for="dept in receiptSeries" :key="dept.id" :class="{ 'aggregate-cell': dept.id === data?.departmentReceipts.marketingCenter?.id }"><ReceiptChangeValue v-if="departmentMom" :value="changesFor(dept)[index]" /><span v-else class="receipt-amount" :title="receiptBreakdown(dept, index)">{{ money(dept.amounts[index] ?? 0) }}</span></td></tr></tbody><TableTotals><th scope="row">{{ departmentMom ? text('差额合计（可比月份）', 'Total change (comparable months)') : text('合计（所选年份）', 'Total (selected year)') }}</th><td v-for="dept in receiptSeries" :key="dept.id"><ReceiptChangeValue v-if="departmentMom" :value="changeTotalFor(dept)" /><span v-else class="receipt-amount">{{ money(sumMoney(dept.amounts)) }}</span></td></TableTotals></table></div></details><p class="mom-note" :class="{ 'mom-note-hidden': !departmentMom }" :aria-hidden="!departmentMom">{{ text('缺少上月数据不参与比较；上月为零且本月非零时，不计算增长率。', 'Missing baselines are excluded; nonzero changes from zero have no growth rate.') }}</p>
      <p v-if="chartErrors.department_receipts" role="alert">{{ chartErrors.department_receipts }}</p></section>
      <section v-if="!data?.localAnalytics && visible('salesperson_receipts')" data-dashboard-panel class="dashboard-panel receipts-panel salesperson-panel">
        <div class="panel-top receipts-heading statistics-heading">
          <div><h2><Users :size="17" />{{ text('业务员月度回款分析', 'Monthly collections by salesperson') }}</h2></div>
          <div class="statistics-filters"><label class="year-filter">{{ text('年份', 'Year') }}<select v-model.number="salespersonYear" :aria-label='uiText("业务员回款年份")' :disabled="chartBusy.salesperson_receipts" @change="refreshChart('salesperson_receipts')"><option v-for="item in years" :key="item" :value="item">{{ item }}</option></select></label><label class="year-filter">{{ text('部门', 'Department') }}<select v-model="selectedDepartmentId" :disabled="chartBusy.salesperson_receipts || !data?.receipts.departments.length" :aria-label="text('业务员回款部门', 'Salesperson collections department')"><option v-for="department in data?.receipts.departments" :key="department.id" :value="department.id">{{ uiText(department.name || departments[department.id] || department.id) }}</option></select></label><label class="mom-filter"><input v-model="salespersonMom" type="checkbox" :aria-label='uiText("业务员回款上月环比")'>{{ text('上月环比', 'Month-over-month') }}</label></div>
        </div>
        <div v-if="salespersonMom" class="receipt-summary mom-summary"><span>{{ latestReceiptMonth }} · {{ uiText(selectedDepartment?.name || '') }} · {{ text('较上月', 'Change from prior month') }}</span><ReceiptChangeValue :value="latestDepartmentChange" /><small>{{ momHint }}</small></div>
        <div v-else class="receipt-summary"><span>{{ uiText(selectedDepartment?.name || text('所选部门', 'Selected department')) }} · {{ text('所选年份回款合计', 'selected year total') }}</span><strong>{{ selectedDepartment ? money(selectedDepartmentTotal) : '—' }}</strong><small>{{ receiptBreakdown(selectedDepartment) }}</small></div>
        <div class="receipts-chart"><EChart v-if="salespersonSeries.length" :option="salespersonOption" :can-export="chart('salesperson_receipts')?.canExport === true" :label="text('业务员月度回款对比柱状图', 'Monthly collections comparison by salesperson')" @select="event => selectReceipt(event, true)" /><p v-else class="empty-message">{{ selectedDepartment ? text('该部门在所选年份暂无业务员回款数据', 'No salesperson collections for this department and year') : text('暂无可查看的业务员回款统计', 'No salesperson collections statistics available') }}</p></div>
        <p v-if="selectedDepartment && !salespeople.length" class="detail-empty-note">{{ text('该部门在所选年份暂无业务员回款数据', 'No salesperson collections for this department and year') }}</p>
        <details v-if="salespersonSeries.length" :open="salespersonDetailsOpen" class="data-details" @toggle="salespersonDetailsOpen = ($event.target as HTMLDetailsElement).open"><summary>{{ salespersonMom ? text('部门与业务员环比明细 · 差额 / 比例', 'Department and salesperson changes · Amount / Rate') : text('部门与业务员回款明细', 'Department and salesperson collections data') }}</summary><div class="table-scroll"><table class="receipt-table" :style="{ minWidth: `${160 + salespersonSeries.length * 132}px` }"><colgroup><col class="receipt-month-column"><col v-for="item in salespersonSeries" :key="item.id"></colgroup><thead><tr><th>{{ text('月份', 'Month') }}</th><th v-for="(person, personIndex) in salespersonSeries" :key="person.id" :class="{ 'aggregate-cell': personIndex === 0 }">{{ person.name }}</th></tr></thead><tbody><tr v-for="{ month, index } in salespersonReceiptRows" :key="month"><td>{{ month }}</td><td v-for="(person, personIndex) in salespersonSeries" :key="person.id" :class="{ 'aggregate-cell': personIndex === 0 }"><ReceiptChangeValue v-if="salespersonMom" :value="changesFor(person)[index]" /><button v-else :disabled="!canDetails('salesperson_receipts')" class="receipt-amount receipt-link" :title="receiptBreakdown(person, index)" @click="openReceipts(month, selectedDepartmentId, personIndex === 0 ? undefined : person.id)">{{ money(person.amounts[index] ?? 0) }}</button></td></tr></tbody><TableTotals><th scope="row">{{ salespersonMom ? text('差额合计（可比月份）', 'Total change (comparable months)') : text('合计（所选年份）', 'Total (selected year)') }}</th><td v-for="person in salespersonSeries" :key="person.id"><ReceiptChangeValue v-if="salespersonMom" :value="changeTotalFor(person)" /><span v-else class="receipt-amount">{{ money(sumMoney(person.amounts)) }}</span></td></TableTotals></table></div></details><p class="mom-note" :class="{ 'mom-note-hidden': !salespersonMom }" :aria-hidden="!salespersonMom">{{ text('缺少上月数据不参与比较；上月为零且本月非零时，不计算增长率。', 'Missing baselines are excluded; nonzero changes from zero have no growth rate.') }}</p>
      <p v-if="chartErrors.salesperson_receipts" role="alert">{{ chartErrors.salesperson_receipts }}</p></section>
      <template v-if="data?.localAnalytics">
        <LocalDashboardAnalytics data-dashboard-panel v-if="visible('registrations')" chart-id="registrations" :title='uiText("客户注册统计")' :available-window="data?.registrationWindow" />
        <LocalDashboardAnalytics data-dashboard-panel v-if="visible('department_receipts')" chart-id="department_receipts" :title='uiText("部门业绩分析")' />
        <LocalDashboardAnalytics data-dashboard-panel v-if="visible('salesperson_receipts')" chart-id="salesperson_receipts" :title='uiText("明细业绩分析")' />
        <LocalDashboardAnalytics data-dashboard-panel v-if="visible('customer_orders')" chart-id="customer_orders" :title='uiText("客户订单分析")' />
        <LocalDashboardAnalytics data-dashboard-panel v-if="visible('order_volume')" chart-id="order_volume" :title='uiText("订单量分析")' />
      </template>
      <template v-if="!data?.localAnalytics && data?.analyticsConfigured === false">
        <template v-for="panel in [
          { id: 'customer_orders' as const, title: text('客户订单分析', 'Customer order analysis') },
          { id: 'order_volume' as const, title: text('订单量分析', 'Order volume analysis') },
        ]" :key="panel.id">
          <section v-if="visible(panel.id)" data-dashboard-panel class="dashboard-panel receipts-panel" :data-analytics-empty="panel.id">
            <header class="panel-top"><h2>{{ panel.title }}</h2></header>
            <div class="receipts-chart"><p class="empty-message">{{ text('暂无可展示的数据', 'No data available') }}</p></div>
          </section>
        </template>
      </template>
      <template v-if="!data?.localAnalytics && data?.analyticsConfigured !== false">
        <OrderVolumeAnalysis data-dashboard-panel v-if="visible('customer_orders')" customer />
        <OrderVolumeAnalysis data-dashboard-panel v-if="visible('order_volume')" />
      </template>
      <p v-else-if="!data?.localAnalytics" class="dashboard-footnote">{{ text('日期筛选用于注册趋势，年份筛选用于回款分析。', 'Dates filter registrations; year filters collections.') }}</p>
      <FreightAnalysis data-dashboard-panel v-if="visible('freight')" />
      </section>
    </main>
  </AppLayout>
</template>

<style scoped>
.receipt-link { cursor: pointer; text-decoration: underline; text-underline-offset: 3px; color: inherit; }
.receipt-link:hover { color:var(--color-link); }
.mom-filter{display:flex;align-items:center;gap:7px;font-size:11px;color:#7b89a0;white-space:nowrap;cursor:pointer}.mom-filter input{width:14px;height:14px;accent-color:#94a5dd}.mom-summary :deep(.receipt-change){flex-direction:row;align-items:center;gap:10px}.mom-summary :deep(.change-amount){font-size:23px;font-weight:700}.mom-summary :deep(.change-percent){font-size:11px}.mom-summary small{max-width:550px;line-height:1.7}.mom-note{padding:0 20px 14px;font-size:10px;color:#8793a7;line-height:1.7}

.registration-list-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; }
.registration-list-heading h3 { font-size: 12px; font-weight: 600; color: var(--color-text); }
.aggregate-cell { color: var(--aggregate-text); background: var(--aggregate-surface); font-weight: 650; }
.aggregate-cell > td:first-child, th.aggregate-cell { box-shadow: inset 3px 0 0 var(--aggregate-color); }
.chart-summary strong, .receipt-summary strong { color: var(--aggregate-text); font-variant-numeric: tabular-nums; }
.chart-summary strong::before, .receipt-summary strong::before { content: ''; display: inline-block; width: 8px; height: 8px; margin-right: 9px; border-radius: 50%; background: var(--aggregate-color); vertical-align: middle; }
.detail-empty-note { padding: 0 20px 14px; font-size: 11px; color: var(--color-text-muted, #8290a5); }
.statistics-heading { flex-wrap: wrap; }
.statistics-heading h2 { flex-shrink: 0; }
.statistics-filters { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 10px; margin-left: auto; }
.fop-dashboard { --aggregate-color: v-bind(aggregateColor); --aggregate-text: var(--color-summary-text); --aggregate-surface: var(--color-summary-surface); --dashboard-inline-padding: 16px; color: var(--color-text); display: flex; flex-direction: column; height: 100%; min-height: 0; padding: 0; overflow: hidden; }
.dashboard-fixed { flex: none; padding: 12px var(--dashboard-inline-padding) 0; overflow: hidden; scrollbar-gutter: stable; }
.dashboard-scroll { flex: 1; min-height: 0; padding: 0 var(--dashboard-inline-padding) 28px; overflow-x: hidden; overflow-y: auto; overscroll-behavior-y: contain; scrollbar-gutter: stable; }
.dashboard-calendar { margin-bottom: 20px; }
@media (min-width: 640px) { .fop-dashboard { --dashboard-inline-padding: 24px; } }
@media (min-width: 1024px) { .fop-dashboard { --dashboard-inline-padding: 32px; } }
.dashboard-heading { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px 24px; min-height: 36px; margin-bottom: 12px; }
.dashboard-heading h1 { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 0; font-size: 24px; line-height: 1.3; font-weight: 750; letter-spacing: -.025em; }
.overview-badge { border: 1px solid var(--color-selection-border); color: var(--color-link); background: var(--color-selection-surface); border-radius: 5px; padding: 3px 7px; font-size: 11px; line-height: 16px; letter-spacing: .02em; font-weight: 600; white-space: nowrap; }
.dashboard-actions { display: flex; align-items: center; gap: 10px; margin-left: auto; }
.dashboard-update { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px 12px; color: var(--color-text-secondary); font-size: 11px; line-height: 18px; text-align: right; font-variant-numeric: tabular-nums; }
.dashboard-update span { white-space: nowrap; }
.dashboard-refresh { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 30px; padding: 5px 10px; font-size: 12px; line-height: 18px; flex-shrink: 0; }
.dashboard-refresh .spinning { animation: dashboard-refresh-spin 1s linear infinite; }
.dashboard-access-notice { margin: 0 0 0 auto; padding: 0; border: 0; background: transparent; gap: 14px; color: var(--color-text-secondary); }
.dashboard-access-notice :deep(div) { text-align: right; font-size: 11px; }
.dashboard-access-notice :deep(button) { min-height: 30px; padding: 5px 10px; border: 1px solid var(--color-selection-border); border-radius: 6px; color: var(--color-link); background: var(--color-selection-surface); }
@keyframes dashboard-refresh-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .dashboard-refresh .spinning { animation: none; } }
@media (max-width: 900px) { .dashboard-update { flex-direction: column; gap: 0; } }
.heading-description { color: #8490a3; font-size: 12px; margin-top: 5px; line-height: 1.6; }
.query-button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; border-radius: 6px; padding: 9px 13px; font-size: 12px; font-weight: 600; white-space: nowrap; }

button:disabled { opacity: .5; cursor: wait; }
.summary-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; }

.exception-row:hover, .task-row:hover { background: #5873d408; }
.summary-card { display: block; padding: 20px 18px 18px; min-height: 160px; }
.card-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 15px; font-weight: 600; }.card-top svg { opacity: .85; }
.summary-card strong { display: block; font-size: 33px; line-height: 1.2; margin: 10px 0 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
.card-content { display: block; color: inherit; }.card-queues { display: flex; flex-wrap: wrap; gap: 5px 10px; margin-top: 0; font-size: 11px; line-height: 1.65; position: relative; z-index: 1; }.card-queues a { color: inherit; text-decoration: none; }.card-queues > * + * { position: relative; padding-left: 11px; }.card-queues > * + *::before { content: ""; position: absolute; left: 0; top: 50%; width: 1px; height: 10px; transform: translateY(-50%); background: #ffffff4d; border-radius: 1px; }.card-queues a:hover { opacity: .8; }.card-queues span { opacity: .8; }.card-content:focus-visible, .card-queues a:focus-visible { outline: 2px solid white; outline-offset: 3px; border-radius: 3px; }
.task-queues { display: flex; flex-wrap: wrap; gap: 6px 12px; margin-top: 6px; font-size: 11px; }.task-queues a { color: var(--color-link); text-decoration: underline; text-underline-offset: 3px; }
.summary-card p { font-size: 11px; line-height: 1.65; margin: 0; opacity: .95; }
.card-content[href]::after { content: ''; position: absolute; inset: 0; }

.insights-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; align-items: stretch; }.dashboard-panel { min-width: 0; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 8px; box-shadow: 0 2px 6px #27395004; overflow: hidden; }.panel-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 19px 20px; border-bottom: 1px solid var(--color-border); }.panel-top h2 { display: flex; align-items: center; gap: 8px; color: var(--color-link); font-size: 13px; font-weight: 650; }.subtle-label { font-size: 9px; color: #97a1b1; letter-spacing: .04em; }.date-filter { display: flex; align-items: end; gap: 8px; padding: 18px 20px 0; flex-wrap: wrap; }.date-filter label > span { display: block; font-size: 10px; color: #8a95a7; margin-bottom: 5px; }.date-filter input, .year-filter select { color: inherit; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 5px; padding: 7px 9px; font-size: 11px; }.date-dash { padding-bottom: 7px; color: #b7c0ce; }.query-button { color:var(--color-on-primary); background: var(--color-primary); padding: 8px 16px; }.chart-summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; padding: 20px 22px 0; }.chart-summary strong { font-size: 28px; font-weight: 700; letter-spacing: -.04em; }.chart-summary span { font-size: 11px; color: #8490a3; }.chart-summary small { margin-left: auto; font-size: 10px; color: #9aa4b4; }.registration-chart { height: 285px; padding: 0 10px; }.activity-column { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; order: -1; }.activity-column > .dashboard-panel { height: 560px; display: flex; flex-direction: column; }.activity-column .panel-top, .activity-column footer { flex: 0 0 auto; }.activity-column .activity-list { flex: 1; min-height: 0; max-height: none; }.activity-column .empty-message:only-child { height: 100%; display: grid; place-content: center; margin: 0; }.activity-list { padding: 0 20px; max-height: 260px; overflow-y: auto; }.exception-row, .task-row { display: flex; align-items: center; gap: 10px; padding: 15px 0; border-bottom: 1px solid var(--color-border); }.exception-row:last-child, .task-row:last-child { border-bottom: 0; }.exception-row > div, .task-row > div { flex: 1; min-width: 0; }.row-heading { font-size: 11px; font-weight: 600; }.row-heading span { display: block; color: #8d98a9; font-weight: 400; font-size: 10px; margin-top: 3px; }.row-description { color: #8b95a6; font-size: 10px; margin-top: 5px; }.status-dot { width: 6px; height: 6px; border-radius: 50%; background: #f2a24c; flex-shrink: 0; }.age-badge { padding: 3px 7px; font-size: 10px; color: #d68b2e; background: #fff7e8; border-radius: 4px; }.count-badge { font-size: 10px; color: #e1a041; background: #fff5e4; border-radius: 4px; padding: 2px 6px; }.dashboard-panel footer { border-top: 1px solid var(--color-border); padding: 10px 20px; font-size: 9px; color: #9aa4b4; }.task-time { color: #8c97a9; font-size: 11px; width: 42px; font-variant-numeric: tabular-nums; }.priority { font-size: 9px; padding: 3px 7px; border-radius: 4px; }.priority.high { color: #e48858; background: #fff2ea; }.priority.normal { color: #7c8caa; background: #eff3fa; }
.activity-column > .task-panel { height: auto; min-height: 560px; }
.task-panel .activity-list { display: flex; flex-direction: column; overflow: visible; }
.task-panel .task-row { flex: 1 0 auto; min-height: 88px; padding: 16px 0; gap: 14px; }
.task-panel .row-heading { font-size: 13px; line-height: 1.6; }
.task-panel .row-description { font-size: 12px; margin-top: 6px; color: var(--color-text-secondary); }
.task-icon { display: grid; place-items: center; width: 36px; height: 36px; flex: 0 0 36px; border-radius: 10px; color: var(--color-link); background: var(--color-selection-surface); }
.task-row:focus-visible { outline: 2px solid var(--color-selection-border); outline-offset: -2px; border-radius: 6px; }
.receipts-panel { margin-top: 20px; }.receipts-heading > div > p { color: #9aa4b4; font-size: 10px; margin-top: 6px; }.year-filter { display: flex; align-items: center; gap: 8px; font-size: 11px; color: #8d98a9; }.receipt-summary { display: flex; align-items: baseline; flex-wrap: wrap; gap: 12px; padding: 18px 20px 10px; }.receipt-summary > span { color: #8a95a6; font-size: 11px; }.receipt-summary strong { font-size: 23px; font-weight: 700; letter-spacing: -.03em; }.receipt-summary small { margin-left: auto; font-size: 10px; color: #98a3b3; }.receipts-chart { height: 355px; padding: 10px 15px 0; }.dashboard-footnote { font-size: 10px; color: #98a3b3; margin-top: 16px; line-height: 1.8; }.data-details { padding: 10px 20px; font-size: 10px; color: #8290a5; border-top: 1px solid var(--color-border); }.data-details summary { cursor: pointer; }.table-scroll { max-height: 240px; overflow: auto; margin-top: 8px; }table { width: 100%; border-collapse: collapse; white-space: nowrap; }th, td { padding: 8px; text-align: right; border-bottom: 1px solid var(--color-border); }th:first-child, td:first-child { text-align: left; }.error-message { color: #dc2626; padding: 12px; background: #fef2f2; border-radius: 6px; margin-bottom: 16px; font-size: 12px; }.empty-message { padding: 30px; text-align: center; color: #8a95a6; font-size: 12px; }
.dark .age-badge, .dark .count-badge, .dark .priority.high { background: #352b22; }.dark .priority.normal { background: #263145; }
@media (max-width: 1280px) { .summary-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }.subtle-label { display: none; } }
@media (max-width: 1024px) { .summary-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }.insights-grid { grid-template-columns: 1fr; }.activity-column { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.exception-row:hover, .task-row:hover { background: #5873d408; }
.summary-card { display: block; transition: transform .15s, filter .15s; padding: 18px 17px 16px; }.card-top { font-size: 14px; } }
@media (max-width: 640px) { .dashboard-heading { gap: 10px; }.dashboard-heading h1 { font-size: 22px; }.dashboard-actions, .dashboard-access-notice { width: 100%; }.dashboard-update { margin-right: auto; text-align: left; }.heading-description { max-width: 240px; }.summary-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }.activity-column { grid-template-columns: 1fr; }.panel-top { padding: 16px; }.date-filter { padding: 14px 14px 0; gap: 5px; }.date-filter input { padding: 7px 4px; max-width: 128px; }.query-button { padding: 8px; }.chart-summary small { width: 100%; margin: 0; }.receipt-summary small { width: 100%; margin: 0; }.receipts-chart { padding: 0; height: 355px; }.registration-chart { padding: 0; }.receipts-heading { align-items: flex-start; } }

@media (max-width: 640px) {
  .summary-card { min-height: 124px; padding: 12px; }
  .summary-card strong { font-size: 26px; margin: 6px 0; }
  .card-top { font-size: 13px; }
}

/* Amount and MoM views share one layout; only their values change. */
.receipts-panel .receipt-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: 35px 34px;
  align-items: center;
  gap: 8px 12px;
}
.receipts-panel .receipt-summary > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.receipts-panel .receipt-summary small { grid-column: 1 / -1; width: 100%; margin: 0; max-width: none; line-height: 17px; }
.receipts-panel .receipt-summary :deep(.receipt-change) { justify-self: end; }
.receipts-panel .table-scroll { scrollbar-gutter: stable; }
.receipt-table { table-layout: fixed; font-variant-numeric: tabular-nums; }
.receipt-month-column { width: 160px; }
.receipt-table th, .receipt-table td { overflow: hidden; text-overflow: ellipsis; vertical-align: middle; }
.receipt-table thead tr { height: 36px; }
.receipt-table tbody tr, .receipt-table :deep(tfoot tr) { height: 56px; }
.receipt-table .receipt-amount, .receipt-table :deep(.receipt-change) { height: 36px; line-height: 15px; vertical-align: middle; }
.receipt-table .receipt-amount { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.receipt-table :deep(.receipt-change) { max-width: 100%; }
.receipt-table :deep(.change-amount), .receipt-table :deep(.change-percent) { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mom-note-hidden { visibility: hidden; }
@media (max-width: 640px) {
  .receipts-panel .receipt-summary { grid-template-columns: minmax(0, 1fr); grid-template-rows: 20px 35px 68px; }
  .receipts-panel .receipt-summary :deep(.receipt-change) { justify-self: start; }
}

/* Keep dark rules scoped to their component; :global(.dark) alone drops the child selector. */
.dark .dashboard-panel { box-shadow: 0 8px 24px #00000014; }
.dark .panel-top { background: var(--color-surface-muted); }
.dark .panel-top h2 { color: var(--color-chart-heading); }
.dark .dashboard-panel footer a { color: var(--color-chart-link); }
.dark .data-details, .dark .year-filter, .dark .mom-filter, .dark .chart-summary span, .dark .receipt-summary > span, .dark .receipt-summary small, .dark .row-description, .dark .row-heading span, .dark .task-time, .dark .date-filter label > span { color: var(--color-chart-muted); }
.dark .chart-summary small, .dark .receipts-heading > div > p, .dark .dashboard-panel footer, .dark .mom-note { color: #94a6bf; }
.dark .data-details th { color: #bac9de; }
.dark .aggregate-cell { color: var(--color-summary-text); }
.dark .age-badge, .dark .count-badge { color: #edc78a; background: #3c3223; }
.dark .priority.high { color: #eeb18d; background: #3c2e28; }
.dark .priority.normal { color: #b3c3dd; background: #26344b; }
.dark .error-message { color: #f0a4b2; background: #3b2530; }
</style>
