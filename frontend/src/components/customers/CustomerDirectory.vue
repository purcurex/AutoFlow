<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount,watch} from 'vue'
import {opportunitiesApi,opportunityError,type FopCustomer} from '@/api/opportunities'
import {onSessionReset,captureSession,isCurrentSession} from '@/utils/session'
import {uiText} from '@/i18n/ui-text'
import FopCustomerProfile from './FopCustomerProfile.vue'
const props=defineProps<{customerId?:string}>()
const search=ref(''),page=ref(1),total=ref<number|null>(null),items=ref<FopCustomer[]>([]),busy=ref(false),error=ref(''),selected=ref<FopCustomer|null>(null),detailBusy=ref(false),detailError=ref('')
let generation=0,detailGeneration=0
const stop=onSessionReset(()=>{generation++;detailGeneration++;items.value=[];selected.value=null;total.value=null;busy.value=false;detailBusy.value=false;error.value='';detailError.value=''})
onBeforeUnmount(()=>{generation++;detailGeneration++;stop()})
async function load(reset=false){if(reset)page.value=1;const ticket=++generation;busy.value=true;error.value='';items.value=[];total.value=null;close()
 try{const result=await opportunitiesApi.customers({search:search.value,page:page.value});if(ticket!==generation)return;items.value=result.items;total.value=result.total}
 catch(e){if(ticket===generation)error.value=opportunityError(e)}finally{if(ticket===generation)busy.value=false}}
async function open(id:string){const ticket=++detailGeneration;selected.value=null;detailError.value='';detailBusy.value=true
 try{const result=await opportunitiesApi.customer(id);if(ticket===detailGeneration)selected.value=result}catch(e){if(ticket===detailGeneration)detailError.value=opportunityError(e)}finally{if(ticket===detailGeneration)detailBusy.value=false}}
function close(){detailGeneration++;selected.value=null;detailError.value='';detailBusy.value=false}
onMounted(async()=>{const session=captureSession();await load();if(isCurrentSession(session)&&props.customerId)void open(props.customerId)})
watch(()=>props.customerId,id=>{if(id)void open(id)})
</script>
<template><section class="panel customer-directory">
 <header><div><h2>{{uiText('客户档案')}}</h2><p>{{uiText('FOP 已同步客户 · 按业务员归属展示')}}</p></div></header>
 <form @submit.prevent="load(true)"><input v-model="search" class="input" :placeholder="uiText('客户名称 / 客户编码 / FOP ID')" :aria-label="uiText('搜索客户档案')"/><button class="btn btn-primary" :disabled="busy">{{uiText('查询')}}</button></form>
 <div class="customer-pagination"><span>{{total===null?'—':total}} {{uiText('位客户')}}</span><button class="btn btn-ghost" :disabled="busy||page<=1" @click="page--;load()">{{uiText('上一页')}}</button><span>{{page}}</span><button class="btn btn-ghost" :disabled="busy||total===null||page*30>=total" @click="page++;load()">{{uiText('下一页')}}</button></div>
 <p v-if="error" role="alert">{{error}}</p>
 <section v-if="selected||detailBusy||detailError" class="customer-detail" :aria-busy="detailBusy"><button class="btn btn-ghost close-detail" @click="close">{{uiText('关闭')}}</button><p v-if="detailBusy">{{uiText('正在查询…')}}</p><p v-else-if="detailError" role="alert">{{detailError}}</p><FopCustomerProfile v-else-if="selected" :customer="selected"/></section>
 <div class="customer-grid" :aria-busy="busy"><button v-for="item in items" :key="item.id" class="customer-item" @click="open(item.id)"><strong>{{item.name||'—'}}</strong><span>{{item.number||item.sourceId}}</span><small>{{item.countryName||item.countryCode||'—'}} · {{item.ownerName||item.sourceOwnerName||'—'}}</small></button></div>
 <p v-if="!error&&!items.length" class="empty">{{busy?uiText('正在查询…'):uiText('当前范围暂无已同步客户')}}</p>
</section></template>
<style scoped>
.customer-directory{padding:20px;color:var(--color-text)}h2{font-size:16px;font-weight:600}header p{font-size:12px;color:var(--color-text-secondary);margin-top:6px}form{display:flex;gap:10px;margin-top:18px}form input{max-width:480px;min-width:0;flex:1}.customer-pagination{display:flex;align-items:center;justify-content:flex-end;gap:10px;margin:12px 0;font-size:12px}.customer-pagination>span:first-child{margin-right:auto}.customer-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}.customer-item{display:flex;flex-direction:column;gap:6px;text-align:left;padding:16px;border:1px solid var(--color-border);border-radius:10px;background:var(--color-surface);overflow-wrap:anywhere}.customer-item:hover,.customer-item:focus-visible{border-color:var(--color-primary);background:var(--color-selection-surface)}.customer-item strong{font-size:14px}.customer-item span,.customer-item small{font-size:12px;color:var(--color-text-secondary)}.customer-detail{position:relative;padding:20px;margin:12px 0 18px;background:var(--color-background);border:1px solid var(--color-border);border-radius:10px}.close-detail{float:right}.empty{padding:30px 0;text-align:center;color:var(--color-text-secondary);font-size:13px}[role=alert]{color:var(--color-danger,#b42318);margin:12px 0}@media(max-width:600px){.customer-directory{padding:14px}.customer-grid{grid-template-columns:minmax(0,1fr)}}
</style>
