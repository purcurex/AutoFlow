import type { EChartsCoreOption } from 'echarts/core'

/** Keep original series/data indexes: paging changes only the visible category window. */
export function mobileChartPage(option:EChartsCoreOption, page:number) {
 const axis=Array.isArray(option.xAxis)?option.xAxis[0]:option.xAxis
 const count=axis?.type==='category'&&Array.isArray(axis.data)?axis.data.length:0
 const series=Array.isArray(option.series)?option.series:option.series?[option.series]:[]
 const bars=series.filter((item:any)=>item.type==='bar'||item.type==='custom'&&item.coordinateSystem==='cartesian2d').length
 const size=bars>3?3:bars?5:7
 const pages=Math.max(1,Math.ceil(count/size))
 const current=Math.max(0,Math.min(page,pages-1)), start=current*size, end=Math.min(count-1,start+size-1)
 const shortDate=(value:string)=>String(value).replace(/\b\d{4}-(\d{2}-\d{2})\b/g,'$1').replace(/\b\d{4}-(\d{2})\b/g,'$1月')
 const patchAxis=(item:any)=>({...item,axisLabel:{...item.axisLabel,fontSize:10,rotate:0,hideOverlap:true,formatter:item.axisLabel?.formatter??shortDate,width:Math.max(40,Math.floor(260/Math.min(size,count||1))),overflow:'truncate'}})
 const grids=Array.isArray(option.grid)?option.grid:[option.grid??{}]
 const legends=Array.isArray(option.legend)?option.legend:option.legend?[option.legend]:[]
 const tooltips=Array.isArray(option.tooltip)?option.tooltip:option.tooltip?[option.tooltip]:[]
 const compact=(value:number)=>Math.abs(value)>=1000000?`${+(value/1000000).toFixed(1)}M`:Math.abs(value)>=1000?`${+(value/1000).toFixed(1)}k`:`${value}`
 const yAxes=Array.isArray(option.yAxis)?option.yAxis:option.yAxis?[option.yAxis]:[]
 const adapted:EChartsCoreOption={...option,
  grid:grids.map((item:any)=>({...item,left:8,right:12,top:32,bottom:legends.some((l:any)=>l.show!==false)?44:22,containLabel:true})),
  xAxis:Array.isArray(option.xAxis)?option.xAxis.map(patchAxis):axis?patchAxis(axis):undefined,
  yAxis:yAxes.map((item:any)=>({...item,axisLabel:{...item.axisLabel,fontSize:10,...(item.type==='value'?{formatter:compact}:{})},nameTextStyle:{...item.nameTextStyle,fontSize:10}})),
  legend:legends.map((item:any)=>({...item,type:'scroll',orient:'horizontal',top:undefined,bottom:0,left:8,right:8,itemWidth:10,itemHeight:8,itemGap:10,textStyle:{...item.textStyle,fontSize:10}})),
  tooltip:tooltips.map((item:any)=>({...item,confine:true,triggerOn:'click',textStyle:{...item.textStyle,fontSize:11}})),
  // Hidden dataZoom retains ECharts' original dataIndex used by detail navigation.
  dataZoom:count>size?[{type:'slider',show:false,xAxisIndex:0,filterMode:'filter',startValue:start,endValue:end}]:[],
 }
 return {option:adapted,pages,current,start,end,count}
}
