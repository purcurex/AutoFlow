import { describe,it,expect } from 'vitest'
import { applyChartTheme } from '@/utils/chartTheme'
import { customerMonthlyTrend } from '@/utils/customer-monthly-trend'
const input:any={chartId:'customer_orders',summaryOnly:false,selectedDepartmentId:'m',departments:[{id:'m',name:'营销中心'}],customerMonthlyTop:[
 {customerId:'a',customerName:'Same',orderCount:8,months:[{id:'2026-11',orderCount:8}]},
 {customerId:'b',customerName:'Same',orderCount:3,months:[{id:'2026-10',orderCount:3}]},
]}
const range={from:'2026-10-01',to:'2026-12-07'}
describe('top customer monthly orders',()=>{
 it('uses complete months, distinct identities and different colors without money axes',()=>{
  const chart=customerMonthlyTrend(input,range)!
  expect(chart.xAxis.data).toEqual(['2026-10','2026-11','2026-12'])
  expect(chart.series.map(s=>s.data)).toEqual([[0,8,0],[3,0,0]])
  expect(new Set(chart.series.map(s=>s.name)).size).toBe(2)
  for(const palette of ['blue','green','purple','orange'] as const)for(const dark of [false,true])expect(new Set((applyChartTheme(chart,dark,palette).color as string[]).slice(0,5)).size).toBe(5)
  expect(chart.yAxis.minInterval).toBe(1)
  expect(chart.tooltip.formatter([{dataIndex:1}])).toContain('8')
  expect(chart.tooltip.formatter([{dataIndex:1}])).not.toContain('$')
 })
 it('never expands summary access or other views, and hides missing data',()=>{
  for(const patch of [{summaryOnly:true},{selectedDepartmentId:'d1'},{chartId:'department_receipts'},{customerMonthlyTop:undefined},{customerMonthlyTop:[]},{comparison:{}}])expect(customerMonthlyTrend({...input,...patch},range)).toBeUndefined()
 })
})
