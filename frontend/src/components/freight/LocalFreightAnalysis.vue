<script setup lang="ts">
import DepartmentColorLegend from '@/components/charts/DepartmentColorLegend.vue'
import { departmentChartColor } from '@/utils/department-chart-colors'
import { employeeIdentityColor } from '@/utils/employee-chart-colors'

import { isMobileQueryMode } from '@/mobile/query-mode'
const mobileReadOnly=isMobileQueryMode()
import { logisticsProviderName } from '@/utils/business-display'
import { uiText } from '@/i18n/ui-text'
import { localQueryRetryDelay } from '@/api/fop-access'
import { analyticsIsStale } from '@/utils/analytics-cache'
import { comparisonAxis } from '@/utils/chart-axis'
import { isWorkbenchScopeError } from '@/api/workbench-dashboard'
import { useChartQuerySchedule } from '@/composables/useChartQuerySchedule'
import { useChartPreferences, preferenceChoice, preferenceDate, preferenceId } from '@/composables/useChartPreferences'
import { freightBarLayout } from '@/utils/freight-chart-layout'
import { freightCountryOrder, freightCountrySeries } from '@/utils/freight-country-ranking'
import { warehouseName } from '@/utils/warehouse'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import EChart from '@/components/charts/EChart.vue'
import FreightTrendDialog from './FreightTrendDialog.vue'
import FreightDetailsDialog from './FreightDetailsDialog.vue'
import { getLocalFreight, peekLocalFreight, type LocalFreightQuery, type LocalFreightResult, type FreightDimension, type FreightMeasure, type LocalFreightDetailsQuery } from '@/api/local-freight'
import { businessYears } from '@/utils/business-years'
import { formatCurrency, formatChartCurrency } from '@/utils/currency'
import { onSessionReset } from '@/utils/session'
import { useAnalyticsRefresh } from '@/composables/useAnalyticsRefresh'
import { salespersonGroupedChart } from '@/utils/salesperson-revenue-chart'
import type { AnalyticsRow } from '@/api/local-dashboard-analytics'
import '@/components/order-volume/order-volume.css'
import './freight.css'
const props=withDefaults(defineProps<{revision?:number}>(),{revision:0})
const {locale}=useI18n()
const t=(cn:string,en:string)=>String(locale.value).startsWith('zh')?cn:en
const businessToday=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10)
const today=ref(businessToday()),currentYear=computed(()=>Number(today.value.slice(0,4)))
const year=ref(currentYear.value),grain=ref<LocalFreightQuery['grain']>('month'),weekOf=ref(today.value),warehouse=ref(''),dimension=ref<FreightDimension>('carrier'),compare=ref(false)
const shortcut=ref<''|'current'|'previous'|'last6months'>('last6months')
useChartPreferences('dashboard:freight',{year,grain,weekOf,warehouse,dimension,compare,shortcut},
 {year:value=>Number.isInteger(value)&&Number(value)>=2026&&Number(value)<=currentYear.value,grain:preferenceChoice('week','month','year'),weekOf:preferenceDate,warehouse:preferenceId,dimension:preferenceChoice('carrier','channel','owner','department','country','warehouse','customer'),compare:value=>typeof value==='boolean',shortcut:preferenceChoice('','current','previous','last6months')},
 (values,phase)=>{
  if(phase==='restore'){
   if(values.shortcut){
    const [y,m]=today.value.split('-').map(Number)
    values.year=new Date(Date.UTC(y!,m!-1-(values.shortcut==='previous'?1:0),1)).getUTCFullYear();values.grain='month'
   }
   if(values.weekOf<'2026-01-01'||values.weekOf>today.value||Number(values.weekOf.slice(0,4))!==values.year)values.weekOf=values.year===currentYear.value?today.value:`${values.year}-12-31`
  }
  return values
 })
