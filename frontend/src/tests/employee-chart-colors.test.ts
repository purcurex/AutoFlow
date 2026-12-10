import {employeeIdentityColor} from '@/utils/employee-chart-colors'
import {comparisonChart} from '@/utils/analytics-comparison'
import {volumeColor} from '@/utils/order-volume'
import {departmentChartColor} from '@/utils/department-chart-colors'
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

it('reserves every department hue exclusively for totals in all eight themes',()=>{
 const departments=['营销中心','业务一部','业务二部','业务三部','业务四部']
 for(const palette of ['blue','purple','green','orange'] as const)for(const dark of [false,true]){
  const chart:any=applyChartTheme({series:[...departments.map(name=>({type:'bar',itemStyle:{color:departmentChartColor(name)},data:[1]})),...EMPLOYEE_COLORS.map(color=>({type:'bar',itemStyle:{color},data:[1]}))]},dark,palette)
  const totals=chart.series.slice(0,departments.length).map((s:any)=>s.itemStyle.color)
  for(const series of chart.series.slice(departments.length))expect(totals).not.toContain(series.itemStyle.color)
 }
})

it('keeps unindexed employee comparisons and legacy volume bars out of department colors',()=>{
 const range={from:'2026-11-01',to:'2026-11-30'}
 const chart=comparisonChart({chartId:'salesperson_receipts',rows:[rows[1]],comparison:{available:true,mode:'month',current:range,previous:{from:'2026-10-01',to:'2026-10-31'},previousData:{rows:[rows[1]]}}} as any,'person','amount',true)!
 for(const series of chart.series){
  expect((series.data[0] as any).itemStyle.color).toBe(employeeIdentityColor('p'))
 }
 expect(EMPLOYEE_COLORS).toContain(volumeColor({id:'person:p',kind:'detail'}))
})
