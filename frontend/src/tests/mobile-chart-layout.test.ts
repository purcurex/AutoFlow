import {expect,it} from 'vitest'
import {mobileChartPage} from '@/mobile/chart-layout'
it('pages every category without dropping source points or changing detail indexes',()=>{
 const series=[{type:'bar',data:Array.from({length:12},(_,i)=>i)}]
 const source={xAxis:{type:'category',data:series[0]!.data.map(String)},yAxis:{type:'value'},series}
 const first=mobileChartPage(source,0),last=mobileChartPage(source,2)
 expect(first.pages).toBe(3);expect(first.option.dataZoom).toEqual([expect.objectContaining({show:false,startValue:0,endValue:4})])
 expect(last.option.dataZoom).toEqual([expect.objectContaining({startValue:10,endValue:11})])
 expect(last.option.series).toBe(series);expect(source).not.toHaveProperty('dataZoom')
})
it('keeps dense multi-series charts within three categories and clamps the last page',()=>{
 const source={xAxis:{type:'category',data:['a','b','c','d']},series:Array.from({length:9},()=>({type:'bar',data:[1,2,3,4]}))}
 const page=mobileChartPage(source,100);expect(page.current).toBe(1);expect(page.start).toBe(3);expect(page.end).toBe(3)
})
it('does not add paging to a small chart and removes drag sliders',()=>{
 const page=mobileChartPage({xAxis:{type:'category',data:['a','b']},dataZoom:[{type:'slider'}]},0)
 expect(page.pages).toBe(1);expect(page.option.dataZoom).toEqual([])
})
it('pages independently ranked country bars without rewriting series or period indexes',()=>{
 const series=Array.from({length:13},()=>({type:'custom',coordinateSystem:'cartesian2d',data:[[0,10],[1,20],[2,30],[3,40]]}))
 const page=mobileChartPage({xAxis:{type:'category',data:['a','b','c','d']},series},1)
 expect(page.pages).toBe(2);expect(page.start).toBe(3);expect(page.end).toBe(3)
 expect(page.option.series).toBe(series)
})
