<script setup lang="ts">
import DepartmentColorLegend from '@/components/charts/DepartmentColorLegend.vue'
import { departmentChartColor } from '@/utils/department-chart-colors'
import { employeeIdentityColor } from '@/utils/employee-chart-colors'

import { customerRevenueTrend } from '@/utils/customer-revenue-trend'
import { orderVolumeDailyTrend } from '@/utils/order-volume-daily-trend'
import { orderVolumeTrend } from '@/utils/order-volume-trend'
import { registrationPersonTrend } from '@/utils/registration-person-trend'
import { salespersonMonthlyTrend } from '@/utils/salesperson-monthly-trend'
import { customerMonthlyTrend } from '@/utils/customer-monthly-trend'
import { warehouseMonthlyTrend } from '@/utils/warehouse-monthly-trend'
import { departmentMonthlyTrend } from '@/utils/department-monthly-trend'
import { uiText } from '@/i18n/ui-text'
import { localQueryRetryDelay } from '@/api/fop-access'
import { analyticsDateRange, analyticsTrendRange, initialAnalyticsRange, type AnalyticsDateShortcut } from '@/utils/analytics-date-default'
import { comparisonAxis } from '@/utils/chart-axis'
import { registrationAxis, registrationReferences, mergeRegistrationReferences } from '@/utils/registration-axis'
import ChartUpdateStatus from '@/components/charts/ChartUpdateStatus.vue'
import { peekAnalyticsQuery, analyticsIsStale } from '@/utils/analytics-cache'
import { isWorkbenchScopeError } from '@/api/workbench-dashboard'
import { useChartQuerySchedule } from '@/composables/useChartQuerySchedule'
import { useChartPreferences, preferenceChoice, preferenceDate, preferenceId } from '@/composables/useChartPreferences'
import { warehouseName } from '@/utils/warehouse'
import ComparisonSummary from './ComparisonSummary.vue'
import { comparisonChart, comparisonDates, periodDates, type ComparisonMode } from '@/utils/analytics-comparison'
import { BUSINESS_START_DATE } from '@/utils/business-years'
import { useAnalyticsRefresh } from '@/composables/useAnalyticsRefresh'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import EChart, { type ChartClick } from './EChart.vue'
import AnalyticsTrendDialog from './AnalyticsTrendDialog.vue'
import CustomerContributionDialog from './CustomerContributionDialog.vue'
import type { TrendTarget, ContributionTarget } from '@/api/local-dashboard-analytics'
import type { TrendMetric } from '@/utils/dashboard-trend'
import { getLocalDashboardAnalytics, type AnalyticsRow, type LocalAnalyticsQuery, type LocalChartId, type LocalAnalyticsResult } from '@/api/local-dashboard-analytics'
import { localDate } from '@/api/fop-dashboard'
import { onSessionReset } from '@/utils/session'
import { useWorkbenchAccess } from '@/composables/useWorkbenchAccess'
import { useDateRangeQuery, validDateRange } from '@/composables/useDateRangeQuery'
import { formatChartCurrency, formatKnownCurrency } from '@/utils/currency'
import { compareBusinessDepartments, salespersonGroupedChart, salespersonRows, stableSalespersonRows } from '@/utils/salesperson-revenue-chart'
const props=defineProps<{chartId:LocalChartId;title:string;workbench?:boolean;revision?:number;availableWindow?:{from:string;to:string;asOf:string}}>()
const { access }=useWorkbenchAccess()
const today=ref(localDate(new Date()))
const availableEnd=computed(()=>props.chartId==='registrations'&&props.availableWindow? [today.value,props.availableWindow.to].sort()[0]! : today.value)
const availableStart=computed(()=>[BUSINESS_START_DATE,props.chartId==='registrations'?props.availableWindow?.from??'':''].sort().at(-1)!)
const defaultRange=()=>['registrations','department_receipts'].includes(props.chartId)?{...analyticsDateRange(today.value,'last6months',{min:availableStart.value,max:availableEnd.value}),shortcut:'last6months' as const}:initialAnalyticsRange(today.value,{min:availableStart.value,max:availableEnd.value})
const departmentSummaries=['department_receipts','salesperson_receipts','order_volume'].includes(props.chartId)
const initialRange=defaultRange()
const from=ref(initialRange.from),to=ref(initialRange.to),department=ref(!departmentSummaries&&!access.value?.isAdmin&&access.value?.businessRole==='salesperson'?access.value.businessDepartment?.id??'':''),warehouse=ref('')
const comparison=ref<''|ComparisonMode>(''),comparisonAnchor=ref(availableEnd.value)
const comparisonRange=computed(()=>comparison.value?comparisonDates(comparison.value,comparisonAnchor.value,availableEnd.value):undefined)
const displayFrom=computed({get:()=>comparisonRange.value?.from??from.value,set:(value:string)=>{const end=displayTo.value;comparison.value='';from.value=value;to.value=end}})
const displayTo=computed({get:()=>comparisonRange.value?.to??to.value,set:(value:string)=>{const start=displayFrom.value;comparison.value='';from.value=start;to.value=value}})
function chooseComparison(){
 if(comparison.value){const dates=periodDates(comparison.value,comparisonAnchor.value,availableEnd.value);from.value=dates.from<availableStart.value?availableStart.value:dates.from;to.value=dates.to}
 filterQuery.schedule()
}
type DateShortcut=AnalyticsDateShortcut
const receiptShortcut=ref<DateShortcut|''>(initialRange.shortcut)
function quickReceiptRange(shortcut:DateShortcut='current',view=dimension.value){
 return (view==='month'&&props.chartId!=='order_volume'?analyticsTrendRange:analyticsDateRange)(today.value,shortcut,{min:availableStart.value,max:availableEnd.value})
}
function chooseReceiptRange(shortcut:DateShortcut='current'){
 today.value=localDate(new Date())
 if(props.chartId==='order_volume'&&['current','previous','currentWeek','previousWeek'].includes(shortcut)){
  dimension.value='month'
  department.value=result.value?.departments.find(d=>d.name==='营销中心')?.id||department.value
  warehouse.value=''
 }
 const range=quickReceiptRange(shortcut)
 if(range.from>range.to)return
 receiptShortcut.value=shortcut
 // An unchanged applied range needs no query; refresh remains available separately.
 if(!busy.value&&!error.value&&receiptRangeSelected(shortcut)&&appliedQuery?.from===range.from&&appliedQuery.to===range.to&&appliedQuery.departmentId===(departmentRevenue.value?undefined:department.value||undefined)&&appliedQuery.warehouseCode===(registration.value?undefined:warehouse.value||undefined)&&appliedQuery.entityType===(registration.value?undefined:entity.value)&&!appliedQuery.comparison)return
 comparison.value=''
 from.value=range.from;to.value=range.to
 void load()
}
function receiptRangeSelected(shortcut:DateShortcut='current'){
 const range=quickReceiptRange(shortcut)
 const selected=quickReceiptRange(receiptShortcut.value||'current')
 // At the business start, several shortcuts can share the same dates; highlight one.
 if(shortcut!==receiptShortcut.value&&range.from===selected.from&&range.to===selected.to)return false
 return !comparison.value&&from.value===range.from&&to.value===range.to
}
const entity=ref<'fulfillment'|'stock'>('fulfillment'),metric=ref('orders')
const filters=ref<Pick<LocalAnalyticsResult,'departments'|'warehouses'|'currencies'>>({departments:[],warehouses:[],currencies:[]})
const warehouseChoices=computed(()=>warehouse.value&&!filters.value.warehouses.some(w=>w.id===warehouse.value)?[...filters.value.warehouses,{id:warehouse.value,name:warehouseName(warehouse.value)}]:filters.value.warehouses)
// Summary choices come from the server grant; other charts retain personal department scope.
const departmentChoices=computed(()=>{
 const current=access.value
 if(current&&!current.isAdmin&&current.businessRole==='salesperson'&&!departmentSummaries)return filters.value.departments.filter(d=>d.id===current.businessDepartment?.id)
 return filters.value.departments
})
const initialDepartmentLabel=computed(()=>department.value&&access.value?.businessRole==='salesperson'?access.value.businessDepartment?.name??uiText('本部门'):uiText('正在加载筛选条件'))
const summaryOnly=ref(false)
const result=ref<LocalAnalyticsResult>(),busy=ref(false),error=ref(''),dimension=ref(props.chartId==='registrations'?'day':['salesperson_receipts','order_volume'].includes(props.chartId)?'person':props.chartId==='department_receipts'?'department':props.chartId==='customer_orders'?'customer':'month')
let generation=0
const registration=computed(()=>props.chartId==='registrations')
const monetary=computed(()=>['department_receipts','salesperson_receipts','customer_orders'].includes(props.chartId))
const departmentRevenue=computed(()=>props.chartId==='department_receipts')
const salespersonGrouping=computed(()=>dimension.value==='person'&&!summaryOnly.value)
const customerOrderTrend=computed(()=>dimension.value==='month'&&result.value&&appliedRange.value?customerMonthlyTrend(result.value,appliedRange.value):undefined)
const displayedTotals=computed(()=>salespersonGrouping.value?result.value?.departmentSummary??result.value:result.value)
const displayedComparison=computed(()=>result.value?.comparison?{...result.value.comparison,...salespersonGrouping.value&&result.value.comparison.departmentMetrics?{metrics:result.value.comparison.departmentMetrics}:{}}:undefined)
const groupedSalespeople=computed(()=>!result.value?.comparison?.available&&salespersonGrouping.value&&salespersonRows(result.value?.rows??[]).some(row=>row.dimension==='department'))
const salespersonChart=computed(()=>groupedSalespeople.value?salespersonGroupedChart(displayRows.value,monetary.value?'amount':registration.value?'registrations':metric.value==='quantity'?'quantity':'orders'):undefined)
const paymentDateWarning=computed(()=>{
 const missing=displayedTotals.value?.missingPaidAtBreakdown
 return [missing?.paid?`${uiText("已收款缺日期 ")}${missing.paid.toLocaleString('zh-CN')}${uiText(" 笔")}`:null,missing?.unknown?`${uiText("收款信息待核查 ")}${missing.unknown.toLocaleString('zh-CN')}${uiText(" 笔")}`:null].filter(Boolean).join('；')
})
const incomeTotals=computed(()=>(displayedTotals.value?.amountsByCurrency??[]).filter(total=>!monetary.value||total.currency==='USD'))
const usd=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?formatChartCurrency(value):'—'
const dimensions=computed(()=>{
 const monthly=[{id:'month',name:uiText(registration.value?'增长趋势':props.chartId==='order_volume'?'月度趋势':'业绩趋势')}]
 const departmentOptions=[{id:'department',name:uiText('业务部门')},...(departmentRevenue.value?[{id:'warehouse',name:uiText('仓库维度')}]:[])]
 if(summaryOnly.value)return [...departmentOptions,...(registration.value?[{id:'day',name:uiText('注册日期')}]:[]),...(props.chartId==='order_volume'?[{id:'warehouse',name:uiText('仓库')},{id:'country',name:uiText('国家')}]:[]),...monthly]
 if(departmentRevenue.value)return [...departmentOptions,...monthly]
 const people=[{id:'person',name:uiText('业务员')}]
 if(props.chartId==='salesperson_receipts')return [...people,...monthly]
 if(props.chartId==='customer_orders')return [{id:'customer',name:uiText('客户')},...people,...monthly]
 if(registration.value)return [{id:'day',name:uiText('注册日期')},...people,...monthly]
 return [...people,{id:'customer',name:uiText('客户')},{id:'warehouse',name:uiText('仓库')},{id:'country',name:uiText('国家')},...monthly]
})
// Migrate old department defaults once; subsequent explicit user choices stay remembered.
const preferences=useChartPreferences(`${props.workbench?'workbench':'dashboard'}:${props.chartId}${departmentRevenue.value?':department-default-v3':''}`,
 {from,to,department,warehouse,comparison,comparisonAnchor,receiptShortcut,entity,metric,dimension},
 {from:preferenceDate,to:preferenceDate,department:preferenceId,warehouse:preferenceId,comparison:preferenceChoice('','week','month'),comparisonAnchor:preferenceDate,receiptShortcut:preferenceChoice('','current','previous','last6months','currentWeek','previousWeek','last4weeks'),entity:preferenceChoice('fulfillment','stock'),metric:preferenceChoice('orders','quantity'),dimension:preferenceChoice(...new Set([...dimensions.value.map(d=>d.id),'department']))},
 (values,phase)=>{
  const limits={min:availableStart.value,max:availableEnd.value}
  if(departmentRevenue.value){values.warehouse='';values.department=''}
  if(phase==='restore'){
   if(values.comparison){
    if(validDateRange(values.comparisonAnchor,values.comparisonAnchor,limits)){
     const period=periodDates(values.comparison,values.comparisonAnchor,limits.max)
     values.from=period.from<limits.min?limits.min:period.from;values.to=period.to
    }else values.comparison=''
   }else if(values.receiptShortcut)Object.assign(values,quickReceiptRange(values.receiptShortcut,values.dimension))
   if(!validDateRange(values.from,values.to,limits)){
    const range=defaultRange();values.from=range.from;values.to=range.to;values.receiptShortcut=range.shortcut;values.comparison=''
   }
  }else{
   if(!validDateRange(values.from,values.to,limits))return null
   const shortcut=values.receiptShortcut?quickReceiptRange(values.receiptShortcut,values.dimension):undefined
   if(values.comparison||shortcut?.from!==values.from||shortcut?.to!==values.to)values.receiptShortcut=''
  }
  return values
 })
