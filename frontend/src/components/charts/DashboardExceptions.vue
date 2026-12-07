<script setup lang="ts">
import { uiText } from '@/i18n/ui-text'
import { isWorkbenchScopeError } from '@/api/workbench-dashboard'
import { computed, nextTick, onMounted, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { AlertCircle, RefreshCw, ArrowUpRight } from 'lucide-vue-next'
import { getFopOrders, type FopQueuePage, type FopOrder } from '@/api/fop-orders'
import { getTaskStatus } from '@/utils/workbench-status'
import ExceptionTypeBadge from '@/components/autoflow/ExceptionTypeBadge.vue'
import { workbenchOrderLocation } from '@/utils/workbench'
import { assertCurrentSession, captureSession, onSessionReset } from '@/utils/session'
import { EXCEPTION_CACHE_TTL, EXCEPTION_PAGE_SIZE, clearDashboardExceptionCache, getDashboardExceptions, peekDashboardExceptions } from '@/utils/dashboard-exception-cache'
const props=defineProps<{forceRefresh?:boolean}>()
const { locale } = useI18n()
const zh = computed(() => String(locale.value).startsWith('zh'))
const text = (cn:string,en:string) => zh.value ? cn : en
const rows=ref<FopOrder[]>([]), total=ref<number|null>(null), busy=ref(false), error=ref(false)
const list=ref<HTMLElement>(), moreBusy=ref(false), moreError=ref(false)
let revision=0, pageNumber=1, snapshot='', moreController:AbortController|undefined
const snapshotOf=(page:FopQueuePage)=>page.replica ? `${page.replica.datasetId}:${page.replica.revision}` : ''
const hasMore=computed(()=>total.value!==null && rows.value.length<total.value)
function resetPages(){moreController?.abort();moreController=undefined;moreBusy.value=false;moreError.value=false;pageNumber=1;snapshot=''}
function clearRows(){rows.value=[];total.value=null;resetPages()}
async function load(force=false){
 const current=++revision
 moreController?.abort();moreBusy.value=false;moreError.value=false
 const cached=peekDashboardExceptions()
 if(cached && total.value===null){rows.value=cached.items;total.value=cached.total;snapshot=snapshotOf(cached)}
 error.value=false;busy.value=true
 try{
  const result=await getDashboardExceptions(force)
  if(current!==revision)return
  const nextSnapshot=snapshotOf(result)
  const keepPages=!force && pageNumber>1 && !!nextSnapshot && nextSnapshot===snapshot && result.total===total.value
   && result.items.every((row,index)=>rows.value[index]?.id===row.id)
  if(!keepPages){rows.value=result.items;pageNumber=1;if(list.value)list.value.scrollTop=0}
  total.value=result.total;snapshot=nextSnapshot
 }catch(cause){if(current===revision){if(isWorkbenchScopeError(cause))clearRows();error.value=true}}
 finally{if(current===revision)busy.value=false}
}
async function loadMore(){
 if(busy.value || moreBusy.value || error.value || !hasMore.value)return
 const current=revision,session=captureSession(),request=new AbortController()
 moreController=request;moreBusy.value=true;moreError.value=false
 try{
  const result=await getFopOrders({queue:'exceptions',page:pageNumber+1,pageSize:EXCEPTION_PAGE_SIZE,sortBy:'paidAt',sortOrder:'desc'},request.signal)
  assertCurrentSession(session)
  if(current!==revision || request.signal.aborted)return
  if(snapshotOf(result)!==snapshot || result.total!==total.value){await load(true);return}
  const seen=new Set(rows.value.map(row=>row.id)), fresh=result.items.filter(row=>!seen.has(row.id))
  // Empty or overlapping pages must not silently skip records or spin on scroll.
  if(!fresh.length || fresh.length!==result.items.length)throw new Error('Inconsistent exception page')
  rows.value=[...rows.value,...fresh];pageNumber++
 }catch(cause){if(current===revision && !request.signal.aborted){
  if(isWorkbenchScopeError(cause)){clearDashboardExceptionCache();clearRows();error.value=true}
  else moreError.value=true
 }}finally{if(current===revision){moreBusy.value=false;moreController=undefined}}
}
function onListScroll(){
 const el=list.value
 if(el && el.clientHeight>0 && el.scrollHeight-el.scrollTop-el.clientHeight<160 && !moreError.value)void loadMore()
}
const reset=onSessionReset(()=>{revision++;clearRows();busy.value=false;error.value=false})
let timer:ReturnType<typeof setInterval>|undefined
function refreshVisible(){if(document.visibilityState==='visible' && navigator.onLine && !busy.value && !moreBusy.value)void load()}
onMounted(async()=>{await load(props.forceRefresh);await nextTick();onListScroll()})
onMounted(()=>{timer=setInterval(refreshVisible,EXCEPTION_CACHE_TTL);document.addEventListener('visibilitychange',refreshVisible)})
onBeforeUnmount(()=>{revision++;moreController?.abort();reset();clearInterval(timer);document.removeEventListener('visibilitychange',refreshVisible)})
</script>
<template>
 <section class="dashboard-panel exception-panel" aria-labelledby="dashboard-exceptions-title">
  <header><h2 id="dashboard-exceptions-title"><AlertCircle :size="17" />{{ text('异常订单','Order exceptions') }}<span v-if="total !== null" class="count">{{ total.toLocaleString() }}</span></h2><button :disabled="busy" @click="load(true)" :aria-label="text('刷新异常订单','Refresh order exceptions')"><RefreshCw :size="14" /></button></header>
  <div ref="list" class="exception-list" data-native-scroll @scroll.passive="onListScroll" :aria-busy="busy || moreBusy" tabindex="0" role="region" :aria-label="text('异常订单列表', 'Order exception list')">
   <p v-if="busy && total === null" class="empty">{{ text('加载中…','Loading…') }}</p>
   <p v-else-if="error && total === null" class="empty">{{ text('暂时无法加载，请重试','Unable to load. Please retry.') }}</p>
   <p v-else-if="total === 0" class="empty">{{ text('暂无异常订单','No order exceptions') }}</p>
   <RouterLink v-for="row in rows" :key="row.id" :to="workbenchOrderLocation('exceptions',{orderNumber:row.orderNumber})" class="exception-item">
    <div class="item-heading"><strong>{{ row.orderNumber }}</strong><ExceptionTypeBadge class="type" :type="getTaskStatus(row,'exceptions')" compact /><ArrowUpRight :size="13" /></div>
    <p v-if="row.exception?.reason" class="reason" :title="uiText(row.exception.reason || '')">{{ uiText(row.exception.reason || '') }}</p>
   </RouterLink>
   <div v-if="rows.length" class="page-status" aria-live="polite">
    <span v-if="moreBusy">{{ text('加载中…','Loading…') }}</span>
    <button v-else-if="moreError" class="load-more-retry" @click="loadMore">{{ text('加载失败，点击重试','Unable to load. Retry') }}</button>
    <span v-else-if="!hasMore">{{ text('已全部加载','All loaded') }}</span>
   </div>
  </div>
  <footer><span>{{ text('按收款日期倒序','Latest payment first') }}</span><RouterLink :to="workbenchOrderLocation('exceptions')">{{ text('查看全部','View all') }}<ArrowUpRight :size="12" /></RouterLink></footer>
 </section>
</template>
<style scoped>
.exception-panel{min-width:0;background:var(--color-surface);border:1px solid var(--color-border);border-radius:8px;overflow:hidden;display:flex;flex-direction:column;height:560px}
header{display:flex;align-items:center;justify-content:space-between;padding:18px 20px;border-bottom:1px solid var(--color-border)}
h2{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:650;color:color-mix(in srgb,var(--color-warning-text) 80%,var(--color-link))}
h2>svg{color:var(--color-warning-text);flex-shrink:0}
.count{font-size:13px;font-variant-numeric:tabular-nums;color:var(--color-exception-logistics_exception);font-weight:700}
button{padding:4px;color:var(--color-text-secondary);border-radius:4px}button:hover{background:#5873d410}button:disabled{opacity:.5}
.exception-list{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:14px 20px;scrollbar-width:none;-ms-overflow-style:none}
.exception-list::-webkit-scrollbar{display:none;width:0;height:0}
.exception-list:focus-visible{outline:2px solid var(--color-selection-border);outline-offset:-3px}
.exception-item{display:flex;flex-direction:column;justify-content:center;min-height:96px;padding:16px;border:1px solid var(--color-border);border-radius:10px;background:var(--color-surface);margin-bottom:10px;transition:background .15s,border-color .15s}
.exception-item:last-child{margin-bottom:0}.exception-item:hover{background:var(--color-selection-surface);border-color:var(--color-selection-border)}
.exception-item:focus-visible{outline:2px solid var(--color-link);outline-offset:2px}
header,footer{flex-shrink:0}
.item-heading{display:flex;align-items:center;gap:8px;min-width:0}.item-heading strong{font-size:12px;font-weight:550;color:var(--color-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.item-heading>svg{margin-left:auto;flex-shrink:0;color:var(--color-text-secondary)}
.reason{font-size:11px;color:var(--color-text-secondary);margin-top:5px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.page-status{min-height:20px;text-align:center;font-size:11px;color:var(--color-text-secondary);padding:4px 0}.load-more-retry{color:var(--color-link)}
.empty{height:100%;display:grid;place-content:center;font-size:12px;color:var(--color-text-secondary)}footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 20px;border-top:1px solid var(--color-border);font-size:10px;color:var(--color-text-secondary)}footer a{display:flex;align-items:center;gap:4px;color:var(--color-text)}
</style>
