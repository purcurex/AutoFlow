import { describe,it,expect } from 'vitest'
import { departmentMonthlyTrend } from '@/utils/department-monthly-trend'
const departments=['一','二','三','四'].map((n,i)=>({id:`d${i}`,name:`业务${n}部`}))
const input:any={chartId:'department_receipts',selectedDepartmentId:'m',departments:[{id:'m',name:'营销中心'},...departments],chartLayout:{departments},rows:[{dimension:'month',id:'2026-11',currency:'USD',amount:'100',orderCount:3}],departmentMonthly:[{id:'2026-11',departmentId:'d0',amount:'60',fulfillmentAmount:'50',fullStockAmount:'10',orderCount:2},{id:'2026-11',departmentId:'d1',amount:'40',orderCount:1}]}
describe('marketing department monthly comparison',()=>{
 it('retains independent total and four department series on one complete month axis',()=>{
  const chart=departmentMonthlyTrend(input,{from:'2026-10-01',to:'2026-12-07'})!
  expect(chart.series).toHaveLength(5)
  expect(chart.series.every(s=>s.type==='line')).toBe(true)
  expect(chart.xAxis.data).toEqual(['2026-10','2026-11','2026-12'])
  expect(chart.series.map(s=>s.data)).toEqual([[0,100,0],[0,60,0],[0,40,0],[0,0,0],[0,0,0]])
  const tip=chart.tooltip.formatter([{dataIndex:1}])
  expect(tip).toContain('业务一部');expect(tip).toContain('$60.00');expect(tip).toContain('$10.00')
 })
 it('does not expand a selected department or substitute missing API data',()=>{
  expect(departmentMonthlyTrend({...input,selectedDepartmentId:'d0'},{from:'2026-11-01',to:'2026-11-30'})).toBeUndefined()
  expect(departmentMonthlyTrend({...input,departmentMonthly:undefined},{from:'2026-11-01',to:'2026-11-30'})).toBeUndefined()
 })
 it('preserves unknown amounts and only uses authorized departments',()=>{
  const chart=departmentMonthlyTrend({...input,chartLayout:{departments:[departments[0]]},departmentMonthly:[{id:'2026-11',departmentId:'d0',amount:null}]},{from:'2026-11-01',to:'2026-11-30'})!
  expect(chart.series).toHaveLength(2);expect(chart.series[1]!.data).toEqual([null])
 })
})

it('groups five distinct non-stacked bars in each of six calendar months',()=>{
 const chart=departmentMonthlyTrend(input,{from:'2026-07-01',to:'2026-12-07'},'bar')!
 expect(chart.xAxis.data).toEqual(['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12'])
 expect(chart.series).toHaveLength(5)
 for(const series of chart.series){expect(series.type).toBe('bar');expect(series.data).toHaveLength(6);expect(series).not.toHaveProperty('stack')}
 expect(new Set(chart.series.map(series=>series.itemStyle?.color)).size).toBe(5)
})

it('builds two warehouse bars for each month without converting unknown amounts to zero',async()=>{
 const {warehouseMonthlyTrend}=await import('@/utils/warehouse-monthly-trend')
 const chart=warehouseMonthlyTrend({...input,warehouseMonthly:[{id:'2026-11',warehouseCode:'HZ',amount:'60',orderCount:2},{id:'2026-11',warehouseCode:'SZ',amount:null,orderCount:1}]} as any,{from:'2026-07-01',to:'2026-12-07'})!
 expect(chart.xAxis.data).toHaveLength(6)
 expect(chart.series.map(s=>s.name)).toEqual(['杭州仓','深圳仓'])
 expect(chart.series.map(s=>s.data[4])).toEqual([60,null])
 expect(chart.series.every(s=>s.type==='bar'&&s.data.length===6)).toBe(true)
})

it('shows only the hovered department bar with compact amount labels',()=>{
 const chart=departmentMonthlyTrend(input,{from:'2026-11-01',to:'2026-11-30'},'bar')!
 expect(chart.tooltip.trigger).toBe('item')
 const tip=chart.tooltip.formatter({dataIndex:0,seriesIndex:1})
 expect(tip).toContain('业务一部');expect(tip).toContain('$60.00')
 expect(tip).toContain('订单：$50.00');expect(tip).toContain('备货：$10.00')
 expect(tip).not.toContain('营销中心');expect(tip).not.toContain('业务二部')
 expect(tip).not.toContain('订单金额');expect(tip).not.toContain('备货金额')
})
it('shows only the hovered warehouse bar',async()=>{
 const {warehouseMonthlyTrend}=await import('@/utils/warehouse-monthly-trend')
 const chart=warehouseMonthlyTrend({...input,warehouseMonthly:[{id:'2026-11',warehouseCode:'HZ',amount:'60',fulfillmentAmount:'50',fullStockAmount:'10',orderCount:2},{id:'2026-11',warehouseCode:'SZ',amount:'40',orderCount:1}]} as any,{from:'2026-11-01',to:'2026-11-30'})!
 expect(chart.tooltip.trigger).toBe('item')
 const tip=chart.tooltip.formatter({dataIndex:0,seriesIndex:0})
 expect(tip).toContain('杭州仓');expect(tip).not.toContain('深圳仓')
 expect(tip).toContain('订单：$50.00');expect(tip).toContain('备货：$10.00')
})

it('renders four Saturday weeks with five bars and the same monthly colors',()=>{
 const weekly={...input,rows:[{...input.rows[0],dimension:'week',id:'2026-12-05'}],departmentWeekly:[{id:'2026-12-05',departmentId:'d0',amount:'60',orderCount:2}]}
 const chart=departmentMonthlyTrend(weekly,{from:'2026-11-14',to:'2026-12-07'},'bar',undefined,'week')!
 expect(chart.xAxis.data).toHaveLength(4)
 expect(chart.series.map(s=>s.data)).toEqual([[0,0,0,100],[0,0,0,60],[0,0,0,0],[0,0,0,0],[0,0,0,0]])
 const monthly=departmentMonthlyTrend(input,{from:'2026-07-01',to:'2026-12-07'},'bar')!
 expect(chart.series.map(s=>s.itemStyle.color)).toEqual(monthly.series.map(s=>s.itemStyle.color))
})

it('uses compact month/day week axis labels while retaining full dates in tooltips',()=>{
 const chart=departmentMonthlyTrend({...input,departmentWeekly:[]},{from:'2026-11-14',to:'2026-12-07'},'bar',undefined,'week')!
 expect(chart.xAxis.axisLabel.formatter(chart.xAxis.data[0]!)).toBe('11/14–11/20')
 expect(chart.xAxis.axisLabel.formatter(chart.xAxis.data[3]!)).toBe('12/05–12/07')
 expect(chart.tooltip.formatter({dataIndex:0,seriesIndex:0})).toContain('2026-11-14 ~ 2026-11-20')
})

it('assigns the same explicit color to department lines, nodes and bars',()=>{
 const range={from:'2026-07-01',to:'2026-12-07'}
 const lines=departmentMonthlyTrend(input,range,'line')!,bars=departmentMonthlyTrend(input,range,'bar')!
 lines.series.forEach((line,i)=>{
  expect(line.lineStyle).toMatchObject({color:bars.series[i]!.itemStyle.color})
  expect(line.itemStyle.color).toBe(bars.series[i]!.itemStyle.color)
 })
})
