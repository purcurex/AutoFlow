import type { LocalAnalyticsResult } from '@/api/local-dashboard-analytics'
import { uiText } from '@/i18n/ui-text'

/** Rankings and monthly counts share the server's authorized, filtered snapshot. */
export function customerMonthlyTrend(result: LocalAnalyticsResult, range: { from: string; to: string }) {
 if(result.chartId!=='customer_orders'||result.summaryOnly||result.comparison||result.departments.find(d=>d.id===result.selectedDepartmentId)?.name!=='营销中心'||!result.customerMonthlyTop?.length)return undefined
 const months:string[]=[]
 const cursor=new Date(`${range.from.slice(0,7)}-01T00:00:00Z`)
 while(cursor.toISOString().slice(0,7)<=range.to.slice(0,7)){
  months.push(cursor.toISOString().slice(0,7));cursor.setUTCMonth(cursor.getUTCMonth()+1)
 }
 const customers=result.customerMonthlyTop.slice(0,5)
 const name=(c:typeof customers[number])=>c.customerName?.trim()||c.customerId
 const series=customers.map(customer=>({
  id:customer.customerId,name:customers.filter(c=>name(c)===name(customer)).length>1?`${name(customer)} (${customer.customerId})`:name(customer),
  type:'line' as const,smooth:false,connectNulls:false,showSymbol:true,symbolSize:6,lineStyle:{width:2},emphasis:{focus:'series' as const},
  data:months.map(month=>customer.months.find(row=>row.id===month)?.orderCount??0),
 }))
 return {
  legend:{show:true,type:'scroll' as const,top:0,data:series.map(s=>s.name),textStyle:{width:150,overflow:'truncate' as const},tooltip:{show:true}},
  grid:{left:16,right:24,top:52,bottom:32,containLabel:true},
  tooltip:{trigger:'axis' as const,renderMode:'richText' as const,formatter:(raw:unknown)=>{
   const index=((Array.isArray(raw)?raw[0]:raw) as {dataIndex?:number}|undefined)?.dataIndex??0
   return [months[index],...series.map(s=>`${s.name}：${(s.data[index]??0).toLocaleString()}${uiText(' 笔')}`)].join('\n')
  }},
  xAxis:{type:'category' as const,data:months},yAxis:{type:'value' as const,min:0,minInterval:1},series,
 }
}
