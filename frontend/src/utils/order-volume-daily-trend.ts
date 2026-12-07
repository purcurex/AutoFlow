import type {LocalAnalyticsResult} from '@/api/local-dashboard-analytics'
import {warehouseName} from './warehouse'
import {uiText} from '@/i18n/ui-text'

/** Daily local receipts, with future days left unknown rather than reported as zero. */
export function orderVolumeDailyTrend(result:LocalAnalyticsResult,range:{from:string;to:string},fullMonth:boolean,quantity=false){
 if(result.chartId!=='order_volume'||!result.warehouseDaily)return undefined
 const end=fullMonth?new Date(Date.UTC(Number(range.to.slice(0,4)),Number(range.to.slice(5,7)),0)).toISOString().slice(0,10):range.to
 const days:string[]=[]
 for(const d=new Date(range.from+'T00:00:00Z');d.toISOString().slice(0,10)<=end;d.setUTCDate(d.getUTCDate()+1))days.push(d.toISOString().slice(0,10))
 const groups=[{name:uiText('订单量'),code:'',color:'#287bb5'},{name:uiText('杭州仓'),code:'HangZhou',color:'#00b894'},{name:uiText('深圳仓'),code:'ShenZhen',color:'#ef6c35'}]
 const series=groups.map(g=>({name:g.name,type:'line' as const,smooth:false,connectNulls:false,itemStyle:{color:g.color},lineStyle:{color:g.color},data:days.map(day=>{
  if(day>range.to)return null
  const rows=result.warehouseDaily!.filter(r=>r.id===day&&(!g.code||warehouseName(r.warehouseCode)===g.code))
  if(quantity&&rows.some(r=>r.quantity==null))return null
  return rows.reduce((sum,r)=>sum+(quantity?Number(r.quantity):r.orderCount),0)
 })}))
 if(quantity)series[0]!.name=uiText('商品件数')
 return {legend:{data:series.map(s=>s.name)},grid:{left:60,right:24,top:50,bottom:55,containLabel:true},xAxis:{type:'category' as const,data:days,axisLabel:{formatter:(s:string)=>s.slice(5).replace('-','/')}},yAxis:{type:'value' as const,...quantity?{}:{minInterval:1}},series,tooltip:{trigger:'axis' as const,confine:true,renderMode:'richText' as const,formatter:(raw:unknown)=>{
  const points=(Array.isArray(raw)?raw:[raw]) as {dataIndex:number;seriesIndex:number}[]
  const i=points[0]?.dataIndex??0
  return [days[i],...points.filter(p=>series[p.seriesIndex]).map(p=>`${series[p.seriesIndex]!.name}：${series[p.seriesIndex]!.data[i]?.toLocaleString()??'—'}`)].join('\n')
 }}}
}