let retrySavedDepartment=preferences.restored&&!!department.value
const displayRows=computed(()=>stableSalespersonRows(result.value?.rows??[],result.value?.chartLayout).map(row=>({...row,label:['department','person_department','warehouse','country'].includes(row.dimension)?uiText(row.label):row.label,departmentName:row.departmentName?uiText(row.departmentName):row.departmentName,customerDepartmentName:row.customerDepartmentName?uiText(row.customerDepartmentName):row.customerDepartmentName})))
const trendGrain=computed(() => dimension.value==='month'&&['currentWeek','previousWeek','last4weeks'].includes(receiptShortcut.value)?'week':'month')
const dimensionRows=computed(()=>displayRows.value.filter(r=>r.dimension===(dimension.value==='month'?trendGrain.value:dimension.value)&&(!summaryOnly.value||!['person','customer','person_department'].includes(r.dimension))&&(!monetary.value||r.currency==='USD')))
const rows=computed<AnalyticsRow[]>(()=>{
 const values=dimensionRows.value
 if(dimension.value==='month'&&!result.value?.comparison&&appliedRange.value){
  const periods:string[]=[],date=new Date((trendGrain.value==='week'?appliedRange.value.from:appliedRange.value.from.slice(0,7)+'-01')+'T00:00:00Z')
  if(trendGrain.value==='week')date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+1)%7)
  while(date.toISOString().slice(0,10)<=appliedRange.value.to){periods.push(date.toISOString().slice(0,trendGrain.value==='week'?10:7));if(trendGrain.value==='week')date.setUTCDate(date.getUTCDate()+7);else date.setUTCMonth(date.getUTCMonth()+1)}
  return periods.map(id=>values.find(r=>r.id===id)??{dimension:trendGrain.value,id,label:id,currency:monetary.value?'USD':null,amount:'0',fulfillmentAmount:'0',fullStockAmount:'0',orderCount:0,registrationCount:0,quantity:'0'})
 }
 return groupedSalespeople.value||['day','month'].includes(dimension.value)?values:values.slice().sort((a,b)=>dimension.value==='department'?compareBusinessDepartments(a.label,b.label):monetary.value?Number(b.amount??0)-Number(a.amount??0):b.orderCount-a.orderCount).slice(0,20)
})
const categoriesTruncated=computed(()=>!groupedSalespeople.value&&!result.value?.comparison?.available&&rows.value.length<dimensionRows.value.length)
const comparisonPeople=computed(()=>!!result.value?.comparison?.available&&salespersonGrouping.value)
const missingWeeklyResult=computed(()=>departmentRevenue.value&&receiptShortcut.value==='last4weeks'&&(!Array.isArray(result.value?.departmentWeekly)||!Array.isArray(result.value?.warehouseWeekly)))
const hasData=computed(()=>!missingWeeklyResult.value&&(departmentRevenue.value&&dimension.value==='warehouse'&&Array.isArray(result.value?.warehouseMonthly)||!!result.value?.comparison?.available||(groupedSalespeople.value?salespersonRows(result.value?.rows??[]):rows.value).some(r=>!r.layoutPlaceholder&&(monetary.value?r.amount!==null:!registration.value&&metric.value==='quantity'?r.quantity!==null:true))))
const comparisonOption=computed(()=>result.value?comparisonChart({...result.value,rows:displayRows.value,comparison:result.value.comparison?{...result.value.comparison,previousData:result.value.comparison.previousData?{...result.value.comparison.previousData,rows:stableSalespersonRows(result.value.comparison.previousData.rows,result.value.chartLayout)}:null}:undefined},dimension.value,metric.value,monetary.value):undefined)
const registrationReference=ref<LocalAnalyticsResult>()
const baseOption=computed(()=>{
 const compared=comparisonOption.value
 if(compared){const {trendTargets:_targets,...chart}=compared;return chart}
 if(departmentRevenue.value&&['month','department'].includes(dimension.value)&&!result.value?.comparison&&result.value&&appliedRange.value){
  const monthly=departmentMonthlyTrend(result.value,appliedRange.value,dimension.value==='department'?'bar':'line',undefined,receiptShortcut.value==='last4weeks'?'week':'month')
  if(monthly)return monthly
 }
 if(departmentRevenue.value&&dimension.value==='warehouse'&&result.value&&appliedRange.value){
  const chart=warehouseMonthlyTrend(result.value,appliedRange.value,receiptShortcut.value==='last4weeks'?'week':'month');if(chart)return chart
 }
 if(registration.value&&dimension.value==='month'&&result.value&&appliedRange.value){
  const chart=registrationPersonTrend(result.value,appliedRange.value,trendGrain.value);if(chart)return chart
 }
 if(props.chartId==='customer_orders'&&dimension.value==='month'&&result.value&&appliedRange.value){
  const chart=customerRevenueTrend(result.value,appliedRange.value,trendGrain.value);if(chart)return chart
 }
 if(props.chartId==='order_volume'&&dimension.value==='month'&&result.value&&appliedRange.value){
  if(['current','previous','currentWeek','previousWeek'].includes(receiptShortcut.value)){const daily=orderVolumeDailyTrend(result.value,appliedRange.value,receiptShortcut.value==='current'||receiptShortcut.value==='previous',metric.value==='quantity');if(daily)return daily}
  const chart=orderVolumeTrend(result.value,appliedRange.value,trendGrain.value,!!appliedQuery?.warehouseCode,metric.value==='quantity');if(chart)return chart
 }
 if(props.chartId==='salesperson_receipts'&&dimension.value==='month'&&result.value&&appliedRange.value){
  if(!appliedQuery?.warehouseCode&&result.value.departments.find(d=>d.id===result.value?.selectedDepartmentId)?.name==='营销中心'){
   const warehouses=warehouseMonthlyTrend(result.value,appliedRange.value,trendGrain.value,true);if(warehouses)return warehouses
  }
  const chart=salespersonMonthlyTrend(result.value,appliedRange.value,trendGrain.value);if(chart)return chart
 }
 if(salespersonChart.value)return salespersonChart.value.option
 const ids=[...new Set(rows.value.map(r=>r.id))]
 const labels=ids.map(id=>rows.value.find(r=>r.id===id)!.label)
 const currencies=monetary.value?[...new Set(rows.value.map(r=>r.currency!))]:[registration.value?uiText('注册客户'):uiText('订单')]
 const usdOnly=monetary.value&&currencies.length===1&&currencies[0]==='USD'
 const moneyTooltip=monetary.value?{formatter:(raw:unknown)=>{
  const points=(Array.isArray(raw)?raw:[raw]) as {axisValueLabel?:string;name?:string;dataIndex?:number;seriesIndex:number;value:number|null}[]
  const first=points[0],heading=first?rows.value.find(r=>r.id===ids[first.dataIndex??-1]&&r.currency===currencies[first.seriesIndex]):undefined
  return [`${heading?.englishName||first?.axisValueLabel||first?.name||heading?.label||''}：${formatKnownCurrency(heading?.amount==null?first?.value??null:Number(heading.amount),heading?.currency??currencies[first?.seriesIndex??0])}`,...points.map(point=>{
   const code=currencies[point.seriesIndex]
   const row=rows.value.find(r=>r.id===ids[point.dataIndex??-1]&&r.currency===code)
   const count=props.chartId==='customer_orders'||props.chartId==='salesperson_receipts'&&['person','department'].includes(dimension.value)?`${uiText("\n订单量：")}${row?.orderCount?.toLocaleString('zh-CN')??'—'}${uiText(" 笔")}`:''
   return `${uiText(departmentRevenue.value&&dimension.value==='department'?"订单":"订单金额")}${currencies.length>1?`（${code}）`:''}：${formatKnownCurrency(row?.fulfillmentAmount===undefined?point.value:row.fulfillmentAmount===null?null:Number(row.fulfillmentAmount),code)}${departmentRevenue.value&&dimension.value==='department'?`\n${uiText("备货")}：`:uiText("\n备货金额：")}${formatKnownCurrency(row?.fullStockAmount==null?null:Number(row.fullStockAmount),code)}${count}`
  })].filter(Boolean).join('\n')
 }}:{}
 const customerTooltip=['customer_orders','order_volume'].includes(props.chartId)&&dimension.value==='customer'?{formatter:(raw:unknown)=>{
  const point=(Array.isArray(raw)?raw[0]:raw) as {dataIndex?:number}|undefined
  const row=point?.dataIndex===undefined?undefined:rows.value.find(r=>r.id===ids[point.dataIndex!])
  if(!row)return ''
  const lines=[...(monetary.value?[`${row.label}：${formatKnownCurrency(row.amount==null?null:Number(row.amount),row.currency)}`]:[]),...(props.chartId==='order_volume'?[`${uiText("客户：")}${row.label}`,`${uiText("业务部门：")}${row.customerDepartmentName?.trim()||'—'}`]:[]),`${uiText("业务员：")}${row.customerOwnerName?.trim()||uiText('未绑定业务员')}`,...(monetary.value?[`${uiText("订单金额：")}${formatKnownCurrency((row.fulfillmentAmount===undefined?row.amount:row.fulfillmentAmount)==null?null:Number(row.fulfillmentAmount??row.amount),row.currency)}`,`${uiText("备货金额：")}${formatKnownCurrency(row.fullStockAmount==null?null:Number(row.fullStockAmount),row.currency)}`]:[]),`${uiText("订单数：")}${row.orderCount.toLocaleString('zh-CN')}`]
  if(!monetary.value&&metric.value==='quantity')lines.push(`${uiText("商品件数：")}${row.quantity===null?'—':Number(row.quantity).toLocaleString('zh-CN')}`)
  return lines.join('\n')
 }}:{}
 return {tooltip:{trigger:'axis' as const,renderMode:'richText' as const,...(usdOnly?{valueFormatter:usd}:{}),...moneyTooltip,...customerTooltip},legend:{show:monetary.value&&!departmentRevenue.value&&props.chartId!=='customer_orders'},grid:{left:80,right:24,bottom:70,top:40,containLabel:false},
 xAxis:{type:'category' as const,data:labels,axisLabel:{formatter:(label:string)=>(registration.value&&dimension.value==='day'||dimension.value==='month'&&trendGrain.value==='week')&&/^\d{4}-\d{2}-\d{2}$/.test(label)?label.slice(5).replace('-','/'):label,rotate:labels.length>8?25:0,width:100,overflow:'truncate' as const}},
 yAxis:{type:'value' as const,minInterval:monetary.value?undefined:1,...(usdOnly?{axisLabel:{formatter:usd}}:{})},
 series:currencies.map(code=>({name:monetary.value?(currencies.length===1?uiText('收款业绩'):`${uiText("收款业绩（")}${code}）`):code,type:['day','month'].includes(dimension.value)?'line' as const:'bar' as const,smooth:true,barWidth:24,barMaxWidth:24,...(monetary.value&&code==='USD'?{tooltip:{valueFormatter:usd}}:{}),
 data:ids.map(id=>{const r=rows.value.find(r=>r.id===id&&(!monetary.value||r.currency===code));const value=r&&!r.layoutPlaceholder?(monetary.value?r.amount:registration.value?r.registrationCount??r.orderCount:metric.value==='quantity'?r.quantity:r.orderCount):null;return value===null?null:r?.dimension==='department'?{value:Number(value),itemStyle:{color:departmentChartColor(r.label)}}:r?.dimension==='person'?{value:Number(value),itemStyle:{color:employeeIdentityColor(r.id,r.trendColorIndex)}}:Number(value)})}))}
})
const option=computed(()=>{
 const chart=baseOption.value
 const fixed=!(props.chartId==='order_volume'&&dimension.value==='month'&&['current','previous','currentWeek','previousWeek'].includes(receiptShortcut.value))&&trendGrain.value!=='week'&&!result.value?.comparison?comparisonAxis(registration.value?registrationReference.value?.axisReference:result.value?.axisReference,appliedRange.value,dimension.value,monetary.value?'amount':registration.value?'registrations':metric.value==='quantity'?'quantity':'orders',monetary.value?'USD':undefined):undefined
 if(fixed)return {...chart,...registration.value?{grid:{left:65,right:25,bottom:70,top:40,containLabel:false}}:{},yAxis:{...(chart.yAxis as Record<string,unknown>),...fixed}} as typeof chart
 if(!registration.value||!registrationReference.value)return chart
 return {...chart,grid:{left:65,right:25,bottom:70,top:40,containLabel:false},
  yAxis:{...(chart.yAxis as Record<string,unknown>),...registrationAxis(registrationReference.value,dimension.value)}} as typeof chart
})
const selectedTrend=ref<{target:TrendTarget;query:LocalAnalyticsQuery}>()
const selectedContribution=ref<{target:ContributionTarget;query:LocalAnalyticsQuery}>()
const customerPersonView=computed(()=>props.chartId==='customer_orders'&&dimension.value==='person')
const trendMetric=computed<TrendMetric>(()=>monetary.value?'amount':registration.value?'registrations':metric.value==='quantity'?'quantity':'orders')
const trendMetricLabel=computed(()=>monetary.value?uiText('收款业绩'):registration.value?uiText('注册客户数'):metric.value==='quantity'?uiText('商品件数'):uiText('订单数'))
const trendTargets=computed<(TrendTarget|null)[]>(()=>{
 if(!['department','person','customer','country','warehouse'].includes(dimension.value))return []
 if(comparisonOption.value)return comparisonOption.value.trendTargets
 if(departmentRevenue.value&&dimension.value==='warehouse')return []
 if(salespersonChart.value)return salespersonChart.value.targets
 return [...new Set(rows.value.map(r=>r.id))].map(id=>{const row=rows.value.find(r=>r.id===id)!;return id==='unknown'?null:{dimension:dimension.value as TrendTarget['dimension'],id,name:row.englishName||row.label}})
})
const availableTrendTargets=computed(()=>trendTargets.value.filter((t):t is TrendTarget=>!!t))
const contributionTargets=computed(()=>availableTrendTargets.value.filter((t):t is ContributionTarget=>(t.dimension==='department'||t.dimension==='person')&&!!result.value?.customerContributionTargets?.some(a=>a.dimension===t.dimension&&a.id===t.id)))
watch(contributionTargets,targets=>{const active=selectedContribution.value?.target;if(active&&!targets.some(t=>t.dimension===active.dimension&&t.id===active.id))selectedContribution.value=undefined})
const detailTargets=computed(()=>customerPersonView.value?contributionTargets.value:availableTrendTargets.value)
const trendScope=computed(()=>[uiText(filters.value.departments.find(d=>d.id===department.value)?.name??initialDepartmentLabel.value),...(!registration.value?[warehouse.value?warehouseName(warehouse.value):uiText('全部仓库'),entity.value==='stock'?uiText('备货订单'):uiText('履约订单')]:[])].join(' · '))
function openTrend(target:TrendTarget|undefined,event?:ChartClick){
 if(!target||busy.value||!appliedQuery)return
 const period=comparisonOption.value&&result.value?.comparison?(event?.seriesIndex!==undefined&&event.seriesIndex%2===0?result.value.comparison.previous:result.value.comparison.current):undefined
 const query={...appliedQuery,comparison:undefined,...period?{from:period.from,to:period.to}:{}}
 if(customerPersonView.value){
  const allowed=contributionTargets.value.find(t=>t.id===target.id&&t.dimension===target.dimension)
  if(allowed)selectedContribution.value={target:allowed,query}
 }else selectedTrend.value={target,query}
}
function selectChart(event:ChartClick){if(event.dataIndex!==undefined)openTrend(trendTargets.value[event.dataIndex]??undefined,event)}
watch([dimension,metric,department,warehouse,from,to,entity,comparison],()=>{selectedTrend.value=undefined;selectedContribution.value=undefined})
const dateQuery=useDateRangeQuery(from,to,load,()=>({min:availableStart.value,max:availableEnd.value}))
let appliedQuery:LocalAnalyticsQuery|undefined
const appliedRange=ref<{from:string;to:string}>()
const filterQuery=useChartQuerySchedule(()=>load(),()=>{generation++;busy.value=true})
const chartRefresh=useAnalyticsRefresh(()=>load(false,true),()=>busy.value,true)
function applyResult(value:LocalAnalyticsResult,submitted:LocalAnalyticsQuery){
 filters.value=value
 const selected=[value.selectedDepartmentId,submitted.departmentId,value.defaultDepartmentId].find(id=>id&&departmentChoices.value.some(d=>d.id===id))??departmentChoices.value[0]?.id??''
 department.value=selected
 appliedQuery={...submitted,departmentId:departmentRevenue.value?undefined:selected||undefined}
 appliedRange.value={from:submitted.from,to:submitted.to}
 result.value={...value,rows:value.rows.map(r=>r.dimension==='warehouse'?{...r,label:warehouseName(r.label||r.id)}:r)}
 summaryOnly.value=value.summaryOnly
 if(!dimensions.value.some(d=>d.id===dimension.value))dimension.value=dimensions.value[0]!.id
}
async function load(force=false,automatic=false){
 filterQuery.cancel()
 if(!automatic){dateQuery.cancel();if(!dateQuery.isValid())return;dateQuery.markApplied()}
 selectedTrend.value=undefined;if(!automatic)selectedContribution.value=undefined
 const request=++generation;busy.value=true;error.value=''
 const canRetryDepartment=retrySavedDepartment;retrySavedDepartment=false
 let submitted=automatic&&appliedQuery?appliedQuery:{chartId:props.chartId,from:from.value,to:to.value,comparison:comparison.value||undefined,departmentId:departmentRevenue.value?undefined:department.value||undefined,warehouseCode:registration.value||departmentRevenue.value?undefined:warehouse.value||undefined,currency:monetary.value?'USD':undefined,entityType:registration.value?undefined:entity.value}
 const cached=peekAnalyticsQuery<LocalAnalyticsResult>(props.workbench?'/workbench/analytics/workbench':'/workbench/analytics/dashboard',submitted)
 const referenceQueries=registration.value?registrationReferences(submitted,departmentChoices.value):[]
 const endpoint=props.workbench?'/workbench/analytics/workbench':'/workbench/analytics/dashboard'
 const cachedReferences=referenceQueries.map(query=>peekAnalyticsQuery<LocalAnalyticsResult>(endpoint,query))
 if(cached&&(!registration.value||cachedReferences.every(Boolean))){
  if(registration.value)registrationReference.value=mergeRegistrationReferences(cachedReferences as LocalAnalyticsResult[])
  applyResult(cached,submitted)
 }
 try{
 const fetchResult=async()=>{
  const dataRequest=(async()=>{
   let data=await getLocalDashboardAnalytics(submitted,{force},props.workbench)
   const missingWeeks=(value:LocalAnalyticsResult)=>departmentRevenue.value&&receiptShortcut.value==='last4weeks'&&(!Array.isArray(value.departmentWeekly)||!Array.isArray(value.warehouseWeekly))
   if(missingWeeks(data)){
    if(!force)data=await getLocalDashboardAnalytics(submitted,{force:true},props.workbench)
    if(missingWeeks(data))throw new Error('Weekly response is unavailable')
   }
   if(departmentRevenue.value&&dimension.value==='warehouse'&&!Array.isArray(data.warehouseMonthly)){
    if(!force)data=await getLocalDashboardAnalytics(submitted,{force:true},props.workbench)
    if(!Array.isArray(data.warehouseMonthly))throw new Error('Warehouse monthly response is unavailable')
   }
   return data
  })()
  const references=referenceQueries.map(query=>query.departmentId===submitted.departmentId?dataRequest:getLocalDashboardAnalytics(query,{force},props.workbench))
  return Promise.all([dataRequest,Promise.all(references)] as const)
 }
 let response:Awaited<ReturnType<typeof fetchResult>>
 try{response=await fetchResult()}
 catch(cause){
  if(!canRetryDepartment||request!==generation||(cause as {response?:{status?:number}})?.response?.status!==403)throw cause
  // A remembered department is a preference, never a grant. Resolve the current server default once.
  submitted={...submitted,departmentId:undefined};department.value=''
  referenceQueries.splice(0,referenceQueries.length,...registration.value?[{...submitted}]:[])
  response=await fetchResult()
 }
 const [value,referenceValues]=response
 if(request!==generation)return
 if(registration.value)registrationReference.value=mergeRegistrationReferences(referenceValues)
 chartRefresh.updated(value);applyResult(value,submitted);if(analyticsIsStale(value))error.value=uiText('本地数据更新中，稍后自动重试。')}
 catch(e){if(request===generation){const delay=localQueryRetryDelay(e);if(delay)chartRefresh.failed(delay);if(isWorkbenchScopeError(e)){result.value=undefined;registrationReference.value=undefined;filters.value={departments:[],warehouses:[],currencies:[]};department.value='';appliedQuery=undefined;appliedRange.value=undefined;}const failure=e as {code?:string;response?:{data?:{code?:string}}};const code=failure?.code??failure?.response?.data?.code;error.value=code==='comparison_window_not_captured'?uiText('数据尚未覆盖所选对比周期，请选择较早周期。'):registration.value&&code==='local_analytics_capture_unavailable'?uiText('客户注册数据尚未完成本地采集，请稍后重试。'):registration.value&&code==='registration_window_not_captured'?uiText('所选创建日期尚未完整采集，请调整日期或补采。'):uiText('分析数据加载失败，请重试。')}}finally{if(request===generation)busy.value=false}
}
watch(dimension,value=>{
 if(value==='warehouse'&&departmentRevenue.value&&result.value&&!busy.value&&!Array.isArray(result.value.warehouseMonthly))void load(true)
})
const stop=onSessionReset(()=>{
 generation++;selectedTrend.value=undefined;selectedContribution.value=undefined;department.value='';warehouse.value=''
 result.value=undefined;registrationReference.value=undefined;filters.value={departments:[],warehouses:[],currencies:[]};appliedQuery=undefined;appliedRange.value=undefined
 today.value=localDate(new Date());const initial=defaultRange()
 from.value=initial.from;to.value=initial.to
 entity.value='fulfillment';metric.value='orders';comparison.value='';comparisonAnchor.value=availableEnd.value;receiptShortcut.value=initial.shortcut;summaryOnly.value=false
 dimension.value=registration.value?'day':['salesperson_receipts','order_volume'].includes(props.chartId)?'person':departmentRevenue.value?'department':'customer'
 dateQuery.markApplied();filterQuery.cancel();error.value='';busy.value=false
})
onBeforeUnmount(()=>{generation++;stop()})
// Apply the default only when entering monthly view; later manual date edits remain authoritative.
watch(dimension,(next,previous)=>{
 if(next!=='month'||previous==='month')return
 if(receiptShortcut.value){
  const prior=quickReceiptRange(receiptShortcut.value,previous)
  if(from.value===prior.from&&to.value===prior.to){chooseReceiptRange(receiptShortcut.value);return}
 }
 today.value=localDate(new Date())
 const halfYear=quickReceiptRange('last6months')
 const selected={from:displayFrom.value,to:displayTo.value}
 const limits={min:availableStart.value,max:availableEnd.value}
 if(validDateRange(selected.from,selected.to,limits)&&Date.parse(selected.to)-Date.parse(selected.from)>=Date.parse(halfYear.to)-Date.parse(halfYear.from)){
  if(comparison.value){comparison.value='';from.value=selected.from;to.value=selected.to;void load()}
  return
 }
 chooseReceiptRange('last6months')
})
watch(()=>[props.chartId,props.revision],()=>load(!!props.revision),{immediate:true})
watch(department,value=>{if(result.value?.personalDepartmentId&&value!==result.value.personalDepartmentId)warehouse.value=''}, {flush:'sync'})
</script>
<template>
<section class="local-analytics" :data-local-chart="chartId">
 <header><h2>{{ title }}</h2><ChartUpdateStatus :busy="busy" :as-of="result?.asOf" /></header>
 <p v-if="registration&&availableWindow" class="available-range">{{ uiText("可查询至") }} {{ availableEnd }} · UTC+8</p>
 <form @submit.prevent="load(true)">
  <div class="receipt-month-shortcuts" role="group" :aria-label="registration?uiText('注册日期快捷选择'):uiText('收款日期快捷选择')">
   <button type="button" :aria-pressed="receiptRangeSelected('last6months')" :disabled="quickReceiptRange('last6months').from>quickReceiptRange('last6months').to" @click="chooseReceiptRange('last6months')">{{ uiText("近半年") }}</button>
   <button v-if="!departmentRevenue" type="button" :aria-pressed="receiptRangeSelected()" :disabled="quickReceiptRange().from>quickReceiptRange().to" @click="chooseReceiptRange()">{{ uiText("本月") }}</button>
   <button v-if="!departmentRevenue" type="button" :aria-pressed="receiptRangeSelected('previous')" :disabled="quickReceiptRange('previous').from>quickReceiptRange('previous').to" @click="chooseReceiptRange('previous')">{{ uiText("上月") }}</button>
   <button v-if="departmentRevenue" type="button" :aria-pressed="receiptRangeSelected('last4weeks')" @click="chooseReceiptRange('last4weeks')">{{ uiText('近四周') }}</button>
   <template v-if="['salesperson_receipts','order_volume'].includes(chartId)">
    <button type="button" :aria-pressed="receiptRangeSelected('currentWeek')" :disabled="quickReceiptRange('currentWeek').from>quickReceiptRange('currentWeek').to" :title="uiText('每周六至周五，本周截至今天')" @click="chooseReceiptRange('currentWeek')">{{ uiText('本周') }}</button>
    <button type="button" :aria-pressed="receiptRangeSelected('previousWeek')" :disabled="quickReceiptRange('previousWeek').from>quickReceiptRange('previousWeek').to" :title="uiText('上一个完整周六至周五')" @click="chooseReceiptRange('previousWeek')">{{ uiText('上周') }}</button>
   </template>
  </div>
  <label>{{ registration?uiText('客户创建时间'):uiText('收款日期') }}<input v-model="displayFrom" type="date" required :min="comparisonRange?.from ?? availableStart" :max="displayTo"></label><span>—</span><input v-model="displayTo" :aria-label="registration?uiText('客户创建结束日期'):uiText('收款结束日期')" type="date" required :min="displayFrom" :max="availableEnd">
  <label v-if="!departmentRevenue">{{ uiText("业务部门") }}<select v-model="department" @change="filterQuery.schedule()" :aria-label='uiText("业务部门")' :disabled="busy||!departmentChoices.length"><option v-if="!departmentChoices.length" :value="department">{{ initialDepartmentLabel }}</option><option v-for="d in departmentChoices" :key="d.id" :value="d.id">{{ uiText(d.name) }}</option></select></label>
  <label v-if="!monetary&&!registration">{{ uiText("订单类型") }}<select v-model="entity" @change="filterQuery.schedule()" :aria-label='uiText("订单类型")'><option value="fulfillment">{{ uiText("履约订单") }}</option><option value="stock">{{ uiText("备货订单") }}</option></select></label>
  <label v-if="!registration&&!departmentRevenue">{{ uiText("仓库") }}<select v-model="warehouse" @change="filterQuery.schedule()" :aria-label='uiText("仓库")'><option value="">{{ uiText("全部") }}</option><option v-for="w in warehouseChoices" :key="w.id" :value="w.id">{{ warehouseName(w.name || w.id) }}</option></select></label>
  <label>{{ uiText("对比") }}<select v-model="comparison" :aria-label='uiText("对比方式")' :disabled="busy" @change="chooseComparison"><option value="">{{ uiText("不对比") }}</option><option value="week">{{ uiText("周环比") }}</option><option value="month">{{ uiText("月环比") }}</option></select></label>
  <label v-if="comparison">{{ uiText("选择") }}{{ comparison==='week'?uiText('周'):uiText('月份') }}<input v-model="comparisonAnchor" type="date" :aria-label='uiText("对比周期日期")' :min="availableStart" :max="availableEnd" @change="chooseComparison"></label>
  <button :disabled="busy">{{ uiText("查询") }}</button>
 </form><p v-if="error && result" class="ov-note" role="alert">{{ uiText("查询未完成，当前显示上次查询结果。") }}</p>
 <div class="analysis-controls"><label>{{ uiText("展示维度") }}<select v-model="dimension" :aria-label='uiText("展示维度")'><option v-for="d in dimensions" :key="d.id" :value="d.id">{{ uiText(d.name) }}</option></select></label><label v-if="!monetary&&!registration">{{ uiText("指标") }}<select v-model="metric"><option value="orders">{{ uiText("订单数") }}</option><option value="quantity">{{ uiText("商品件数") }}</option></select></label><span v-if="displayedTotals">{{ (registration?displayedTotals.registrationCount??displayedTotals.orderCount:displayedTotals.orderCount).toLocaleString() }} {{ registration?uiText('位注册客户'):uiText('笔') }} · {{ registration?uiText('按档案创建时间统计'):monetary?uiText('按收款业绩统计'):uiText('按收款日期统计') }}</span><button v-if="detailTargets.length" type="button" class="trend-open" :disabled="busy" @click="openTrend(detailTargets[0])">{{customerPersonView?uiText('客户贡献'):uiText('趋势明细')}}</button></div>
 <div v-if="monetary&&incomeTotals.length" class="income-total"><span>{{ uiText("收款合计") }}</span><strong v-for="total in incomeTotals" :key="total.currency">{{ total.currency==='USD'?usd(Number(total.amount)):`${total.currency} ${Number(total.amount).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})}` }}</strong></div>
 <ComparisonSummary v-if="displayedComparison" :comparison="displayedComparison" :metric="monetary?'amount':registration?'count':metric==='quantity'?'quantity':'count'"/>
 <p v-if="error" role="alert">{{ error }}</p>
 <div v-if="groupedSalespeople&&hasData" class="revenue-legend"><DepartmentColorLegend :names="displayRows.filter(r=>r.dimension==='department'||r.dimension==='person_department').map(r=>r.label)" /></div>
 <div class="chart" :class="{'grouped-revenue':groupedSalespeople||comparisonPeople}" :aria-busy="busy"><EChart v-if="hasData" :option="option" :fit-width="true" :all-category-labels="dimension==='customer'||dimension==='person'" :label="title" :can-export="false" @select="selectChart"/><p v-else class="empty">{{ busy?uiText('正在查询…'):monetary&&result?.missingCurrencyCount?uiText('订单结算币种待补齐，暂不汇总业绩金额'):error?uiText('暂不可用'):uiText('所选范围暂无可展示数据') }}</p></div>
 <section v-if="customerOrderTrend" class="customer-order-trend" :aria-label="uiText('前5名客户订单量趋势')">
  <h3>{{ uiText('前5名客户订单量趋势') }}</h3>
  <p class="note">{{ uiText('按所选期间订单总量排名 · 与本图收款日期及筛选范围一致') }}</p>
  <div class="chart" :aria-busy="busy"><EChart :option="customerOrderTrend" :fit-width="true" :label="uiText('前5名客户订单量趋势')" :can-export="false"/></div>
 </section>
 <p v-if="displayedTotals" class="note">{{ registration&&displayedTotals.missingCreatedAtCount?`${displayedTotals.missingCreatedAtCount.toLocaleString()}${uiText(" 位客户缺少创建时间，未计入。")}`:'' }}<span v-if="!registration&&displayedTotals.missingPaidAtCount" class="payment-date-note" :title='uiText("按收款日期统计；缺日期记录不限定所选付款期间。")'><template v-if="displayedTotals.missingPaidAtBreakdown"><span v-if="chartId!=='order_volume'&&displayedTotals.missingPaidAtBreakdown.unpaid">{{ uiText("未收款") }} {{ displayedTotals.missingPaidAtBreakdown.unpaid.toLocaleString('zh-CN') }} {{ uiText("笔未计入。") }} </span><span v-if="paymentDateWarning" class="payment-date-warning">{{ paymentDateWarning }}{{ uiText("，未计入。") }} </span></template><template v-else>{{ displayedTotals.missingPaidAtCount.toLocaleString() }} {{ uiText("笔无收款日期，未计入。") }} </template></span>{{ monetary&&displayedTotals.missingCurrencyCount?`${displayedTotals.missingCurrencyCount.toLocaleString()}${uiText(" 笔缺少币种，未计入金额。")}`:'' }}{{ categoriesTruncated?uiText('仅显示前 20 项。'):'' }}</p>
