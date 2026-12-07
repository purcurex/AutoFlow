import type { LocalAnalyticsResult } from '@/api/local-dashboard-analytics'
import { uiText } from '@/i18n/ui-text'
import { formatKnownCurrency } from './currency'
import { compareBusinessDepartments } from './salesperson-revenue-chart'

/** One server snapshot, one date axis; department detail never adds to the headline total. */
export function departmentMonthlyTrend(result:LocalAnalyticsResult,range:{from:string;to:string}){
 if(result.chartId!=='department_receipts'||result.departments.find(d=>d.id===result.selectedDepartmentId)?.name!=='营销中心'||!result.departmentMonthly)return undefined
 const months:string[]=[]
 const cursor=new Date(`${range.from.slice(0,7)}-01T00:00:00Z`)
 while(cursor.toISOString().slice(0,7)<=range.to.slice(0,7)){
  months.push(cursor.toISOString().slice(0,7));cursor.setUTCMonth(cursor.getUTCMonth()+1)
 }
 const departments=(result.chartLayout?.departments??result.departments).filter(d=>/^业务[一二三四]部$/.test(d.name)).slice().sort((a,b)=>compareBusinessDepartments(a.name,b.name))
 const groups=[{id:'total',name:uiText('营销中心'),rows:result.rows.filter(r=>r.dimension==='month'&&r.currency==='USD')},...departments.map(d=>({id:d.id,name:uiText(d.name),rows:result.departmentMonthly!.filter(r=>r.departmentId===d.id)}))]
 const departmentColors=new Map(departments.flatMap<[string,string]>(d=>d.name==='业务一部'?[[d.id,'#00b894']]:d.name==='业务三部'?[[d.id,'#ef6c35']]:d.name==='业务四部'?[[d.id,'#df4f9b']]:[]))
 const series=groups.map((group,index)=>({id:group.id,name:group.name,type:'line' as const,smooth:false,connectNulls:false,showSymbol:true,symbolSize:index===0?7:5,lineStyle:{width:index===0?3:2,...(departmentColors.has(group.id)?{color:departmentColors.get(group.id)}:{})},...(departmentColors.has(group.id)?{itemStyle:{color:departmentColors.get(group.id)}}:{}),emphasis:{focus:'series' as const},data:months.map(month=>{const row=group.rows.find(r=>r.id===month);return row?(row.amount===null?null:Number(row.amount)):0})}))
 const usd=(v:number|null)=>formatKnownCurrency(v,'USD')
 return {legend:{show:true,type:'scroll' as const,top:0,data:groups.map(g=>g.name)},grid:{left:80,right:24,bottom:70,top:45,containLabel:false},
  tooltip:{trigger:'axis' as const,renderMode:'richText' as const,formatter:(raw:unknown)=>{
   const first=(Array.isArray(raw)?raw[0]:raw) as {dataIndex?:number}|undefined
   const index=first?.dataIndex??0,month=months[index]
   return [month,...groups.map((g,i)=>{const row=g.rows.find(r=>r.id===month)
    return `${g.name}：${usd(series[i]!.data[index]??null)}\n${uiText('订单金额：')}${usd(row?row.fulfillmentAmount==null?null:Number(row.fulfillmentAmount):0)} · ${uiText('备货金额：')}${usd(row?row.fullStockAmount==null?null:Number(row.fullStockAmount):0)}\n${uiText('订单量：')}${row?.orderCount??0}${uiText(' 笔')}`
   })].join('\n')
  }},xAxis:{type:'category' as const,data:months,axisLabel:{rotate:months.length>8?25:0}},yAxis:{type:'value' as const,axisLabel:{formatter:usd}},series}
}
