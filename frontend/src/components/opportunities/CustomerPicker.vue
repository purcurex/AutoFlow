<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount} from 'vue'
import {opportunitiesApi,opportunityError,type FopCustomer} from '@/api/opportunities'
import {onSessionReset} from '@/utils/session'
import {uiText} from '@/i18n/ui-text'
defineProps<{allowSkip?:boolean;chooseOpportunity?:boolean}>()
const emit=defineEmits<{select:[customer:FopCustomer,opportunityId?:string];close:[];skip:[]}>()
const search=ref(''),page=ref(1),total=ref(0),items=ref<FopCustomer[]>([]),busy=ref(false),error=ref(''),selected=ref<FopCustomer|null>(null),opportunityId=ref('')
let generation=0
const cleanup=onSessionReset(()=>{generation++;items.value=[];selected.value=null;emit('close')})
onBeforeUnmount(()=>{generation++;cleanup()})
async function load(reset=false){if(reset)page.value=1;const ticket=++generation;busy.value=true;error.value='';selected.value=null
 try{const result=await opportunitiesApi.customers({search:search.value,page:page.value});if(ticket!==generation)return;items.value=result.items;total.value=result.total}
 catch(e){if(ticket===generation)error.value=opportunityError(e)}finally{if(ticket===generation)busy.value=false}}
function choose(customer:FopCustomer){selected.value=customer;opportunityId.value=customer.opportunities?.length===1?customer.opportunities[0]!.id:''}
onMounted(()=>load())
</script>
<template><div class="customer-backdrop" @keydown.esc="emit('close')"><section class="customer-dialog" role="dialog" aria-modal="true" aria-labelledby="customer-picker-title">
 <header><div><h2 id="customer-picker-title">{{uiText('关联客户档案')}}</h2><p>{{uiText('选择 FOP 已同步客户，按业务员归属显示。')}}</p></div><button class="btn btn-ghost" :aria-label="uiText('关闭')" @click="emit('close')">×</button></header>
 <form @submit.prevent="load(true)"><input v-model="search" class="input" :placeholder="uiText('客户名称 / 客户编码 / FOP ID')" :aria-label="uiText('搜索客户档案')"/><button class="btn btn-secondary" :disabled="busy">{{uiText('查询')}}</button></form>
 <p v-if="error" role="alert">{{error}}</p><div class="customer-results" :aria-busy="busy">
 <button v-for="item in items" :key="item.id" type="button" class="customer-choice" :class="{'is-selected':selected?.id===item.id}" :disabled="!item.canBind||busy" @click="choose(item)"><span><strong>{{item.name}}</strong><small>{{item.number||item.sourceId}} · {{item.countryName||'—'}}</small></span><span>{{item.ownerName||item.sourceOwnerName||uiText('业务员为空')}}<small>{{item.canBind?`${item.opportunityCount} ${uiText('条商机')}`:uiText('归属待补齐')}}</small></span></button>
 <p v-if="!items.length">{{busy?uiText('正在查询…'):uiText('未找到客户；可先保存商机，注册后再关联。')}}</p></div>
 <div class="customer-pages"><span>{{total}} {{uiText('位客户')}}</span><button class="btn btn-ghost" :disabled="busy||page<=1" @click="page--;load()">{{uiText('上一页')}}</button><span>{{page}}</span><button class="btn btn-ghost" :disabled="busy||page*30>=total" @click="page++;load()">{{uiText('下一页')}}</button></div>
 <label v-if="chooseOpportunity&&selected?.opportunities?.length" class="existing-opportunity">{{uiText('关联已有商机')}}<select v-model="opportunityId" class="input"><option value="" disabled>{{uiText('请选择已有商机')}}</option><option v-for="op in selected.opportunities" :key="op.id" :value="op.id">{{op.localCustomerCode||op.number}}</option></select></label>
 <footer><button v-if="allowSkip" class="btn btn-ghost" @click="emit('skip')">{{uiText('暂不绑定，生成商机')}}</button><button class="btn btn-secondary" @click="emit('close')">{{uiText('取消')}}</button><button class="btn btn-primary" :disabled="!selected||busy||(chooseOpportunity&&!!selected.opportunities?.length&&!opportunityId)" @click="selected&&emit('select',selected,opportunityId||undefined)">{{uiText('确认关联')}}</button></footer>
</section></div></template>
<style scoped>
.customer-backdrop{position:fixed;inset:0;z-index:110;background:#10182766;display:grid;place-items:center;padding:24px}.customer-dialog{width:720px;max-width:100%;max-height:90vh;overflow:auto;background:var(--color-surface);border:1px solid var(--color-border);border-radius:14px;box-shadow:0 18px 60px #0003;color:var(--color-text)}header,form,footer,.customer-pages{display:flex;align-items:center;gap:12px;padding:18px 22px}header{justify-content:space-between;border-bottom:1px solid var(--color-border)}h2{font-weight:600;font-size:18px}header p,small{font-size:12px;color:var(--color-text-secondary);margin-top:6px}form .input{flex:1;min-width:0}.customer-results{padding:0 22px;max-height:370px;overflow:auto}.customer-choice{display:flex;justify-content:space-between;text-align:left;gap:24px;width:100%;padding:14px;border:1px solid var(--color-border);border-radius:8px;margin-bottom:8px;background:var(--color-surface)}.customer-choice.is-selected{border-color:var(--color-primary);background:var(--color-selection-bg)}.customer-choice:disabled{opacity:.55}.customer-choice span{min-width:0;overflow-wrap:anywhere}.customer-choice span:last-child{text-align:right;flex-shrink:0}small{display:block}.customer-pages{font-size:12px;justify-content:flex-end}.customer-pages>span:first-child{margin-right:auto}footer{justify-content:flex-end;border-top:1px solid var(--color-border)}.existing-opportunity{display:block;padding:0 22px 18px;font-size:12px}.existing-opportunity select{margin-top:8px;width:100%}[role=alert]{color:#c25252;padding:0 22px}
</style>
