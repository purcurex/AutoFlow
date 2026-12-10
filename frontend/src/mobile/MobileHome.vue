<script setup lang="ts">
import { computed,watch,ref,onBeforeUnmount } from 'vue'
import { RefreshCw,ChevronRight,ShieldCheck,ClipboardCheck,Send,ShoppingCart,PackageCheck,Truck } from 'lucide-vue-next'
import { AppLayout } from '@/components/layout'
import { useWorkbenchAccess } from '@/composables/useWorkbenchAccess'
import { getWorkbenchDashboardCounts,isWorkbenchScopeError,type DashboardPending } from '@/api/workbench-dashboard'
import { getWorkbenchReplicaStatus,type WorkbenchReplicaSnapshot } from '@/api/workbench-replica'
import { getFopOrders } from '@/api/fop-orders'
import { useWorkbenchRefresh } from '@/composables/useWorkbenchRefresh'
import { clearWorkbenchCounts,getWorkbenchCount } from '@/utils/workbench-counts'
import { analyticsIsStale } from '@/utils/analytics-cache'
import { localQueryRetryDelay,localQueryError } from '@/api/fop-access'
import { queuePath } from './navigation'
import MobileRevenueCard from './MobileRevenueCard.vue'
import { captureSession,isCurrentSession,onSessionReset } from '@/utils/session'
const {roles,access}=useWorkbenchAccess()
const revenueRefreshKey=ref(0),revenueForceRefresh=ref(false),revenueRetry=ref<number>()
const data=ref<DashboardPending>(),replica=ref<WorkbenchReplicaSnapshot>(),busy=ref(false),error=ref(''),exceptionCount=ref<number|null>(null),retryAfterMs=ref<number>(),stale=ref(false)
const entries=[{key:'review',role:'sales',queue:'review',name:'待审核',note:'销售审核'}, {key:'dispatch',role:'dispatch',queue:'dispatch',name:'待履约',note:'发运跟进'}, {key:'procurement',role:'procurement',queue:'procurement',name:'采购待办',note:'采购及待发货'}, {key:'allocation',role:'allocation',queue:'allocation',name:'配货待办',note:'配货及齐套审核'}, {key:'shipping',role:'warehouse',queue:'shipping',name:'待出库',note:'打包与出库'}] as const
const taskIcons={review:ClipboardCheck,dispatch:Send,procurement:ShoppingCart,allocation:PackageCheck,shipping:Truck}
const todoLinks=[{role:'sales',queue:'unpaid',label:'待支付清单',note:'待关联SKU与待支付订单'},{role:'sales',queue:'stock',label:'备货清单',note:'全款与押金备货订单'},{role:'sales',queue:'rma',label:'RMA售后清单',note:'售后处理进度'},{role:'warehouse',queue:'receipt_notices',label:'待入库清单',note:'供应商已发货、待收货入库'}] as const
const visibleTodos=computed(()=>todoLinks.filter(item=>roles.value.includes(item.role)))
const cards=computed(()=>entries.filter(item=>roles.value.includes(item.role)))
const updated=computed(()=>replica.value?.sourceSyncedAt?new Date(replica.value.sourceSyncedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'同步时间待确认')
let disposed=false
const controller=new AbortController()
const clearDisplay=()=>{data.value=undefined;exceptionCount.value=null;replica.value=undefined;revenueRefreshKey.value=0}
const offSession=onSessionReset(()=>{clearDisplay();busy.value=false})
onBeforeUnmount(()=>{disposed=true;controller.abort();offSession()})
async function load(manual=false){
 if(disposed||busy.value)return
 const session=captureSession();busy.value=true;error.value=''
 if(manual)clearWorkbenchCounts()
 try{
  // The dashboard validates the current local data/permission version first.
  // Only then reuse exception totals; that validation can invalidate the shared count cache.
  const [pending,status]=await Promise.all([getWorkbenchDashboardCounts({force:manual}),getWorkbenchReplicaStatus(controller.signal)])
  if(disposed||!isCurrentSession(session))return
  if(status.readMode!=='local'||status.dataMode==='mock')throw {code:'mobile_real_data_required'}
  const exceptions=roles.value.includes('sales')?await getWorkbenchCount('exceptions',async()=>{
   const page=await getFopOrders({queue:'exceptions',page:1,pageSize:1,projection:'count'},controller.signal)
   if(page.dataAvailability?.missingDatasets?.length)throw {code:'fop_feature_not_configured'}
   return page.total
  }):null
  if(disposed||!isCurrentSession(session))return
  data.value=pending;exceptionCount.value=exceptions
  revenueForceRefresh.value=manual;revenueRefreshKey.value++
  stale.value=analyticsIsStale(pending);retryAfterMs.value=stale.value?10000:undefined
  replica.value=status.revision&&status.datasetId?{readMode:'local',datasetId:status.datasetId,revision:status.revision,dataVersions:status.dataVersions,sourceSyncedAt:status.sourceSyncedAt}:undefined
 }catch(e){if(!disposed&&isCurrentSession(session)){if(isWorkbenchScopeError(e)||(e as {code?:string})?.code==='mobile_real_data_required')clearDisplay();stale.value=!!data.value;retryAfterMs.value=localQueryRetryDelay(e);error.value=(e as {code?:string})?.code==='mobile_real_data_required'?'真实业务数据尚未就绪，请联系管理员核查本地同步。':localQueryError(e,true)}}
 finally{if(!disposed&&isCurrentSession(session))busy.value=false}
}
useWorkbenchRefresh({replica:computed(()=>replica.value),disabled:computed(()=>busy.value),retryAfterMs:computed(()=>retryAfterMs.value??revenueRetry.value),reload:()=>void load()})
// Router access checks often return a new object with unchanged permissions.
watch(()=>access.value?JSON.stringify(access.value):undefined,(value,previous)=>{if(value!==previous)clearDisplay();if(value)void load()},{immediate:true})
</script>
<template><AppLayout><div class="mobile-page">
 <MobileRevenueCard :refresh-key="revenueRefreshKey" :force-refresh="revenueForceRefresh" @retry="revenueRetry=$event"/>
 <div class="mobile-section-heading"><div><h2>履约待办</h2><small>当前账号可查看的业务</small></div><button class="mobile-icon" :disabled="busy" aria-label="刷新本地数据" @click="load(true)"><RefreshCw :size="18" :class="{'animate-spin':busy}"/></button></div>
 <p v-if="stale" class="mobile-sync-note" role="status">暂时显示上次查询结果，正在重试。</p>
 <p v-if="error" role="alert" class="mobile-error">{{error}} <button @click="load(true)">重试</button></p>
 <div class="mobile-stat-grid"><RouterLink v-for="item in cards" :key="item.key" :to="queuePath(item.role,item.queue)" :class="['mobile-stat','hz-fulfillment-card','mobile-stat-'+item.key]" :data-fulfillment="item.key"><span class="mobile-task-heading">{{item.name}}<component class="hz-card-icon" :is="taskIcons[item.key]" :size="19" :stroke-width="1.6"/></span><strong class="mobile-task-count">{{data?.queues[item.key]?.toLocaleString()??'—'}}</strong><small>{{busy?'正在查询':data?.queueStates?.[item.key]&&data.queueStates[item.key]!=='ready'?'暂不可用':item.note}}</small><span class="hz-card-decoration" aria-hidden="true"/></RouterLink></div>
 <section v-if="visibleTodos.length" class="mobile-section mobile-home-todos"><div class="mobile-section-heading"><h2>待办清单</h2><RouterLink to="/m/workbenches">全部清单 <ChevronRight :size="15"/></RouterLink></div><div class="mobile-todo-panel"><RouterLink v-for="item in visibleTodos" :key="item.queue" :to="queuePath(item.role,item.queue)" class="mobile-queue-row"><span><strong>{{item.label}}</strong><small>{{item.note}}</small></span><ChevronRight :size="17"/></RouterLink></div></section>
 <section v-if="roles.includes('sales')" class="mobile-section"><div class="mobile-section-heading"><h2>异常清单</h2><RouterLink :to="queuePath('sales','exceptions')">查看 <ChevronRight :size="15"/></RouterLink></div><RouterLink :to="queuePath('sales','exceptions')" class="mobile-exception"><span>需要跟进的异常<strong>{{exceptionCount?.toLocaleString()??'—'}} <small>笔</small></strong></span><span>查看异常 <ChevronRight :size="16"/></span></RouterLink></section>
 <section class="mobile-section"><div class="mobile-section-heading"><h2>常用功能</h2></div><div class="mobile-shortcuts"><RouterLink to="/m/analysis">经营分析<small>业绩 · 订单 · 运费</small></RouterLink><RouterLink to="/m/leads">客户线索<small>资料与跟进</small></RouterLink><RouterLink to="/m/opportunities">商机管理<small>阶段与计划</small></RouterLink><RouterLink v-if="roles.includes('sales')" :to="queuePath('sales','progress')">履约进度<small>订单全流程查询</small></RouterLink></div></section>
 <p class="mobile-sync-note"><ShieldCheck :size="14"/> 本地业务数据 · {{updated}} · UTC+8</p>
</div></AppLayout></template>
