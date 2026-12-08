import { describe, expect, it } from 'vitest'
import { departmentChartColor } from '@/utils/department-chart-colors'
import { departmentMonthlyTrend } from '@/utils/department-monthly-trend'
import { salespersonGroupedChart } from '@/utils/salesperson-revenue-chart'
import { comparisonChart } from '@/utils/analytics-comparison'
import { applyChartTheme } from '@/utils/chartTheme'
import { volumeColor } from '@/utils/order-volume'
const departments = ['业务一部','业务二部','业务三部','业务四部'].map((name,i)=>({id:`d${i}`,name}))
const row = (d:typeof departments[number]) => ({dimension:'department',id:d.id,label:d.name,currency:'USD',amount:'20',orderCount:2,quantity:'3'})
const reference:any = {chartId:'department_receipts',selectedDepartmentId:'m',departments:[{id:'m',name:'营销中心'},...departments],rows:[],departmentMonthly:[],chartLayout:{departments}}
const range = {from:'2026-11-01',to:'2026-11-30'}
describe('department identity colors',()=>{
 it('keeps Chinese and English labels equivalent, with neutral unknowns',()=>{
  departments.forEach((d,i)=>expect(departmentChartColor(`Sales Department ${i+1}`)).toBe(departmentChartColor(d.name)))
  expect(departmentChartColor('Sales & Marketing')).toBe(departmentChartColor('营销中心'))
  expect(departmentChartColor('未知部门')).toBe('#8793a7')
 })
 it.each(['amount','orders','quantity','registrations'] as const)('matches %s subtotal bars to department performance after filtering, reordering and theme changes',metric=>{
  for(const chosen of [departments.slice().reverse(),[departments[2]!]]){
   const grouped = salespersonGroupedChart(chosen.map(row),metric).option
   for(const palette of ['blue','purple','green','orange'] as const)for(const dark of [false,true]){
    const expected:any = applyChartTheme(departmentMonthlyTrend(reference,range,'bar')!,dark,palette)
    const actual:any = applyChartTheme(grouped,dark,palette)
    actual.xAxis.data.forEach((name:string,i:number)=>{
     if(!name)return
     expect(actual.series[0].data[i].itemStyle.color).toBe(expected.series.find((s:any)=>s.name===name).itemStyle.color)
    })
   }
  }
 })
 it.each(['week','month'] as const)('uses identical department hues for both %s comparison periods',mode=>{
  const input:any={...reference,rows:departments.map(row),comparison:{available:true,mode,current:{...range},previous:{from:'2026-10-01',to:'2026-10-31'},previousData:{rows:departments.map(row)}}}
  const chart=comparisonChart(input,'department','amount',true)!
  for(const [i,d] of departments.entries()){
   const prior:any=chart.series[0]!.data[i],current:any=chart.series[1]!.data[i]
   expect(prior.itemStyle.color).toBe(departmentChartColor(d.name))
   expect(current.itemStyle.color).toBe(prior.itemStyle.color)
   expect(prior.itemStyle.opacity).toBe(0.45)
   expect(current.itemStyle.opacity).toBe(1)
  }
 })
 it('colors legacy department series without recoloring employee series',()=>{
  expect(volumeColor({id:'department:d2',kind:'detail',label:'业务二部'})).toBe(departmentChartColor('业务二部'))
  expect(volumeColor({id:'person:p',kind:'detail',label:'业务二部'})).toBe(volumeColor({id:'person:p',kind:'detail',label:'Alex'}))
 })
})
