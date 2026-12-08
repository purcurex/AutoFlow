import { departmentChartColor } from '@/utils/department-chart-colors'
const chartPointValue=(point:number|{value:number}|null|undefined):number|null=>point==null?null:typeof point==='number'?point:point.value
import { employeeColor } from './employee-chart-colors'
import { uiText } from '@/i18n/ui-text'
import type { AnalyticsRow, LocalAnalyticsResult,TrendTarget } from '@/api/local-dashboard-analytics'
import { formatKnownCurrency, currencyLabel } from './currency'
import { compareBusinessDepartments, salespersonRows } from './salesperson-revenue-chart'
export function signedComparisonPercent(current:number|null|undefined,previous:number|null|undefined){
 if(current==null||previous==null||!Number.isFinite(current)||!Number.isFinite(previous)||previous===0)return '—'
 const percent=(current-previous)/Math.abs(previous)*100
 return `${percent>0?'+':''}${percent.toFixed(2)}%`
}
export type ComparisonMode='week'|'month'
export function periodDates(mode:ComparisonMode,anchor:string,max:string){
 const d=new Date(`${anchor}T00:00:00Z`),day=86400000,iso=(n:number)=>new Date(n).toISOString().slice(0,10)
 const from=mode==='week'?iso(+d-((d.getUTCDay()+1)%7)*day):`${anchor.slice(0,7)}-01`
 const end=mode==='week'?iso(Date.parse(from)+6*day):iso(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0))
 return {from,to:end<max?end:max}
}
/** Display both periods while requests retain the current-period boundaries. */
export function comparisonDates(mode:ComparisonMode,anchor:string,max:string){
 const current=periodDates(mode,anchor,max),d=new Date(`${current.from}T00:00:00Z`)
 const iso=(n:number)=>new Date(n).toISOString().slice(0,10)
 const previousFrom=mode==='week'?iso(+d-7*86400000):iso(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-1,1))
 const last=iso(+d-86400000)
 const previousTo=mode==='week'||current.to===iso(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0))?last:`${previousFrom.slice(0,7)}-${String(Math.min(Number(current.to.slice(-2)),Number(last.slice(-2)))).padStart(2,'0')}`
 return {current,previous:{from:previousFrom,to:previousTo},from:previousFrom,to:current.to}
}
export function comparisonChart(result:LocalAnalyticsResult,dimension:string,metric:string,monetary:boolean){
 const comparison=result.comparison
 if(!comparison?.available||!comparison.previousData)return undefined
 const previous=comparison.previousData
 const totals=dimension==='person'?result.departmentSummary??result:result
 const previousTotals=dimension==='person'?previous.departmentSummary??previous:previous
 if(monetary&&(totals.missingAmountCount||totals.missingCurrencyCount||previousTotals.missingAmountCount||previousTotals.missingCurrencyCount))return undefined
 const time=['day','month'].includes(dimension),dim=time?'day':dimension
 const registration=result.chartId==='registrations'
 const personRows=[...result.rows,...previous.rows].filter(r=>r.dimension==='person')
 const grouped=dimension==='person'&&!result.summaryOnly&&personRows.every(r=>r.departmentId||r.id==='unknown')&&salespersonRows([...result.rows,...previous.rows]).some(r=>r.dimension==='department')
 const select=(rows:AnalyticsRow[])=>(grouped?salespersonRows(rows):rows).filter(r=>r.dimension===dim||grouped&&r.dimension==='department').map(r=>grouped&&r.dimension==='department'?{...r,id:`dept:${r.id}`} : r)
 const a=select(result.rows),b=select(previous.rows)
 const value=(r:AnalyticsRow|undefined)=>!r?0:r.layoutPlaceholder?null:monetary?(r.amount===null?null:Number(r.amount)):registration?r.registrationCount??r.orderCount:metric==='quantity'?(r.quantity===null?null:Number(r.quantity)):r.orderCount
 const dateAt=(start:string,index:number)=>new Date(Date.parse(start)+index*86400000).toISOString().slice(0,10)
 const days=(p:{from:string;to:string})=>Math.round((Date.parse(p.to)-Date.parse(p.from))/86400000)+1
 let keys=time?Array.from({length:Math.max(days(comparison.current),days(comparison.previous))},(_,i)=>String(i)):[...new Set([...a,...b].map(r=>r.id))].sort((x,y)=>result.chartId==='order_volume'&&dimension==='customer'?(a.find(r=>r.id===y)?.orderCount??0)-(a.find(r=>r.id===x)?.orderCount??0):Number(value(a.find(r=>r.id===y))??0)-Number(value(a.find(r=>r.id===x))??0))
 if(dimension==='department')keys.sort((x,y)=>compareBusinessDepartments((a.find(r=>r.id===x)??b.find(r=>r.id===x))!.label,(a.find(r=>r.id===y)??b.find(r=>r.id===y))!.label))
 if(grouped){
  const departments=[...new Set([...a,...b].filter(r=>r.dimension==='department').map(r=>r.id))].sort((x,y)=>compareBusinessDepartments((a.find(r=>r.id===x)??b.find(r=>r.id===x))!.label,(a.find(r=>r.id===y)??b.find(r=>r.id===y))!.label))
  keys=departments.flatMap((dept,index)=>[...(index?[`gap:${dept}`]:[]),dept,...keys.filter(id=>[...a,...b].some(r=>r.id===id&&r.dimension==='person'&&`dept:${r.departmentId??'unknown'}`===dept)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))])
 }
 const ids=time||dimension==='person'?keys:keys.slice(0,20)
 const codes=monetary?[...new Set([...a,...b].map(r=>r.currency).filter((x):x is string=>!!x))]:['count']
 if(monetary&&!codes.length)codes.push('USD')
 const label=(id:string)=>{if(id.startsWith('gap:'))return '';const r=[...a,...b].find(r=>r.id===id);if(grouped)return r?.dimension==='department'?uiText(r.label):r?.englishName||(r?.id==='unknown'?uiText('未绑定业务员'):'—');return dimension==='person'&&r?.departmentName?`${uiText(r.departmentName)}\n${r.englishName||r.label}`:r?.dimension==='department'?uiText(r.label):r?.label??id}
 const series=codes.flatMap(code=>[true,false].map(prior=>{
  const period=prior?comparison.previous:comparison.current,data=prior?b:a
  return {name:`${prior?uiText('上期'):uiText('本期')}${monetary&&codes.length>1?`（${currencyLabel(code)}）`:''}`,type:time?'line' as const:'bar' as const,barWidth:12,barMaxWidth:12,lineStyle:{type:prior?'dashed' as const:'solid' as const},itemStyle:{color:prior?'#91a7d6':'#5368be'},connectNulls:false,
   ...(result.chartId==='department_receipts'&&!time&&!prior?{label:{show:true,position:'top' as const,distance:7,fontSize:11,formatter:(point:{dataIndex:number})=>{
    const id=ids[point.dataIndex]
    if(!id||id.startsWith('gap:'))return ''
    return signedComparisonPercent(value(a.find(r=>r.id===id&&r.currency===code)),value(b.find(r=>r.id===id&&r.currency===code)))
   }},labelLayout:{hideOverlap:true}}:{}),
   data:ids.map(id=>{
    if(id.startsWith('gap:')||time&&Number(id)>=days(period))return null
    const row=data.find(r=>r.id===(time?dateAt(period.from,Number(id)):id)&&(!monetary||r.currency===code)),amount=value(row)
    if(!time&&row?.dimension==='department'&&amount!==null)return {value:amount,itemStyle:{color:departmentChartColor(row.label),opacity:prior?0.45:1}}
    const colorIndex=row?.trendColorIndex??result.chartLayout?.people.find(p=>p.id===row?.id)?.trendColorIndex
    return !time&&row?.dimension==='person'&&colorIndex!==undefined&&amount!==null?{value:amount,itemStyle:{color:employeeColor(colorIndex),opacity:prior?0.45:1}}:amount
   })}
 }))
 const trendTargets:(TrendTarget|null)[]=ids.map(id=>{const row=[...a,...b].find(r=>r.id===id);if(time||!row||row.layoutPlaceholder||id==='unknown'||id.startsWith('gap:'))return null;return {dimension:row.dimension as TrendTarget['dimension'],id:grouped&&row.dimension==='department'?id.slice(5):id,name:label(id)}})
 return {trendTargets,legend:{show:true,top:0,data:series.map(s=>s.name)},tooltip:{trigger:'axis' as const,renderMode:'richText' as const,formatter:(raw:unknown)=>{
  const hovered=(Array.isArray(raw)?raw:[raw]) as {dataIndex:number}[]
  const index=hovered[0]?.dataIndex??0
  if(!time&&![...a,...b].some(row=>row.id===ids[index]&&!row.layoutPlaceholder))return ''
  const points=series.map((s,seriesIndex)=>({dataIndex:index,seriesIndex,seriesName:s.name,value:chartPointValue(s.data[index])})).sort((a,b)=>(b.seriesIndex%2)-(a.seriesIndex%2)||a.seriesIndex-b.seriesIndex)
  if(result.chartId==='customer_orders'&&['customer','person'].includes(dimension)||result.chartId==='order_volume'&&dimension==='customer'){
   const id=ids[index],currentRow=a.find(r=>r.id===id),previousRow=b.find(r=>r.id===id)
   const owner=currentRow??previousRow
   if(!owner)return ''
   const name=(dimension==='customer'?owner.customerOwnerName:owner.label)?.trim()||uiText('未绑定业务员')
   return [...(result.chartId==='order_volume'&&dimension==='customer'?[`${uiText("客户：")}${owner.label}`,`${uiText("业务部门：")}${uiText(owner.customerDepartmentName?.trim()||'—')}`]:[]),...(monetary?[dimension==='customer'?owner.label:owner.englishName||owner.label,...(dimension==='customer'?[`${uiText("业务员：")}${name}`]:[])]:owner.dimension==='department'?[owner.label,uiText('部门汇总')]:[`${uiText("业务员：")}${name}`]),...points.flatMap(p=>{
    const row=p.seriesIndex%2?currentRow:previousRow
    const orders=`${p.seriesName}${uiText("订单数：")}${(row?.orderCount??0).toLocaleString('zh-CN')}`
    return monetary?[`${p.seriesName}：${formatKnownCurrency(p.value,codes[Math.floor(p.seriesIndex/2)])}`,`${p.seriesName}${uiText("订单金额：")}${formatKnownCurrency(row?.fulfillmentAmount===undefined?p.value:row.fulfillmentAmount===null?null:Number(row.fulfillmentAmount),codes[Math.floor(p.seriesIndex/2)])}`,`${p.seriesName}${uiText("备货金额：")}${formatKnownCurrency(row?.fullStockAmount==null?null:Number(row.fullStockAmount),codes[Math.floor(p.seriesIndex/2)])}`,orders]:metric==='quantity'?[orders,`${p.seriesName}${uiText("商品件数：")}${p.value==null?'—':p.value.toLocaleString('zh-CN')}`]:[orders]
   }),...(monetary?[`${uiText("金额环比：")}${signedComparisonPercent(value(currentRow),value(previousRow))}`]:[]),`${uiText("订单数环比：")}${signedComparisonPercent(currentRow?.orderCount??0,previousRow?.orderCount??0)}`,...(!monetary&&metric==='quantity'?[`${uiText("商品件数环比：")}${signedComparisonPercent(value(currentRow),value(previousRow))}`]:[])].join('\n')
  }
  // Dates and period totals below identify time nodes; keep only the entity name for category nodes.
  return [...(time?[]:[label(ids[index]??'')]),...points.map(p=>{
   const period=p.seriesIndex%2?comparison.current:comparison.previous
   const actual=time&&Number(ids[index])<days(period)?dateAt(period.from,Number(ids[index])):''
   const row=(p.seriesIndex%2?a:b).find(r=>r.id===(time?actual:ids[p.dataIndex])&&(!monetary||r.currency===codes[Math.floor(p.seriesIndex/2)]))
   const count=monetary&&(time||result.chartId==='salesperson_receipts'&&['person','department'].includes(dimension))?`
${p.seriesName}${uiText("订单量：")}${time&&!actual?'—':(row?.orderCount??0).toLocaleString('zh-CN')}${uiText(" 笔")}`:''
   return `${p.seriesName}${actual?` ${actual}`:''}：${p.value==null?'—':monetary?formatKnownCurrency(p.value,codes[Math.floor(p.seriesIndex/2)]):p.value.toLocaleString('zh-CN')}${monetary&&row?`${uiText("\n订单金额：")}${formatKnownCurrency(row.fulfillmentAmount===undefined?p.value:row.fulfillmentAmount===null?null:Number(row.fulfillmentAmount),row.currency)}${uiText("\n备货金额：")}${formatKnownCurrency(row.fullStockAmount==null?null:Number(row.fullStockAmount),row.currency)}`:''}${count}`
  }),...codes.map((code,i)=>`${monetary?uiText('金额'):registration?uiText('注册客户数'):metric==='quantity'?uiText('商品件数'):uiText('订单数')}${uiText("环比")}${codes.length>1?`（${code}）`:''}：${signedComparisonPercent(chartPointValue(series[i*2+1]?.data[index]),chartPointValue(series[i*2]?.data[index]))}`)].join('\n')
 }},grid:{left:80,right:24,bottom:60,top:45,containLabel:false},xAxis:{type:'category' as const,data:ids.map(id=>time?`${uiText("第")}${Number(id)+1}${uiText("天")}`:label(id)),axisLabel:{rotate:grouped?0:ids.length>8?25:0,...(grouped?{interval:0}:{})}},yAxis:{type:'value' as const,minInterval:monetary?undefined:1,...(monetary&&codes.length===1&&codes[0]==='USD'?{axisLabel:{formatter:(v:number)=>formatKnownCurrency(v,'USD')}}:{})},series}
}