<CustomerContributionDialog v-if="selectedContribution" :target="selectedContribution.target" :targets="contributionTargets" :query="selectedContribution.query" :scope="trendScope" @close="selectedContribution=undefined" @select="selectedContribution.target=$event"/>
<AnalyticsTrendDialog v-if="selectedTrend" :title="title" :target="selectedTrend.target" :targets="availableTrendTargets" :query="selectedTrend.query" :metric="trendMetric" :metric-label="trendMetricLabel" :scope="trendScope" @close="selectedTrend=undefined" @select="selectedTrend.target=$event"/>
</section>
</template>
<style scoped>
.customer-order-trend{margin-top:20px;padding-top:18px;border-top:1px solid var(--color-border);min-width:0}
.customer-order-trend h3{font-size:14px;font-weight:600;margin:0 0 6px;color:var(--color-text)}

.receipt-month-shortcuts{display:inline-flex;align-items:center;gap:4px}
.receipt-month-shortcuts button{background:transparent;color:var(--color-text-secondary);padding:5px 8px;font-size:11px;line-height:18px}
.receipt-month-shortcuts button:hover:not(:disabled){color:var(--color-selection-text);background:var(--color-selection-surface);border-color:var(--color-selection-border)}
.receipt-month-shortcuts button[aria-pressed="true"]{color:var(--color-selection-text);background:color-mix(in srgb,var(--color-primary) 12%,var(--color-selection-surface));border-color:var(--color-selection-border);font-weight:600}
.receipt-month-shortcuts button:focus-visible{outline:2px solid var(--color-selection-text);outline-offset:2px}
.receipt-month-shortcuts button:disabled{opacity:.5;cursor:default}

