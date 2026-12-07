<script setup lang="ts">
import { computed, onBeforeUnmount, watch, ref } from 'vue'
import { getLocalDashboardAnalytics, type LocalAnalyticsResult } from '@/api/local-dashboard-analytics'
import { localDate } from '@/api/fop-dashboard'
import { localQueryError, localQueryRetryDelay } from '@/api/fop-access'
import { useWorkbenchAccess } from '@/composables/useWorkbenchAccess'
import { isWorkbenchScopeError } from '@/api/workbench-dashboard'
import { analyticsIsStale } from '@/utils/analytics-cache'
import { captureSession, isCurrentSession, onSessionReset } from '@/utils/session'
const props = withDefaults(defineProps<{refreshKey?:number; forceRefresh?:boolean}>(),{refreshKey:1,forceRefresh:false})
const emit=defineEmits<{retry:[delay:number|undefined]}>()
const { access } = useWorkbenchAccess()
const result = ref<LocalAnalyticsResult>(), busy = ref(false), error = ref(''), unavailable = ref(false), comparisonPending = ref(false)
const stale = computed(() => analyticsIsStale(result.value))
let disposed = false, generation = 0
const money = (value: string | number | null | undefined) => value == null || !Number.isFinite(Number(value)) ? '—' : new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(value))
const amount = computed(() => !result.value || result.value.missingAmountCount || result.value.missingCurrencyCount ? '—' : money(result.value.amountsByCurrency?.find(row => row.currency === 'USD')?.amount ?? '0'))
const percent = computed(() => {
 const comparison = result.value?.comparison
 const metric = comparison?.available ? comparison.metrics.find(row => row.key === 'USD') : undefined
 return metric?.percent == null ? '—' : `${metric.percent > 0 ? '+' : ''}${metric.percent.toFixed(1)}%`
})
const comparisonNote = computed(() => comparisonPending.value ? '同期比较待数据更新' : result.value?.comparison?.metrics.find(row => row.key === 'USD')?.status === 'new' ? '上月同期为0，暂无可比比例' : '')
const asOf = computed(() => result.value?.asOf ? new Date(result.value.asOf).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : '')
async function load(force = false) {
 if(disposed || !access.value)return
 const version=++generation, session=captureSession()
 busy.value=true; error.value=''; unavailable.value=false; comparisonPending.value=false
 try {
  // The local analytics endpoint enforces chart grants and record scope server-side.
  if(access.value.chartVisibility?.salesperson_receipts===false){result.value=undefined;unavailable.value=true;return}
  const to=localDate(new Date()), query={chartId:'salesperson_receipts' as const,from:`${to.slice(0,7)}-01`,to,currency:'USD'}
  let value:LocalAnalyticsResult
  try { value=await getLocalDashboardAnalytics({...query,comparison:'month'},{force}) }
  catch(cause) {
   // A lagging capture can have this month's totals but no comparable period yet.
   if((cause as {code?:string})?.code!=='comparison_window_not_captured')throw cause
   comparisonPending.value=true
   value=await getLocalDashboardAnalytics(query,{force})
  }
  if(disposed||version!==generation||!isCurrentSession(session))return
  if(value.summaryOnly){result.value=undefined;unavailable.value=true;return}
  result.value=value;emit('retry',analyticsIsStale(value)?10000:undefined)
 } catch(cause) {
  if(disposed||version!==generation||!isCurrentSession(session))return
  // Retain a same-scope successful snapshot on transient errors; never retain revoked access.
  if(isWorkbenchScopeError(cause))result.value=undefined
  if((cause as {code?:string})?.code==='chart_access_denied'){result.value=undefined;unavailable.value=true;emit('retry',undefined);return}
  emit('retry',localQueryRetryDelay(cause))
  error.value=localQueryError(cause,true)
 } finally {if(!disposed&&version===generation&&isCurrentSession(session))busy.value=false}
}
const off=onSessionReset(()=>{generation++;result.value=undefined;error.value='';busy.value=false})
onBeforeUnmount(()=>{disposed=true;generation++;off()})
watch([()=>access.value?JSON.stringify(access.value):undefined,()=>props.refreshKey],([value,key],[previous])=>{
 if(value!==previous){generation++;result.value=undefined}
 if(value&&key)void load(props.forceRefresh)
},{immediate:true})
</script>
<template>
 <section class="mobile-revenue" aria-label="本月收款业绩" :aria-busy="busy">
  <header><span>本月收款业绩 · USD</span></header>
  <strong class="mobile-revenue-total">{{amount}}</strong>
  <dl><div><dt>履约订单</dt><dd>{{result?.fulfillmentOrderCount?.toLocaleString()??'—'}}<small> 笔</small></dd></div><div><dt>全款备货</dt><dd>{{money(result?.fullStockAmount)}}</dd></div><div><dt>较上月同期</dt><dd>{{percent}}</dd></div></dl>
  <p v-if="error" class="mobile-revenue-note" role="alert">{{error}}</p>
  <p v-else-if="unavailable" class="mobile-revenue-note">当前账号暂无业绩查看权限</p>
  <p v-else-if="stale" class="mobile-revenue-note" role="status">上次查询结果 · 请稍后重试</p>
  <p v-else class="mobile-revenue-note"><span v-if="comparisonNote">{{comparisonNote}} · </span>{{busy?'正在查询本地数据…':asOf?`数据更新 ${asOf} · UTC+8`:'本地业务数据'}}</p>
 </section>
</template>
