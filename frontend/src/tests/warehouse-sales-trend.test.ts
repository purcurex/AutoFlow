import {it,expect} from 'vitest'
import {warehouseMonthlyTrend} from '@/utils/warehouse-monthly-trend'
const value:any={chartId:'salesperson_receipts',departments:[],rows:[{dimension:'month',id:'2026-11',currency:'USD',amount:'100',orderCount:3}],warehouseMonthly:[{id:'2026-11',warehouseCode:'HangZhou',amount:'60',orderCount:1},{id:'2026-11',warehouseCode:'ShenZhen',amount:'30',orderCount:1},{id:'2026-11',warehouseCode:'unknown',amount:'10',orderCount:1}]}
it('adds independent warehouse curves and keeps unknown warehouses in the unchanged total',()=>{
 const chart=warehouseMonthlyTrend(value,{from:'2026-10-01',to:'2026-12-07'},'month',true)!
 expect(chart.series.map(s=>s.data)).toEqual([[0,100,0],[0,60,0],[0,30,0]])
 expect(chart.series.every(s=>s.type==='line')).toBe(true)
 expect(new Set(chart.series.map(s=>s.lineStyle.color)).size).toBe(3)
})
it('supports weekly curves and retains the original two-bar warehouse chart',()=>{
 const r={...value,rows:[{dimension:'week',id:'2026-11-28',currency:'USD',amount:'90',orderCount:2}],warehouseWeekly:value.warehouseMonthly.slice(0,2).map((r:any)=>({...r,id:'2026-11-28'}))}
 const chart=warehouseMonthlyTrend(r,{from:'2026-11-14',to:'2026-12-07'},'week',true)!
 expect(chart.series.map(s=>s.data)).toEqual([[0,0,90,0],[0,0,60,0],[0,0,30,0]])
 expect(warehouseMonthlyTrend(value,{from:'2026-11-01',to:'2026-11-30'})!.series.every(s=>s.type==='bar')).toBe(true)
})
