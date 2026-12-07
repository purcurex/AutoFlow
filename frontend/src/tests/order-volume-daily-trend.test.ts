import {it,expect} from 'vitest'
import {orderVolumeDailyTrend} from '@/utils/order-volume-daily-trend'
const data:any={chartId:'order_volume',warehouseDaily:[{id:'2026-12-05',warehouseCode:'01',orderCount:2,quantity:'3'},{id:'2026-12-05',warehouseCode:'HNDGLB',orderCount:4,quantity:'6'}]}
it('fills a Saturday to Friday week and splits warehouse counts',()=>{
 const c=orderVolumeDailyTrend(data,{from:'2026-12-05',to:'2026-12-11'},false)!
 expect(c.xAxis.data).toHaveLength(7)
 expect(c.series.map(s=>s.data[0])).toEqual([6,2,4])
 expect(c.series[0]!.data[1]).toBe(0)
 expect(orderVolumeDailyTrend(data,{from:'2026-12-05',to:'2026-12-07'},false)!.xAxis.data).toHaveLength(3)
})
it('shows the whole calendar month but leaves future days unknown',()=>{
 const c=orderVolumeDailyTrend(data,{from:'2026-12-01',to:'2026-12-07'},true)!
 expect(c.xAxis.data).toHaveLength(31)
 expect(c.series[0]!.data[4]).toBe(6)
 expect(c.series[0]!.data[6]).toBe(0)
 expect(c.series[0]!.data[7]).toBeNull()
 expect(c.xAxis.axisLabel.formatter('2026-12-05')).toBe('12/05')
})
