import type { LocalAnalyticsResult } from '@/api/local-dashboard-analytics'
import { departmentMonthlyTrend } from './department-monthly-trend'
import { warehouseName } from './warehouse'
import { uiText } from '@/i18n/ui-text'

/** Reuse the complete calendar axis and money tooltip, with independent warehouse totals. */
export function warehouseMonthlyTrend(result:LocalAnalyticsResult,range:{from:string;to:string},grain:'month'|'week'='month',includeTotal=false){
 const source=grain==='week'?result.warehouseWeekly:result.warehouseMonthly
 if(!source)return undefined
 const warehouses=[{id:'HZ',name:uiText('杭州仓'),canonical:'HangZhou',color:includeTotal?'#00b894':'#287bb5'},{id:'SZ',name:uiText('深圳仓'),canonical:'ShenZhen',color:'#ef6c35'}]
 const monthly=warehouses.flatMap(w=>{
  const months=new Map<string,NonNullable<LocalAnalyticsResult['departmentMonthly']>[number]>()
  for(const row of source){
   if(warehouseName(row.warehouseCode)!==w.canonical)continue
   const previous=months.get(row.id)
   const add=(a:string|null|undefined,b:string|null|undefined)=>a==null||b==null?null:String(Number(a)+Number(b))
   months.set(row.id,previous?{...previous,amount:add(previous.amount,row.amount),fulfillmentAmount:add(previous.fulfillmentAmount,row.fulfillmentAmount),fullStockAmount:add(previous.fullStockAmount,row.fullStockAmount),orderCount:previous.orderCount+row.orderCount}:{...row,departmentId:w.id})
  }
  return [...months.values()]
 })
 const groups=includeTotal?[{id:'total',name:uiText('收款合计'),canonical:'',color:'#287bb5'},...warehouses]:warehouses
 if(includeTotal)monthly.unshift(...result.rows.filter(r=>r.dimension===grain&&r.currency==='USD').map(r=>({...r,departmentId:'total'})))
 return departmentMonthlyTrend(result,range,includeTotal?'line':'bar',{groups,monthly},grain)
}
