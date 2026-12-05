<script setup lang="ts">
import { computed,onMounted,ref,nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { AppLayout } from '@/components/layout'
import { getChartAccess,type EffectiveChartAccess,type ChartId } from '@/api/fop-chart-access'
import MobileAnalysisPanel from './MobileAnalysisPanel.vue'
const route=useRoute(),access=ref<EffectiveChartAccess[]>([]),busy=ref(true),error=ref('')
const charts:{id:ChartId;title:string;note:string}[]=[{id:'registrations',title:'客户注册统计',note:'客户增长趋势'},{id:'department_receipts',title:'部门业绩分析',note:'收款业绩 · USD'},{id:'salesperson_receipts',title:'业务员业绩分析',note:'人员贡献 · USD'},{id:'order_volume',title:'订单量分析',note:'订单数与商品件数'},{id:'customer_orders',title:'客户订单分析',note:'客户业务贡献'},{id:'freight',title:'物流运费分析',note:'实际运费 · CNY'}]
const allowed=computed(()=>charts.filter(c=>access.value.some(a=>a.chartId===c.id&&a.visible)))
const panels=ref<HTMLElement>()
async function load(){busy.value=true;error.value='';access.value=[];try{access.value=(await getChartAccess()).charts}catch(e){error.value=(e as {message?:string}).message||'无法读取图表权限，请重试'}finally{busy.value=false}}
onMounted(async()=>{
 await load()
 await nextTick()
 // Existing chart links locate a section without hiding the other charts.
 const target=allowed.value.find(chart=>chart.id===route.query.chart)
 if(target)panels.value?.querySelector(`[data-analysis-chart="${target.id}"]`)?.scrollIntoView({block:'start'})
})
</script>
<template><AppLayout><div class="mobile-page mobile-analysis"><div class="mobile-page-title"><span class="mobile-eyebrow">BUSINESS INSIGHTS</span><h1>经营分析</h1><p>趋势、结构与变化，随时掌握</p></div><p v-if="busy" class="mobile-empty" role="status">正在读取图表权限…</p><p v-else-if="error" class="mobile-error" role="alert">{{error}} <button @click="load">重试</button></p><div v-else-if="allowed.length" ref="panels" class="mobile-analysis-sections"><MobileAnalysisPanel v-for="chart in allowed" :key="chart.id" :chart-id="chart.id" :title="chart.title"/></div><p v-else class="mobile-empty">当前账号暂无分析图表权限。</p></div></AppLayout></template>