const selectedMonth=computed(()=>{
 const [y,m]=today.value.split('-').map(Number)
 return new Date(Date.UTC(y!,m!-1-(shortcut.value==='previous'?1:0),1)).toISOString().slice(0,7)
})
function chooseMonth(previous=false){
 updateClock()
 const choice=previous?'previous':'current'
 if(shortcut.value===choice&&!error.value)return
 shortcut.value=choice
 year.value=Number(selectedMonth.value.slice(0,4));grain.value='month'
}
function chooseRecentMonths(){
 updateClock()
 shortcut.value='last6months';year.value=currentYear.value;grain.value='month'
}
const detail=ref<{query:LocalFreightDetailsQuery;name:string}>()
const data=ref<LocalFreightResult>(),busy=ref(false),error=ref(''),selected=ref('')
const dimensions=computed(()=>[{id:'carrier',name:t('物流服务商','Carrier')},{id:'channel',name:t('物流渠道','Channel')},{id:'owner',name:t('业务员','Salesperson')},{id:'department',name:t('业务部门','Department')},{id:'country',name:t('国家','Country')},{id:'warehouse',name:t('仓库','Warehouse')},{id:'customer',name:t('客户','Customer')}])
const query=computed<LocalFreightQuery>(()=>({grain:grain.value,year:year.value,...grain.value==='week'?{weekOf:weekOf.value}:{},...warehouse.value?{warehouse:warehouse.value}:{},...(shortcut.value==='last6months'?{range:'last6months' as const}:shortcut.value?{monthOf:selectedMonth.value}:{}),currency:'CNY',dimension:dimension.value}))
const money=(n:string|number|null)=>n===null?'—':formatCurrency(Number(n),data.value?.currency??'CNY',String(locale.value))
const averageUsd=computed(()=>{
 const raw=data.value?.averagePerBillUsd
 if(raw===undefined||raw===null||!String(raw).trim())return ''
 const value=Number(raw)
 return Number.isFinite(value)?formatChartCurrency(value):''
})
const number=(n:string|number|null)=>n===null?'—':Number(n).toLocaleString(String(locale.value),{maximumFractionDigits:3})
const percent=(n:number|null)=>n===null?'—':`${n>0?'+':''}${n.toFixed(2)}%`
const warehouseOptions=ref<{id:string;name:string}[]>([])
const warehouseChoices=computed(()=>warehouse.value&&!warehouseOptions.value.some(w=>w.id===warehouse.value)?[...warehouseOptions.value,{id:warehouse.value,name:warehouseName(warehouse.value)}]:warehouseOptions.value)
let request=0,updatingClock=false
function updateClock(){
 const oldToday=today.value,oldYear=currentYear.value,next=businessToday()
 if(next===oldToday)return
 updatingClock=true
 const followsToday=year.value===oldYear&&weekOf.value===oldToday
 today.value=next
 if(shortcut.value)year.value=Number(selectedMonth.value.slice(0,4))
 if(followsToday&&!shortcut.value){year.value=currentYear.value;weekOf.value=next}
 updatingClock=false
}
const filterQuery=useChartQuerySchedule(()=>load(),()=>{request++;busy.value=true})
const refresh=useAnalyticsRefresh(()=>load(),()=>busy.value,true)
async function load(force=false){
 filterQuery.cancel()
 updateClock()
 const id=++request;busy.value=true;error.value='';selected.value='';detail.value=undefined
 const submitted={...query.value}
 const cached=peekLocalFreight(submitted)
 if(cached)data.value={...cached,query:submitted,series:cached.series.map(s=>submitted.dimension==='warehouse'?{...s,label:warehouseName(s.label)}:s)}
 try{const result=await getLocalFreight(submitted,{force});if(id===request){data.value={...result,query:submitted,series:result.series.map(s=>submitted.dimension==='warehouse'?{...s,label:warehouseName(s.label)}:s)};refresh.updated(result);if(analyticsIsStale(result))error.value=t('更新暂未完成，当前显示上次查询结果。','Update pending. Showing the previous result.')}}
 catch(cause){if(id===request){const delay=localQueryRetryDelay(cause);if(delay)refresh.failed(delay);if(isWorkbenchScopeError(cause)){data.value=undefined;warehouseOptions.value=[]}error.value=t('运费加载失败，请重试。','Unable to load freight data. Please retry.')}}
 finally{if(id===request)busy.value=false}
}
watch(year,v=>{weekOf.value=v===currentYear.value?today.value:`${v}-12-31`},{flush:'sync'})
watch(query,(_next,previous)=>{if(!updatingClock){detail.value=undefined;if(previous)filterQuery.schedule();else void load()}},{immediate:true})
watch(()=>props.revision,()=>load(true))
const off=onSessionReset(()=>{request++;data.value=undefined;detail.value=undefined;error.value='';selected.value='';busy.value=false;warehouseOptions.value=[]})
onBeforeUnmount(()=>{request++;off()})
watch(data,v=>{if(v){warehouseOptions.value=v.warehouseOptions??v.warehouses.map(id=>({id,name:id}))}})
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
const ownerChart=computed(()=>{
 const d=data.value;if(d?.query.dimension!=='owner'||!d?.departmentSeries)return undefined
 const measures=new Map<string,FreightMeasure>()
 const rows:AnalyticsRow[]=[...d.departmentSeries.map(s=>({...s,dimension:'department'})),...d.series.map(s=>({...s,dimension:'person'}))].map(s=>{
  measures.set(`${s.dimension}:${s.id}`,s.totals)
  return {dimension:s.dimension,id:s.id,label:s.label,englishName:s.englishName,departmentId:s.departmentId,departmentName:s.departmentName,currency:d.currency,amount:compare.value?s.totals.delta:s.totals.amount,orderCount:s.billCount,quantity:null}
 })
 const grouped=salespersonGroupedChart(rows,'amount',{amount:compare.value?t('运费变化','Freight change'):t('实际运费','Actual freight'),count:t('订单量','Orders'),...(compare.value?{extraTooltip:(row:AnalyticsRow)=>`${comparisonText(measures.get(`${row.dimension}:${row.id}`),'\n',false,false)}\n${countText(measures.get(`${row.dimension}:${row.id}`),true)}`}:{})})
 return {...grouped,option:{...grouped.option,series:(grouped.option.series as any[]).map(s=>({...s,...freightBarLayout}))}}
})
function countText(value:FreightMeasure|undefined,previousOnly=false){
 const current=`${t('订单量','Orders')}：${number(value?.billCount??null)}`
 const previous=`${t('上期订单量','Previous orders')}：${number(value?.previousBillCount??null)}`
 return previousOnly?previous:compare.value?`${current} · ${previous}`:current
}
function comparisonText(value:FreightMeasure|undefined,separator='<br>',includeCounts=false,includeDelta=true){
 if(!value)return '—'
 return [`${t('当期','Current')}：${money(value.amount)}`,...(includeCounts?[`${t('订单量','Orders')}：${number(value.billCount??null)}`]:[]),`${t('上期','Previous')}：${money(value.previousAmount)}`,...(includeCounts?[`${t('上期订单量','Previous orders')}：${number(value.previousBillCount??null)}`]:[]),...(includeDelta?[`${t('差额','Change')}：${money(value.delta)}`]:[]),`${t('环比','Period comparison')}：${percent(value.percent)}`].join(separator)
}
function freightTooltip(items:any[],rows:LocalFreightResult['series']){
 const order=data.value?.query.dimension==='country'?freightCountryOrder(rows,items[0]?.dataIndex??0):undefined
 const sorted=order?[...items].sort((a,b)=>order.indexOf(a.seriesIndex)-order.indexOf(b.seriesIndex)):items
 const cells=sorted.map(x=>{
  const value=rows[x.seriesIndex]?.values[x.dataIndex]
  const label=String(x.seriesName??'')
  const short=data.value?.query.dimension==='carrier'&&String(locale.value)==='en'?logisticsProviderName(label):data.value?.query.dimension==='carrier'?(['原飞航','万邦','云途','燕文','递四方','极速'].find(name=>label.includes(name))??label):label
  const name=`<span style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escape(short)}</span>`
  const count=`<span style="text-align:right;font-variant-numeric:tabular-nums;min-width:0">${escape(number(value?.billCount??null))}</span>`
  const divider='<span aria-hidden="true" style="width:1px;height:11px;background:var(--color-text-secondary);opacity:.35;align-self:center"></span>'
  const amount=`<span style="text-align:left;font-variant-numeric:tabular-nums;white-space:nowrap">${escape(money(value?.amount??null))}</span>`
  const comparison=compare.value?`<div style="grid-column:1 / -1;font-size:11px;color:var(--color-text-secondary);padding-bottom:6px">${comparisonText(value,'<br>',true)}</div>`:''
  return compare.value?`<div style="grid-column:1 / -1">${name}</div>`+comparison:name+count+divider+amount
 }).join('')
 return `<div style="display:grid;grid-template-columns:max-content 5ch 1px max-content;column-gap:8px;row-gap:8px;align-items:center;font-size:12px;line-height:18px;color:var(--color-text)">${cells}</div>`
}
function chartOption(group?:string){
 const d=data.value;if(!d)return {}
 const rows=group?d.series.filter(s=>s.id===group):d.series
 return {tooltip:{trigger:'axis',confine:true,formatter:(items:any[])=>freightTooltip(items,rows)},
  legend:{type:'scroll',bottom:0},grid:{left:75,right:24,top:25,bottom:65},xAxis:{type:'category',data:d.periods.map(p=>p.label)},
  yAxis:{type:'value',axisLabel:{formatter:(v:number)=>v.toLocaleString(String(locale.value))}},
  series:d.query.dimension==='country'&&!group?freightCountrySeries(rows,compare.value):rows.map(s=>({id:s.id,name:d.query.dimension==='carrier'?logisticsProviderName(s.label):s.label,...(d.query.dimension==='department'?{itemStyle:{color:departmentChartColor(s.label)},lineStyle:{color:departmentChartColor(s.label)}}:d.query.dimension==='owner'?{itemStyle:{color:employeeIdentityColor(s.id)},lineStyle:{color:employeeIdentityColor(s.id)}}:{}),type:group&&!compare.value?'line':'bar',...freightBarLayout,data:s.values.map(v=>compare.value?v.delta===null?null:Number(v.delta):Number(v.amount)),emphasis:{focus:'series'}}))}
}
const fixedAxis=computed(()=>{
 const d=data.value;if(!d||!d.query.monthOf&&!d.query.range)return undefined
 const range=d.query.range?d.axisReference?.periods.find(p=>p.id==='halfYear'):d.axisReference?.periods.find(p=>p.id!=='halfYear'&&p.from.startsWith(d.query.monthOf!))
 return comparisonAxis(d.axisReference,range,d.query.dimension,compare.value?'delta':'amount','CNY')
})
const option=computed(()=>{const chart=ownerChart.value?.option??chartOption();return fixedAxis.value?{...chart,yAxis:{...(('yAxis' in chart?chart.yAxis:{}) as Record<string,unknown>),...fixedAxis.value}}:chart}),trend=computed(()=>chartOption(selected.value)),selectedName=computed(()=>data.value?.series.find(s=>s.id===selected.value)?.label??'')
function openDetails(dimensionId?:string,periodId?:string){
 const d=data.value;if(!d?.canViewDetails||busy.value)return
 const series=d.series.find(s=>s.id===dimensionId),period=d.periods.find(p=>p.id===periodId)
 detail.value={query:{...d.query,...dimensionId?{dimensionId}:{},...periodId?{periodId}:{}},name:[series?.label??t('当前范围','Current scope'),period?.label].filter(Boolean).join(' · ')}
}
function selectChart(event:{seriesIndex?:number;dataIndex?:number}){
 if(event.dataIndex===undefined)return
 if(ownerChart.value){const target=ownerChart.value.targets[event.dataIndex];if(target?.dimension==='person')openDetails(target.id);else if(target?.dimension==='department'&&data.value?.canViewDetails&&!busy.value)detail.value={query:{...data.value.query,departmentId:target.id},name:target.name};return}
 const series=data.value?.series[event.seriesIndex??0],period=data.value?.periods[event.dataIndex]
 if(series&&period)openDetails(series.id,period.id)
}
const displayPeriods=computed(()=>data.value?.periods.map((p,index)=>({...p,index})).reverse()??[])
</script>
<template>
 <section class="ov-panel freight-analysis local-freight" data-module="freight" data-source="local" :aria-busy="busy">
  <header><h2>{{t('物流运费分析','Logistics freight analysis')}}</h2><small v-if="data">{{t('最近同步','Last synced')}} {{new Date(data.asOf).toLocaleString(String(locale),{timeZone:'Asia/Shanghai'})}} · UTC+8</small></header>
  <div class="filters">
   <label>{{t('年份','Year')}}<select v-model="year" @change="shortcut=''" :aria-label='uiText("运费年份")'><option v-for="y in businessYears(currentYear)" :key="y" :value="y">{{y}}</option></select></label>
   <label>{{t('仓库','Warehouse')}}<select v-model="warehouse" :aria-label='uiText("运费仓库")'><option value="">{{t('全部仓库','All warehouses')}}</option><option v-for="w in warehouseChoices" :key="w.id" :value="w.id">{{warehouseName(w.name || w.id)}}</option></select></label>
   <label>{{t('统计维度','Group by')}}<select v-model="dimension" :aria-label='uiText("运费统计维度")'><option v-for="d in dimensions" :key="d.id" :value="d.id">{{ uiText(d.name) }}</option></select></label>
   <button class="query" :disabled="busy" @click="load(true)">{{t('查询','Query')}}</button>
  </div>
  <div class="filters secondary">
   <div class="month-shortcuts" role="group" :aria-label='uiText("运费月份快捷选择")'>
    <button type="button" :aria-pressed="shortcut==='last6months'" @click="chooseRecentMonths()">{{t('近半年','Last 6 months')}}</button>
    <button type="button" :aria-pressed="shortcut==='current'" @click="chooseMonth()">{{t('本月','This month')}}</button>
    <button type="button" :aria-pressed="shortcut==='previous'" :disabled="today<'2026-07-01'" @click="chooseMonth(true)">{{t('上月','Last month')}}</button>
   </div>
   <label>{{t('时间轴','Period')}}<select v-model="grain" @change="shortcut=''" :aria-label='uiText("运费时间轴")'><option value="week">{{t('按周','Weekly')}}</option><option value="month">{{t('按月','Monthly')}}</option><option value="year">{{t('按年','Yearly')}}</option></select></label>
   <label v-if="grain==='week'">{{t('截至周','Through week')}}<input v-model="weekOf" type="date" :min="year===2026?'2026-06-01':`${year}-01-01`" :max="year===currentYear?today:`${year}-12-31`"></label>
   <label :title="t('上期为零或无可比数据时，增长率显示—；未结束周期按相同已覆盖天数比较。','Growth rate is unavailable for a zero or missing baseline; partial periods compare equal elapsed days.')"><input v-model="compare" type="checkbox">{{t('环比','Period comparison')}}</label>
  </div>
  <p v-if="busy&&!data" class="ov-empty" role="status">{{t('正在统计实际运费…','Loading actual freight…')}}</p>
  <p v-else-if="error && !data" class="ov-error" role="alert">{{error}} <button @click="load(true)">{{t('重试','Retry')}}</button></p>
  <template v-else-if="data"><p v-if="error" class="ov-note" role="status">{{error}}</p>
   <dl class="freight-metrics" :aria-label="t('运费汇总','Freight summary')">
    <div class="freight-metric freight-metric-primary"><dt>{{t('实际运费合计','Actual freight')}}</dt><dd data-freight-total>{{money(data.totals.amount)}}</dd></div>
    <div class="freight-metric"><dt>{{t('订单量','Orders')}}</dt><dd>{{number(data.billCount)}} <span class="metric-unit">{{t('单','bills')}}</span></dd></div>
    <div class="freight-metric" :title="t('汇总已填写有效计费重量的单据，未填写的重量不计入','Sum of known valid chargeable weights; missing weights are excluded')"><dt>{{t('合计计费重量','Chargeable weight')}}</dt><dd>{{number(data.weightKg)}} <span class="metric-unit">kg</span></dd><span class="metric-detail">{{t('计重','Weighed')}} {{number(data.weightBillCount)}} / {{number(data.billCount)}} {{t('单','bills')}}</span></div>
    <div class="freight-metric"><dt>{{t('平均每单运费','Cost per dispatch')}}</dt><dd>{{money(data.averagePerBill)}}</dd><span v-if="averageUsd" class="metric-detail" data-average-freight-usd>{{averageUsd}}</span></div>
    <div class="freight-metric" :title="t('有有效计费重量单据的运费合计 ÷ 对应计费重量合计','Freight cost of weight-known dispatches ÷ their total chargeable weight')"><dt>{{t('每公斤运费','Cost per kg')}}</dt><dd>{{money(data.costPerKg)}}</dd></div>
   </dl>
   <div class="freight-notes">
    <span :title="t('按实际运费确认时间统计；未结束周期与上期相同已覆盖天数比较。','Grouped by freight confirmation date; partial periods compare equal elapsed days.')">{{t('按运费确认时间 · 人民币','Freight confirmation date · CNY')}} · {{data.periods[0]?.from}} — {{data.periods[data.periods.length-1]?.to}}<template v-if="compare"> · {{t('差额 / 增长率','Change / Growth rate')}}</template></span>
    <span v-if="data.quality.missingCurrencyCount||data.quality.missingDateCount" class="freight-quality">{{t('未计入：','Excluded: ')}}<span v-if="data.quality.missingCurrencyCount">{{t('币种缺失','Missing currency')}} {{number(data.quality.missingCurrencyCount)}} {{t('单','bills')}}</span><template v-if="data.quality.missingCurrencyCount&&data.quality.missingDateCount"> · </template><span v-if="data.quality.missingDateCount" :title="t('当前仓库全部日期范围内缺少费用确认时间的单据','Bills missing freight confirmation date across all dates in this warehouse')">{{t('确认时间缺失','Missing confirmation date')}} {{number(data.quality.missingDateCount)}} {{t('单','bills')}}</span></span>
   </div>
   <p v-if="compare&&data.values.every(v=>v.previousAmount===null)" class="comparison-note">{{t('上期无可比数据','No comparable previous period')}}</p>
   <div v-if="ownerChart" class="owner-legend"><DepartmentColorLegend :names="data?.departmentSeries?.map(s=>s.label)??[]" /></div>
   <div class="freight-chart" :class="{'owner-groups':ownerChart}"><EChart :country-colors="data?.query.dimension === 'country'" :logistics-colors="['channel', 'carrier'].includes(data?.query.dimension ?? '')" :option="option" @select="selectChart" :style="ownerChart?{minWidth:`${ownerChart.minWidth}px`}:undefined" :label="t('实际物流运费统计','Actual freight statistics')" /></div>
   <div v-if="data.canViewDetails" class="freight-trend-actions"><button class="ov-link" :disabled="busy" @click="openDetails()">{{mobileReadOnly?t('全部发运单','All dispatches'):t('查看发运单明细 / 导出','Dispatch details / Export')}}</button><button v-for="s in data.series" :key="s.id" class="ov-link" :disabled="busy" @click="openDetails(s.id)">{{s.label}}<template v-if="!mobileReadOnly"> · {{t('明细','Details')}}</template></button></div>
   <div class="freight-trend-actions"><span>{{t('分组趋势','Group trends')}}</span><button v-for="s in data.series" :key="s.id" class="ov-link" @click="selected=s.id">{{s.label}} ↗</button></div>
   <details><summary>{{t('运费统计表','Freight statistics')}}</summary><div class="ov-table-scroll"><table class="ov-table"><thead><tr><th>{{t('统计周期','Period')}}</th><th>{{compare?t('合计差额','Total change'):t('合计','Total')}}</th><th v-for="s in data.series" :key="s.id">{{s.label}}</th></tr></thead><tbody><tr v-for="p in displayPeriods" :key="p.id"><th>{{p.label}} <small v-if="p.partial">{{t('非完整周期','Partial')}}</small></th><td>{{money(compare?data.values[p.index]!.delta:data.values[p.index]!.amount)}}<small v-if="compare">{{percent(data.values[p.index]!.percent)}}</small><small class="dispatch-count">{{countText(data.values[p.index])}}</small></td><td v-for="s in data.series" :key="s.id">{{money(compare?s.values[p.index]!.delta:s.values[p.index]!.amount)}}<small v-if="compare">{{percent(s.values[p.index]!.percent)}}</small><small class="dispatch-count">{{countText(s.values[p.index])}}</small></td></tr></tbody></table></div></details>
   <FreightDetailsDialog v-if="detail" :query="detail.query" :name="detail.name" @close="detail=undefined" />
   <FreightTrendDialog v-if="selected" :name="selectedName" scope="CNY · UTC+8" @close="selected=''"><div class="freight-chart"><EChart :country-colors="data?.query.dimension === 'country'" :logistics-colors="['channel', 'carrier'].includes(data?.query.dimension ?? '')" :option="trend" :label="selectedName" /></div></FreightTrendDialog>
  </template>
 </section>
