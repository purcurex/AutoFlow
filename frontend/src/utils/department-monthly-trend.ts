import type { LocalAnalyticsResult } from '@/api/local-dashboard-analytics'
import { uiText } from '@/i18n/ui-text'
import { formatKnownCurrency } from './currency'
import { compareBusinessDepartments } from './salesperson-revenue-chart'

/** One server snapshot, one date axis; department detail never adds to the headline total. */
export function departmentMonthlyTrend(result:LocalAnalyticsResult,range:{from:string;to:string},type:'line'|'bar'='line',warehouse?:{groups:{id:string;name:string;color:string}[];monthly:NonNullable<LocalAnalyticsResult['departmentMonthly']>},grain:'month'|'week'='month'){
 if(!warehouse&&(result.chartId!=='department_receipts'||result.departments.find(d=>d.id===result.selectedDepartmentId)?.name!=='营销中心'||!(grain==='week'?result.departmentWeekly:result.departmentMonthly)))return undefined
 const months:string[]=[]
 const cursor=new Date(`${grain==='week'?range.from:range.from.slice(0,7)+'-01'}T00:00:00Z`)
 if(grain==='week')cursor.setUTCDate(cursor.getUTCDate()-(cursor.getUTCDay()+1)%7)
 while(cursor.toISOString().slice(0,grain==='week'?10:7)<=range.to.slice(0,grain==='week'?10:7)){
  months.push(cursor.toISOString().slice(0,grain==='week'?10:7))
  if(grain==='week')cursor.setUTCDate(cursor.getUTCDate()+7);else cursor.setUTCMonth(cursor.getUTCMonth()+1)
 }
 const labels=months.map(start=>grain==='month'?start:`${start} ~ ${new Date(Math.min(new Date(start+'T00:00:00Z').getTime()+6*86400000,new Date(range.to+'T00:00:00Z').getTime())).toISOString().slice(0,10)}`)
 const departments=(result.chartLayout?.departments??result.departments).filter(d=>/^业务[一二三四]部$/.test(d.name)).slice().sort((a,b)=>compareBusinessDepartments(a.name,b.name))
 const groups=warehouse?warehouse.groups.map(w=>({id:w.id,name:w.name,rows:warehouse.monthly.filter(r=>r.departmentId===w.id)})):[{id:'total',name:uiText('营销中心'),rows:result.rows.filter(r=>r.dimension===grain&&r.currency==='USD')},...departments.map(d=>({id:d.id,name:uiText(d.name),rows:(grain==='week'?result.departmentWeekly:result.departmentMonthly)!.filter(r=>r.departmentId===d.id)}))]
 const colors:Record<string,string>={'营销中心':'#287bb5','业务一部':'#00b894','业务二部':'#8b6ce0','业务三部':'#ef6c35','业务四部':'#df4f9b'}
 const series=groups.map((group,index)=>({id:group.id,name:group.name,type,smooth:false,connectNulls:false,showSymbol:true,symbolSize:index===0?7:5,lineStyle:{width:index===0?3:2,color:warehouse?warehouse.groups[index]!.color:colors[index===0?'营销中心':departments[index-1]!.name]},barMaxWidth:26,barGap:'12%',barCategoryGap:'28%',itemStyle:{color:warehouse?warehouse.groups[index]!.color:colors[index===0?'营销中心':departments[index-1]!.name],borderRadius:[3,3,0,0]},emphasis:{focus:'series' as const},data:months.map(month=>{const row=group.rows.find(r=>r.id===month);return row?(row.amount===null?null:Number(row.amount)):0})}))
 const usd=(v:number|null)=>formatKnownCurrency(v,'USD')
 return {legend:{show:true,type:'scroll' as const,top:0,data:groups.map(g=>g.name)},grid:{left:80,right:24,bottom:70,top:45,containLabel:false},
  tooltip:{trigger:type==='bar'?'item' as const:'axis' as const,confine:true,renderMode:'richText' as const,formatter:(raw:unknown)=>{
   const first=(Array.isArray(raw)?raw[0]:raw) as {dataIndex?:number;seriesIndex?:number}|undefined
   const index=first?.dataIndex??0,month=months[index]
   if(type==='bar'){
    const seriesIndex=first?.seriesIndex
    if(seriesIndex===undefined||!groups[seriesIndex]||month===undefined)return ''
    const group=groups[seriesIndex]!,row=group.rows.find(r=>r.id===month)
    return `${labels[index]} · ${group.name}
${uiText('收款合计')}：${usd(series[seriesIndex]!.data[index]??null)}
${uiText('订单')}：${usd(row?row.fulfillmentAmount==null?null:Number(row.fulfillmentAmount):0)}
${uiText('备货')}：${usd(row?row.fullStockAmount==null?null:Number(row.fullStockAmount):0)}
${uiText('订单量：')}${row?.orderCount??0}${uiText(' 笔')}`
   }
   return [labels[index],...groups.map((g,i)=>{const row=g.rows.find(r=>r.id===month)
    return `${g.name}：${usd(series[i]!.data[index]??null)}\n${uiText('订单金额：')}${usd(row?row.fulfillmentAmount==null?null:Number(row.fulfillmentAmount):0)} · ${uiText('备货金额：')}${usd(row?row.fullStockAmount==null?null:Number(row.fullStockAmount):0)}\n${uiText('订单量：')}${row?.orderCount??0}${uiText(' 笔')}`
   })].join('\n')
  }},xAxis:{type:'category' as const,data:labels,axisLabel:{rotate:months.length>8?25:0,formatter:(label:string)=>grain==='week'?label.split(' ~ ').map(date=>date.slice(5).replace('-','/')).join('–'):label}},yAxis:{type:'value' as const,axisLabel:{formatter:usd}},series}
}
