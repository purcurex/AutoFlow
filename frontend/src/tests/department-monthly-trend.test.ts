import { describe,it,expect } from 'vitest'
import { departmentMonthlyTrend } from '@/utils/department-monthly-trend'
const departments=['一','二','三','四'].map((n,i)=>({id:`d${i}`,name:`业务${n}部`}))
const input:any={chartId:'department_receipts',selectedDepartmentId:'m',departments:[{id:'m',name:'营销中心'},...departments],chartLayout:{departments},rows:[{dimension:'month',id:'2026-11',currency:'USD',amount:'100',orderCount:3}],departmentMonthly:[{id:'2026-11',departmentId:'d0',amount:'60',fulfillmentAmount:'50',fullStockAmount:'10',orderCount:2},{id:'2026-11',departmentId:'d1',amount:'40',orderCount:1}]}
describe('marketing department monthly comparison',()=>{
 it('retains independent total and four department series on one complete month axis',()=>{
  const chart=departmentMonthlyTrend(input,{from:'2026-10-01',to:'2026-12-07'})!
  expect(chart.series).toHaveLength(5)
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
