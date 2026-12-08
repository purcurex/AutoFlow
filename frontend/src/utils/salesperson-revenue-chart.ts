import { departmentChartColor } from '@/utils/department-chart-colors'
import { employeeColor } from './employee-chart-colors'
import { uiText } from '@/i18n/ui-text'
import type { EChartsCoreOption } from 'echarts/core'
import type { AnalyticsRow,TrendTarget,ChartLayout } from '@/api/local-dashboard-analytics'
import { formatChartCurrency, formatKnownCurrency } from './currency'

type Column = { kind: 'department' | 'person'; label: string; departmentName: string; rows: AnalyticsRow[] } | null
const departmentOrder = ['业务一部', '业务二部', '业务三部', '业务四部']
export function compareBusinessDepartments(a: string, b: string) {
  const rank = (name: string) => { const index = departmentOrder.findIndex(value=>value===name||uiText(value)===name); return index < 0 ? 99 : index }
  return rank(a) - rank(b) || a.localeCompare(b, 'zh-CN')
}
const usd = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? formatChartCurrency(value) : '—'

/** Customer-owner departments can differ from order-owner departments. Use the matching backend subtotal. */
export function salespersonRows(rows: AnalyticsRow[]): AnalyticsRow[] {
  const dimension = rows.some(row => row.dimension === 'person_department') ? 'person_department' : 'department'
  return rows.filter(row => row.dimension === 'person' || row.dimension === dimension)
    .map(row => row.dimension === 'person_department' ? { ...row, dimension: 'department' } : row)
}

