<script setup lang="ts">
import { uiText } from '@/i18n/ui-text'
import { onBeforeUnmount, ref } from 'vue'
import { useRouter } from 'vue-router'
import { opportunitiesApi, opportunityError } from '@/api/opportunities'
import CustomerPicker from './CustomerPicker.vue'
import type { FopCustomer } from '@/api/opportunities'
import { onSessionReset } from '@/utils/session'
const props = defineProps<{ leadId: string }>()
const router = useRouter(), busy = ref(false), error = ref('')
const choosing=ref(false)
let generation = 0
const cleanup = onSessionReset(() => { generation++; error.value = ''; busy.value = false; choosing.value=false })
onBeforeUnmount(() => { generation++; cleanup() })
async function generate(customer?:FopCustomer,opportunityId?:string) {
  choosing.value=false
  if (busy.value) return
  const ticket = ++generation
  busy.value = true; error.value = ''
  try { const opportunity = await opportunitiesApi.fromLead(props.leadId,customer?{customerId:customer.id,opportunityId}:{}); if (ticket === generation) await router.push(`/opportunities/${opportunity.id}`) }
  catch (e) { if (ticket === generation) error.value = opportunityError(e) }
  finally { if (ticket === generation) busy.value = false }
}
</script>
<template><span class="opportunity-generate"><button type="button" class="btn btn-secondary" :disabled="busy" @click="choosing=true">{{ busy ? uiText('生成中…') : uiText('生成商机') }}</button><span v-if="error" role="alert" class="block text-xs text-red-600 mt-1">{{ error }}</span><CustomerPicker v-if="choosing" allow-skip choose-opportunity @select="generate" @skip="generate()" @close="choosing=false" /></span></template>
