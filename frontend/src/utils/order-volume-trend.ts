import type { LocalAnalyticsResult } from '@/api/local-dashboard-analytics'
import { salespersonMonthlyTrend } from './salesperson-monthly-trend'
import { warehouseMonthlyTrend } from './warehouse-monthly-trend'
import { uiText } from '@/i18n/ui-text'

export function orderVolumeTrend(result:LocalAnalyticsResult,range:{from:string;to:string},grain:'month'|'week',warehouseSelected:boolean,quantity=false){
 if(result.chartId!=='order_volume')return undefined
 const convert=<T extends {orderCount:number;quantity?:string|null}>(row:T)=>({...row,amount:quantity?row.quantity??null:String(row.orderCount),currency:'USD'})
 const converted:LocalAnalyticsResult={...result,chartId:'salesperson_receipts',rows:result.rows.map(convert),
  departmentSummary:result.departmentSummary?{...result.departmentSummary,rows:result.departmentSummary.rows.map(convert)}:undefined,
  personMonthly:result.personMonthly?.map(convert),personWeekly:result.personWeekly?.map(convert),
  warehouseMonthly:result.warehouseMonthly?.map(convert),warehouseWeekly:result.warehouseWeekly?.map(convert)}
 const marketing=result.departments.find(d=>d.id===result.selectedDepartmentId)?.name==='营销中心'
 const chart=marketing&&!warehouseSelected?warehouseMonthlyTrend(converted,range,grain,true):salespersonMonthlyTrend(converted,range,grain)
 if(!chart)return undefined
 if(marketing){chart.series[0]!.name=uiText(quantity?'商品件数':'订单量');chart.legend.data[0]=chart.series[0]!.name}
 return {...chart,yAxis:{type:'value' as const,...quantity?{}:{minInterval:1}},tooltip:{trigger:'axis' as const,confine:true,renderMode:'richText' as const,formatter:(raw:unknown)=>{
  const points=(Array.isArray(raw)?raw:[raw]) as {dataIndex:number;seriesIndex:number}[]
  const index=points[0]?.dataIndex??0
  return [chart.xAxis.data[index],...points.filter(p=>chart.series[p.seriesIndex]).map(p=>`${chart.series[p.seriesIndex]!.name}：${chart.series[p.seriesIndex]!.data[index]?.toLocaleString()??'—'}`)].join('\n')
 }}}
}
