import { departmentChartColor } from './department-chart-colors'
import type { LocalAnalyticsResult } from '@/api/local-dashboard-analytics'
import { departmentMonthlyTrend } from './department-monthly-trend'
import { uiText } from '@/i18n/ui-text'

import { EMPLOYEE_COLORS } from './employee-chart-colors'
export const SALESPERSON_TREND_COLORS=EMPLOYEE_COLORS
/** Use the full authorized department roster, never the monthly revenue ranking. */
export function salespersonMonthlyTrend(result:LocalAnalyticsResult,range:{from:string;to:string},grain:'month'|'week'='month'){
 const facts=grain==='week'?result.personWeekly:result.personMonthly
 const department=result.departments.find(d=>d.id===result.selectedDepartmentId)
 if(result.chartId!=='salesperson_receipts'||!department||department.name==='营销中心'||result.summaryOnly||!facts)return undefined
 const people=(result.chartLayout?.people??[]).filter(p=>p.departmentId===department.id).slice().sort((a,b)=>a.id.localeCompare(b.id,'en'))
 const groups=[{id:'department-total',name:uiText(department.name),color:departmentChartColor(department.name)},...people.map((p,i)=>({id:p.id,name:p.englishName||p.name||p.id,color:SALESPERSON_TREND_COLORS[(p.trendColorIndex??i)%6]!}))]
 const total=(result.departmentSummary?.rows??result.rows).filter(r=>r.dimension===grain&&r.currency==='USD').map(r=>({...r,departmentId:'department-total'}))
 const monthly=[...total,...facts.filter(r=>people.some(p=>p.id===r.personId)).map(r=>({...r,departmentId:r.personId}))]
 return departmentMonthlyTrend(result,range,'line',{groups,monthly},grain)
}