.analysis-controls .trend-open{margin-left:auto;background:transparent;color:var(--color-chart-link,var(--color-link));border-color:var(--color-border,var(--color-border))}.trend-open:disabled{opacity:.5;cursor:default}
.grouped-revenue{min-width:0;max-width:100%}
.revenue-legend{display:flex;flex-wrap:wrap;gap:8px 18px;margin:12px 0;color:var(--color-text-secondary);font-size:12px}.revenue-legend span{display:flex;align-items:center;gap:6px}.revenue-legend i{width:10px;height:10px;border-radius:2px}
.available-range{margin:-8px 0 16px;color:var(--color-text-secondary);font-size:12px}
.payment-date-warning{color:#a66313}:global(.dark .payment-date-warning){color:#efb65b}
.income-total{display:flex;gap:16px;align-items:center;margin:12px 0;font-size:13px}.income-total strong{font-size:20px;font-variant-numeric:tabular-nums}
.local-analytics{min-width:0;max-width:100%;box-sizing:border-box;margin-top:22px;padding:24px;border:1px solid var(--color-border);border-radius:12px;background:var(--color-surface);color:var(--color-text)}
header,form,.analysis-controls{display:flex;align-items:center;flex-wrap:wrap;gap:12px}header{justify-content:space-between;margin-bottom:20px}h2{font-size:16px;font-weight:600}small,.note,.analysis-controls>span{color:var(--color-text-secondary);font-size:12px}label{display:inline-flex;align-items:center;gap:8px;font-size:12px}input,select,button{border:1px solid var(--color-border);border-radius:6px;padding:7px 9px;background:transparent;color:inherit;font-size:12px}button{background:var(--color-primary);color:var(--color-on-primary)}.analysis-controls{margin:18px 0}.chart{height:340px;min-width:0;width:100%;max-width:100%}.empty{height:100%;display:grid;place-content:center;color:var(--color-text-secondary);font-size:13px}.note{min-height:18px;margin-top:8px}:global(.dark .local-analytics){background:var(--color-surface);border-color:var(--color-border);color:var(--color-text)}:global(.dark .local-analytics input),:global(.dark .local-analytics select){color-scheme:dark;border-color:var(--color-border);background:var(--color-surface)}
</style>
