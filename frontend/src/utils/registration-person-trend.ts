import { departmentChartColor } from './department-chart-colors'
import type { LocalAnalyticsResult } from '@/api/local-dashboard-analytics'
import { departmentMonthlyTrend } from './department-monthly-trend'
import { SALESPERSON_TREND_COLORS } from './salesperson-monthly-trend'
import { uiText } from '@/i18n/ui-text'

export function registrationPersonTrend(result:LocalAnalyticsResult,range:{from:string;to:string},grain:'month'|'week'='month'){
 const department=result.departments.find(d=>d.id===result.selectedDepartmentId)
 const facts=grain==='week'?result.registrationPersonWeekly:result.registrationPersonMonthly
 if(result.chartId!=='registrations'||!department||department.name==='营销中心'||result.summaryOnly||!facts)return undefined
 const people=(result.chartLayout?.people??[]).filter(p=>p.departmentId===department.id).slice().sort((a,b)=>a.id.localeCompare(b.id,'en'))
 const groups=[{id:'department-total',name:uiText(department.name),color:departmentChartColor(department.name)},...people.map((p,i)=>({id:p.id,name:p.englishName||p.name||p.id,color:SALESPERSON_TREND_COLORS[(p.trendColorIndex??i)%6]!}))]
 const total=(result.departmentSummary?.rows??result.rows).filter(r=>r.dimension===grain).map(r=>({id:r.id,departmentId:'department-total',amount:String(r.registrationCount??r.orderCount),orderCount:r.registrationCount??r.orderCount}))
 const monthly=[...total,...facts.filter(r=>people.some(p=>p.id===r.personId)).map(r=>({id:r.id,departmentId:r.personId,amount:String(r.registrationCount),orderCount:r.registrationCount}))]
 const chart=departmentMonthlyTrend(result,range,'line',{groups,monthly},grain)!
 return {...chart,yAxis:{type:'value' as const,minInterval:1},tooltip:{trigger:'axis' as const,confine:true,renderMode:'richText' as const,formatter:(raw:unknown)=>{
  const points=(Array.isArray(raw)?raw:[raw]) as {dataIndex:number;seriesIndex:number}[]
  const index=points[0]?.dataIndex??0
  return [chart.xAxis.data[index],...points.filter(p=>chart.series[p.seriesIndex]).map(p=>`${chart.series[p.seriesIndex]!.name}：${chart.series[p.seriesIndex]!.data[index]??'—'} ${uiText('注册客户')}`)].join('\n')
 }}}
}
