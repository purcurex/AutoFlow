import type { EChartsCoreOption } from 'echarts/core'

/** Fit categories to the available canvas without filtering data or changing click indexes. */
export function fitChartWidth(option:EChartsCoreOption,width:number,allCategoryLabels=false):EChartsCoreOption{
 const axes=Array.isArray(option.xAxis)?option.xAxis:option.xAxis?[option.xAxis]:[]
 const count=Math.max(1,...axes.map((axis:any)=>Array.isArray(axis.data)?axis.data.length:0))
 const available=Math.max(80,width-104),slot=available/count
 const xAxis=axes.map((axis:any)=>axis.type==='category'?{...axis,axisLabel:{...axis.axisLabel,interval:'auto',hideOverlap:true,rotate:0,fontSize:width<600?10:12,width:Math.max(Array.isArray(axis.data)&&axis.data.some((label:unknown)=>typeof label==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(label))?46:28,Math.min(100,slot-4)),overflow:'truncate',...(allCategoryLabels?{interval:0,hideOverlap:false,rotate:slot<55?90:0,width:slot<55?110:Math.max(24,slot-6),overflow:slot<55?'truncate':'break',lineHeight:14,height:slot<55?14:42,showMinLabel:true,showMaxLabel:true}: {})}}:axis)
 const rows=Array.isArray(option.series)?option.series:option.series?[option.series]:[]
 const bars=rows.filter((s:any)=>s.type==='bar').length
 const series=rows.map((s:any)=>s.type==='bar'?{...s,barWidth:Math.max(1,Math.min(Number(s.barWidth)||24,slot*.65/Math.max(1,bars))),barMaxWidth:24}:s)
 const grid=allCategoryLabels?(Array.isArray(option.grid)?option.grid:[option.grid??{}]).map(g=>({...g,bottom:slot<55?125:75})):option.grid
 return {...option,grid,xAxis,series,tooltip:Array.isArray(option.tooltip)?option.tooltip.map(t=>({...t,confine:true})):{...(option.tooltip as Record<string,unknown>|undefined),confine:true}}
}
