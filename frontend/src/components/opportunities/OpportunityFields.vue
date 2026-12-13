<script setup lang="ts">
import { uiText } from '@/i18n/ui-text'
import CountryPicker from '@/components/ui/CountryPicker.vue'
import type { OpportunityFields, OpportunityOptions } from '@/api/opportunities'
const draft = defineModel<OpportunityFields>({ required: true })
defineProps<{ options: OpportunityOptions; disabled?: boolean; masterBound?:boolean; ownership?:{ownerName?:string;departmentName?:string|null} }>()
</script>
<template><fieldset :disabled="disabled" class="opportunity-fields">
 <template v-if="ownership"><label>{{uiText('业务员')}}<input :value="ownership.ownerName||'—'" :aria-label="uiText('业务员')" readonly class="input" /></label><label>{{uiText('业务部门')}}<input :value="ownership.departmentName||uiText('未设置')" :aria-label="uiText('业务部门')" readonly class="input" /></label></template>
 <label>{{ uiText("客户名称") }} <b>*</b><input v-model="draft.customerName" name="customerName" :disabled="masterBound" class="input" required maxlength="160" /></label>
 <label>{{ uiText("商机阶段") }}<select v-model="draft.stage" name="stage" class="input"><option :value="null">{{ uiText("请选择") }}</option><option v-for="item in options.stages" :key="item.value" :value="item.value">{{uiText(item.label)}}</option></select></label>
 <label>{{ uiText("预计日均量") }}<select v-model="draft.dailyVolume" name="dailyVolume" class="input"><option :value="null">{{ uiText("请选择") }}</option><option v-for="item in options.dailyVolumes" :key="item.value" :value="item.value">{{uiText(item.label)}}</option></select></label>
 <label>{{ uiText("预计月订单额 (USD)") }}<input v-model="draft.monthlyAmount" name="monthlyAmount" class="input" inputmode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" :placeholder='uiText("请输入金额")' /></label>
 <label>{{ uiText("主卖产品") }}<input v-model="draft.mainProducts" class="input" maxlength="4000" /></label>
 <label>{{ uiText("国家") }}<CountryPicker v-model="draft.country" :disabled="disabled||masterBound" /></label>
 <label>{{ uiText("城市") }}<input v-model="draft.city" class="input" maxlength="120" /></label>
 <label>{{ uiText("登记日期") }} <b>*</b><input v-model="draft.registeredOn" type="date" required class="input" /></label>
 <label>WhatsApp<input v-model="draft.whatsapp" class="input" maxlength="120" :placeholder='uiText("国家区号及号码")' /></label>
 <label class="span-2">{{ uiText("店铺链接") }}<input v-model="draft.storeUrl" type="url" pattern="https?://.*" class="input" maxlength="1000" placeholder="https://" /></label>
 <label class="span-2">{{ uiText("客户经营范围") }}<textarea v-model="draft.businessScope" class="input" rows="2" maxlength="4000" /></label>
 <label class="full">{{ uiText("本周跟进情况") }}<textarea v-model="draft.currentFollowUp" name="currentFollowUp" class="input" rows="3" maxlength="8000" /></label>
 <label class="span-2">{{ uiText("下周计划") }}<textarea v-model="draft.nextFollowUpPlan" class="input" rows="3" maxlength="8000" /></label>
 <label class="span-2">{{ uiText("问题反馈") }}<textarea v-model="draft.problemFeedback" class="input" rows="3" maxlength="8000" /></label>
</fieldset></template>
<style scoped>
.opportunity-fields{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px;border:0;padding:24px;margin:0;min-width:0}.opportunity-fields label{font-size:12px;font-weight:500;min-width:0}.input{margin-top:8px;width:100%}textarea{resize:vertical}.span-2{grid-column:span 2}.full{grid-column:1/-1}b{color:#c25252}.opportunity-fields:disabled{opacity:.8}@media(max-width:1100px){.opportunity-fields{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){.opportunity-fields{grid-template-columns:1fr;padding:18px}.span-2{grid-column:1}}
</style>
