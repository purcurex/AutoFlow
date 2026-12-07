import {it,expect} from 'vitest'
import {salespersonGroupedChart,stableSalespersonRows} from '@/utils/salesperson-revenue-chart'
import {salespersonMonthlyTrend} from '@/utils/salesperson-monthly-trend'
import {applyChartTheme} from '@/utils/chartTheme'
import {EMPLOYEE_COLORS,EMPLOYEE_DARK_COLORS} from '@/utils/employee-chart-colors'
const layout={departments:[{id:'d',name:'业务一部'}],people:[{id:'p',name:'Alex',englishName:'Alex',departmentId:'d',trendColorIndex:3}]}
const rows:any[]=[{dimension:'department',id:'d',label:'业务一部',currency:'USD',amount:'10',orderCount:1,quantity:'1'},{dimension:'person',id:'p',label:'Alex',departmentId:'d',englishName:'Alex',currency:'USD',amount:'10',orderCount:1,quantity:'1'}]
it.each(['amount','orders'] as const)('matches %s employee bars to monthly lines in every palette and mode',metric=>{
 const bar=salespersonGroupedChart(stableSalespersonRows(rows,layout),metric).option
 const trend=salespersonMonthlyTrend({chartId:'salesperson_receipts',selectedDepartmentId:'d',departments:layout.departments,chartLayout:layout,rows:[],personMonthly:[]} as any,{from:'2026-11-01',to:'2026-11-30'})!
 for(const palette of ['blue','purple','green','orange'] as const)for(const dark of [false,true]){
  const b:any=applyChartTheme(bar,dark,palette),t:any=applyChartTheme(trend,dark,palette)
  expect(b.series[0].data[1].itemStyle.color).toBe(t.series[1].lineStyle.color)
  expect(b.series[0].data[1].itemStyle.color).toBe((dark?EMPLOYEE_DARK_COLORS:EMPLOYEE_COLORS)[3])
 }
 expect((bar.series as any)[0].data[1].itemStyle.color).toBe(EMPLOYEE_COLORS[3])
})
