import type {LocalAnalyticsResult} from '@/api/local-dashboard-analytics'
import {departmentMonthlyTrend} from './department-monthly-trend'
import {EMPLOYEE_COLORS} from './employee-chart-colors'

export function customerRevenueTrend(result:LocalAnalyticsResult,range:{from:string;to:string},grain:'month'|'week'='month'){
 const department=result.departments.find(d=>d.id===result.selectedDepartmentId)
 if(result.chartId!=='customer_orders'||result.summaryOnly||!department||department.name==='营销中心'||!result.customerRevenueTop?.length)return undefined
 const customers=result.customerRevenueTop.slice(0,5)
 const name=(c:typeof customers[number])=>c.customerName?.trim()||c.customerId
 const groups=customers.map((c,i)=>({id:c.customerId,name:customers.filter(x=>name(x)===name(c)).length>1?`${name(c)} (${c.customerId})`:name(c),color:EMPLOYEE_COLORS[i]!}))
 const monthly=customers.flatMap(c=>c.periods.filter(p=>p.grain===grain).map(p=>({...p,departmentId:c.customerId})))
 return departmentMonthlyTrend(result,range,'line',{groups,monthly},grain)
}
