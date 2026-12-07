import {it,expect} from 'vitest'
import {salespersonMonthlyTrend} from '@/utils/salesperson-monthly-trend'
const input:any={chartId:'salesperson_receipts',selectedDepartmentId:'d',departments:[{id:'m',name:'营销中心'},{id:'d',name:'业务一部'}],chartLayout:{people:[{id:'2',name:'B',departmentId:'d',trendColorIndex:1},{id:'1',name:'A',departmentId:'d',trendColorIndex:0}]},rows:[{dimension:'month',id:'2026-11',currency:'USD',amount:'30',orderCount:2}],personMonthly:[{id:'2026-11',personId:'1',amount:'10',orderCount:1},{id:'2026-11',personId:'2',amount:'20',orderCount:1}]}
it('shows total and independent employee curves, filling empty months',()=>{
 const chart=salespersonMonthlyTrend(input,{from:'2026-10-01',to:'2026-12-07'})!
 expect(chart.series.map(s=>s.data)).toEqual([[0,30,0],[0,10,0],[0,20,0]])
 expect(new Set(chart.series.map(s=>s.itemStyle.color)).size).toBe(3)
 const other=salespersonMonthlyTrend({...input,chartLayout:{people:[...input.chartLayout.people].reverse()},personMonthly:[]},{from:'2026-12-01',to:'2026-12-07'})!
 expect(other.series.map(s=>[s.id,s.itemStyle.color])).toEqual(chart.series.map(s=>[s.id,s.itemStyle.color]))
 const own=salespersonMonthlyTrend({...input,chartLayout:{people:[input.chartLayout.people[0]]}},{from:'2026-11-01',to:'2026-11-30'})!
 expect(own.series[1]!.itemStyle.color).toBe(chart.series[2]!.itemStyle.color)
})
it('keeps marketing, summary-only and legacy responses unchanged',()=>{
 for(const extra of [{selectedDepartmentId:'m'},{summaryOnly:true},{personMonthly:undefined}])expect(salespersonMonthlyTrend({...input,...extra},{from:'2026-11-01',to:'2026-11-30'})).toBeUndefined()
})