</template>
<style scoped>
.month-shortcuts{display:inline-flex;align-items:center;gap:4px}
.month-shortcuts button{height:32px;padding:5px 8px;font-size:11px;line-height:18px;border:1px solid var(--color-border);border-radius:6px;background:transparent;color:var(--color-text-secondary)}
.month-shortcuts button:hover:not(:disabled){background:var(--color-selection-surface);color:var(--color-selection-text)}
.month-shortcuts button[aria-pressed="true"]{background:color-mix(in srgb,var(--color-primary) 12%,var(--color-selection-surface));color:var(--color-selection-text);border-color:var(--color-selection-border);font-weight:600}
.month-shortcuts button:focus-visible{outline:2px solid var(--color-selection-text);outline-offset:2px}
.month-shortcuts button:disabled{opacity:.5;cursor:default}

.local-freight{container-type:inline-size;margin-top:22px;padding:24px;border:1px solid var(--color-border);border-radius:12px;background:var(--color-surface);color:var(--color-text)}
.comparison-note{font-size:12px;color:var(--color-text-secondary);margin:12px 0}.owner-groups{overflow-x:auto;overflow-y:hidden;padding-bottom:12px}.owner-legend{display:flex;flex-wrap:wrap;gap:8px 18px;margin:12px 0;color:var(--color-text-secondary);font-size:12px}.owner-legend span{display:flex;align-items:center;gap:6px}.owner-legend i{width:10px;height:10px;border-radius:2px}
header{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:20px}h2{font-size:16px;font-weight:600}header small{color:var(--color-text-secondary);font-size:12px}.filters{display:flex;align-items:center;flex-wrap:wrap;gap:12px}.secondary{margin-top:18px}label{display:inline-flex;align-items:center;gap:8px;font-size:12px}select,input[type=date],button.query{height:34px;padding:7px 9px;border:1px solid var(--color-border);border-radius:6px;background:var(--color-surface);color:inherit;font-size:12px}.query{background:var(--color-primary)!important;color:white!important}.ov-table th,.ov-table td{white-space:nowrap}.ov-table small{display:block}summary{cursor:pointer;padding:12px 0}:global(.dark .local-freight){color-scheme:dark}
/* Keep labels, values and secondary counts aligned independently of text length. */
.freight-metrics{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:1px;margin:24px 0 12px;border:1px solid var(--color-border);border-radius:10px;background:var(--color-border);overflow:hidden}
.freight-metric{min-width:0;padding:16px 18px;display:flex;flex-direction:column;align-items:flex-start;gap:9px;background:var(--color-surface)}
.freight-metric dt{font-size:12px;line-height:18px;color:var(--color-text-secondary)}
.freight-metric dd{margin:0;font-size:clamp(18px,2.4cqi,26px);font-weight:650;line-height:1.3;letter-spacing:-.025em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.freight-metric-primary dd{color:var(--color-chart-link)}
.metric-unit{font-size:12px;font-weight:400;letter-spacing:0;color:var(--color-text-secondary)}
.metric-detail{font-size:11px;line-height:16px;color:var(--color-text-secondary);font-variant-numeric:tabular-nums}
.freight-notes{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px 20px;font-size:11px;line-height:1.7;color:var(--color-text-secondary)}
.freight-quality{color:var(--color-chart-muted)}
@container(max-width:760px){.freight-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}.freight-metric{padding:14px}.freight-metric dd{font-size:21px}}
@container(max-width:460px){.freight-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.freight-metric-primary{grid-column:1/-1}.freight-metric dd{font-size:22px}}
</style>

<style scoped>
.dispatch-count{color:var(--color-text-secondary);font-size:12px;margin-top:4px}
</style>
