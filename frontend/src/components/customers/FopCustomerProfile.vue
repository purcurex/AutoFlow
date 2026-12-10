<script setup lang="ts">
import type {FopCustomer} from '@/api/opportunities'
import {uiText} from '@/i18n/ui-text'
defineProps<{customer:FopCustomer;compact?:boolean}>()
const date=(value?:string|null)=>{if(!value)return '—';const d=new Date(value);return Number.isNaN(d.getTime())?'—':d.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}
</script>
<template><section class="fop-customer-profile">
 <h3>{{customer.name||'—'}}</h3><p class="customer-number">{{customer.number||customer.sourceId}}</p>
 <dl><div><dt>{{uiText('国家')}}</dt><dd>{{customer.countryName||customer.countryCode||'—'}}</dd></div><div><dt>{{uiText('业务员')}}</dt><dd>{{customer.ownerName||customer.sourceOwnerName||'—'}}</dd></div>
 <template v-if="!compact"><div><dt>{{uiText('FOP ID')}}</dt><dd>{{customer.sourceId}}</dd></div><div><dt>{{uiText('档案状态')}}</dt><dd>{{customer.sourceStatus||'—'}}</dd></div><div><dt>{{uiText('注册时间')}}</dt><dd>{{date(customer.registeredAt)}}</dd></div><div><dt>{{uiText('最近同步')}}</dt><dd>{{date(customer.capturedAt)}}<small v-if="customer.capturedAt"> UTC+8</small></dd></div></template></dl>
 <div v-if="!compact" class="customer-stores"><h4>{{uiText('关联店铺')}}</h4><ul v-if="customer.stores?.length"><li v-for="(shop,index) in customer.stores" :key="`${shop.hzkj_shop_id}-${index}`"><strong>{{shop.hzkj_shop_name||shop.hzkj_shop_number||'—'}}</strong><span v-if="shop.hzkj_shop_number&&shop.hzkj_shop_number!==shop.hzkj_shop_name">{{shop.hzkj_shop_number}}</span></li></ul><p v-else>{{uiText('暂无已同步店铺')}}</p></div>
</section></template>
<style scoped>
h3{font-size:18px;font-weight:600;overflow-wrap:anywhere}.customer-number,dt,.customer-stores p,.customer-stores span{font-size:12px;color:var(--color-text-secondary)}.customer-number{margin-top:4px}dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:18px}dd{margin-top:5px;font-size:13px;overflow-wrap:anywhere}.customer-stores{margin-top:20px;border-top:1px solid var(--color-border);padding-top:14px}.customer-stores h4{font-size:13px;font-weight:600}.customer-stores li{display:flex;flex-wrap:wrap;gap:8px;padding:8px 0;font-size:13px}.customer-stores p{margin-top:8px}
</style>