export type SalespersonMetric = 'amount' | 'registrations' | 'orders' | 'quantity'
/** Shared person view: layout only; values and matching subtotals come from scoped backend aggregates. */
export function salespersonGroupedChart(input: AnalyticsRow[], metric: SalespersonMetric, labels: {amount?:string;count?:string;extraTooltip?:(row:AnalyticsRow)=>string} = {}): { option: EChartsCoreOption; minWidth: number; targets: (TrendTarget|null)[] } {
  const rows = salespersonRows(input), registration = metric === 'registrations', monetary = metric === 'amount'
  const amountLabel=labels.amount??uiText('订单金额'),countLabel=labels.count??uiText('订单量')
  const metricLabel = registration ? uiText('注册客户数') : metric === 'orders' ? uiText('订单数') : uiText('商品件数')
  const valueOf = (row: AnalyticsRow | undefined) => !row || row.layoutPlaceholder ? null : registration ? row.registrationCount ?? row.orderCount : monetary ? row.amount : metric === 'quantity' ? row.quantity : row.orderCount
  const departments = rows.filter(row => row.dimension === 'department')
  const people = rows.filter(row => row.dimension === 'person')
  const currencies = [...new Set(departments.map(row => row.currency).filter((value): value is string => !!value))].sort()
  const departmentIds = [...new Set(departments.map(row => row.id))].sort((a, b) => {
    const name = (id: string) => departments.find(row => row.id === id)!.label
    return compareBusinessDepartments(name(a), name(b)) || a.localeCompare(b)
  })
  // A single authorized salesperson stays close to their subtotal on wide screens.
  // Wider empty separators distinguish departments without stretching the within-group gap.
  const compactPersonal = new Set(people.map(row => row.id)).size === 1 && departmentIds.length > 1
  const groupGap = compactPersonal ? 4 : 1
  const columns: Column[] = []
  for (const id of departmentIds) {
    const totals = departments.filter(row => row.id === id), departmentName = uiText(totals[0]!.label)
    if (columns.length) columns.push(...Array<null>(groupGap).fill(null))
    columns.push({ kind: 'department', label: departmentName, departmentName, rows: totals })
    const members = people.filter(row => (row.departmentId ?? 'unknown') === id)
    const personIds = [...new Set(members.map(row => row.id))].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))
    for (const personId of personIds) {
      const personal = members.filter(row => row.id === personId)
      columns.push({ kind: 'person', label: personal[0]!.englishName?.trim() || (personId === 'unknown' ? uiText('未绑定业务员') : '—'), departmentName, rows: personal })
    }
  }
  const usdOnly = monetary && currencies.length === 1 && currencies[0] === 'USD'
  const option: EChartsCoreOption = {
    tooltip: { trigger: 'axis', renderMode: 'richText', ...(usdOnly ? { valueFormatter: usd } : {}), formatter: (raw: unknown) => {
      const points = (Array.isArray(raw) ? raw : [raw]) as { dataIndex?: number; seriesIndex: number; value: number | null }[]
      const column = points[0]?.dataIndex === undefined ? null : columns[points[0].dataIndex]
      if (!column || column.rows.every(row=>row.layoutPlaceholder)) return ''
      const name = !registration && !monetary ? column.rows[0]?.label : column.label === '—' ? uiText('未设置英文名') : column.label
      const revenue=monetary&&column.rows.some(row=>row.fullStockAmount!==undefined)
      const heading=revenue?[`${column.kind==='department'?column.departmentName:name}：${column.rows.map(row=>formatKnownCurrency(row.amount==null?null:Number(row.amount),row.currency)).join(' / ')}`]:[column.departmentName,column.kind==='department'?uiText('部门汇总'):`${uiText("业务员：")}${name}`]
      return [...heading,
        ...points.map(point => {
          const row = column.rows.find(row => !monetary || row.currency === currencies[point.seriesIndex])
          if (monetary) return `${amountLabel}${currencies.length > 1 ? `（${currencies[point.seriesIndex]}）` : ''}：${formatKnownCurrency(row?.fulfillmentAmount===undefined?point.value:row.fulfillmentAmount===null?null:Number(row.fulfillmentAmount), currencies[point.seriesIndex])}${row?.fullStockAmount!==undefined?`${uiText("\n备货金额：")}${formatKnownCurrency(row.fullStockAmount===null?null:Number(row.fullStockAmount),currencies[point.seriesIndex])}`:''}
${countLabel}：${row?.orderCount?.toLocaleString('zh-CN') ?? '—'}${uiText(" 笔")}${row&&labels.extraTooltip?`\n${labels.extraTooltip(row)}`:''}`
          const count = `${metricLabel}：${point.value == null ? '—' : point.value.toLocaleString('zh-CN')}`
          return metric === 'quantity' ? `${uiText("订单数：")}${row?.orderCount?.toLocaleString('zh-CN') ?? '—'}
${count}` : count
        })].join('\n')
    } },
    legend: { show: monetary && currencies.length > 1 },
    grid: { left: 80, right: 24, top: 34, bottom: 22, containLabel: false },
    xAxis: { type: 'category', data: columns.map(column => column?.label ?? ''), axisTick: { show: false }, axisLabel: { interval: 0, rotate: 0, lineHeight: 18, fontSize: 12 } },
    yAxis: { type: 'value', ...(!monetary ? { minInterval: 1 } : {}), ...(usdOnly ? { axisLabel: { formatter: usd } } : {}) },
    series: (monetary ? currencies : [metric]).map(code => ({ name: !monetary ? metricLabel : currencies.length === 1 ? amountLabel : `${amountLabel}（${code}）`, type: 'bar', barWidth: 24, barMaxWidth: 24,
      ...(monetary && code === 'USD' ? { tooltip: { valueFormatter: usd } } : {}),
      data: columns.map(column => {
        const row = column?.rows.find(row => !monetary || row.currency === code)
        const value = valueOf(row)
        return !column || value == null ? null : { value: Number(value), itemStyle: { color: column.kind === 'department' ? departmentChartColor(column.departmentName) : employeeColor(row?.trendColorIndex??[...new Set(people.filter(p=>p.departmentId===row?.departmentId).map(p=>p.id))].sort((a,b)=>a.localeCompare(b,'en')).indexOf(row!.id)), borderRadius: [4, 4, 0, 0] } }
      }),
    })),
  }
  // Preserve all authorized members; the responsive renderer fits labels without horizontal scrolling.
  return { option, targets:columns.map(c=>c&&c.rows[0]&&!c.rows[0].layoutPlaceholder&&c.rows[0].id!=='unknown'?{dimension:c.kind,id:c.rows[0].id,name:c.label}:null), minWidth: Math.max(600, (columns.length - Math.max(0, departmentIds.length - 1) * (groupGap - 1)) * 85) }
}

/** Fixed, authorized slots. Missing selected-period values are blank, never invented zeros. */
export function stableSalespersonRows(rows:AnalyticsRow[],layout?:ChartLayout):AnalyticsRow[]{
 if(!layout)return rows
 const result=rows.map(row=>{const person=layout.people.find(p=>row.dimension==='person'&&p.id===row.id);return person?{...row,trendColorIndex:person.trendColorIndex}:row})
 for(const d of layout.departments)if(!result.some(r=>r.dimension==='department'&&r.id===d.id))result.push({dimension:'department',id:d.id,label:d.name,currency:'USD',orderCount:0,amount:null,quantity:null,layoutPlaceholder:true})
 for(const p of layout.people)if(!result.some(r=>r.dimension==='person'&&r.id===p.id))result.push({dimension:'person',id:p.id,trendColorIndex:p.trendColorIndex,label:p.name??p.englishName??'—',englishName:p.englishName,departmentId:p.departmentId,currency:'USD',orderCount:0,amount:null,quantity:null,layoutPlaceholder:true})
 return result
}
