<script setup lang="ts">
import { computed } from 'vue'
import { uiText } from '@/i18n/ui-text'
import type { Opportunity } from '@/api/opportunities'
const props=defineProps<{record:Pick<Opportunity,'customerId'|'customerNumber'|'localCustomerCode'|'customerBindingStatus'>}>()
const code=computed(()=>props.record.customerId?props.record.customerNumber:props.record.localCustomerCode)
</script>
<template>
 <span class="customer-code" data-test="customer-code">
  <span>{{code||uiText('编码待补齐')}}</span>
  <span v-if="record.customerId&&record.customerBindingStatus==='bound'" class="bound-check" role="img" :aria-label="uiText('已绑定 FOP 客户')" :title="uiText('已绑定 FOP 客户')">✓</span>
  <span v-else-if="record.customerId" class="binding-note">{{uiText('关联待核查')}}</span>
 </span>
</template>
<style scoped>
.customer-code{display:inline-flex;align-items:center;gap:6px;font-size:12px;line-height:1.5;font-variant-numeric:tabular-nums;white-space:nowrap}
.bound-check{display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:50%;background:var(--color-success-soft,#e6f5ed);color:var(--color-success,#16854d);font-size:12px;font-weight:700}
.binding-note{font-size:11px;color:var(--color-text-secondary)}
</style>
