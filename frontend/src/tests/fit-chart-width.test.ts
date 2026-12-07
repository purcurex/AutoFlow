import {it,expect} from 'vitest'
import {fitChartWidth} from '@/utils/fit-chart-width'
it.each([320,390,768,1440,2560])('fits grouped and comparison bars within %i px without losing categories',width=>{
 const data=Array.from({length:60},(_,i)=>i)
 const option:any={xAxis:{type:'category',data},series:[{type:'bar',barWidth:24,data},{type:'bar',barWidth:12,data}],tooltip:{formatter:()=>''}}
 const fitted:any=fitChartWidth(option,width)
 expect(fitted.xAxis[0].data).toEqual(data)
 expect(fitted.xAxis[0].axisLabel).toMatchObject({interval:'auto',hideOverlap:true})
 expect(fitted.series[0].data).toEqual(data)
 expect(fitted.series.reduce((n:number,s:any)=>n+s.barWidth,0)*60).toBeLessThanOrEqual(width-104)
 expect(fitted.tooltip.confine).toBe(true)
 expect(option.series[0].barWidth).toBe(24)
 expect(fitted.dataZoom).toBeUndefined()
})
