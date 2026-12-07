import {it,expect} from 'vitest'
import {salespersonGroupedChart,stableSalespersonRows} from '@/utils/salesperson-revenue-chart'
import type {AnalyticsRow,ChartLayout} from '@/api/local-dashboard-analytics'
const layout:ChartLayout={departments:['一','二','三','四'].map((n,i)=>({id:`d${i+1}`,name:`业务${n}部`})),people:[{id:'21',name:'本人',englishName:'Me',departmentId:'d2'}]}
const rows:AnalyticsRow[]=[{dimension:'department',id:'d2',label:'业务二部',currency:'USD',amount:'200',quantity:'7',orderCount:4},{dimension:'person',id:'21',label:'本人',englishName:'Me',departmentId:'d2',currency:'USD',amount:'20',quantity:'2',orderCount:1}]
it('keeps all authorized department slots and the self slot adjacent across metrics and empty filters',()=>{
 const charts=['amount','orders','quantity'].map(metric=>salespersonGroupedChart(stableSalespersonRows(rows,layout),metric as any))
 charts.push(salespersonGroupedChart(stableSalespersonRows([],layout),'orders'))
 for(const chart of charts){const labels=(chart.option.xAxis as any).data as string[];expect(labels.filter(Boolean)).toEqual(['业务一部','业务二部','Me','业务三部','业务四部']);expect(labels.indexOf('Me')-labels.indexOf('业务二部')).toBe(1);expect(labels.indexOf('业务二部')-labels.indexOf('业务一部')).toBeGreaterThan(3);expect(labels).toEqual((charts[0]!.option.xAxis as any).data);expect(chart.minWidth).toBe(charts[0]!.minWidth);expect((chart.option.series as any)[0].barWidth).toBe(24)}
 expect((charts[3]!.option.series as any)[0].data).toEqual(Array((charts[3]!.option.xAxis as any).data.length).fill(null))
 expect(charts[3]!.targets.every(t=>t===null)).toBe(true)
})
it('keeps same-department members stable when values reverse',()=>{
 const first=[...rows,{...rows[1]!,id:'22',englishName:'Peer',amount:'1000',orderCount:30}]
 const second=first.map(r=>({...r,amount:r.id==='21'?'9999':'1',orderCount:r.id==='21'?100:1}))
 expect(salespersonGroupedChart(first,'amount').option.xAxis).toEqual(salespersonGroupedChart(second,'orders').option.xAxis)
})
it('does not present empty layout slots as zero-order business records',()=>{
 const chart=salespersonGroupedChart(stableSalespersonRows([],layout),'amount')
 expect((chart.option.tooltip as any).formatter([{dataIndex:0,seriesIndex:0,value:null}])).toBe('')
})
