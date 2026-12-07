<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import WorkbenchStatusBadge from './WorkbenchStatusBadge.vue'
const props = defineProps<{ code?: string | null; name?: string | null }>()
const { locale } = useI18n()
const sample = computed(() => props.code?.trim()
  ? props.code.trim() === 'hzkj_orders_BT_Sample'
  : props.name?.trim() === '样品订单')
</script>

<template><div v-if="sample" class="order-type-label"><WorkbenchStatusBadge tone="warning">{{ locale.startsWith('zh') ? '样品订单' : 'Sample order' }}</WorkbenchStatusBadge></div></template>

<style scoped>
.order-type-label{display:flex;justify-content:flex-start;margin-top:6px;white-space:nowrap}
.order-type-label :deep(.workbench-status-badge){color:#875000;background:color-mix(in srgb,#f6b438 18%,var(--color-surface));border-color:color-mix(in srgb,#cc850c 48%,var(--color-border));font-weight:600}
:global(.dark) .order-type-label :deep(.workbench-status-badge){color:#ffd684;background:color-mix(in srgb,#e9a629 18%,var(--color-surface));border-color:#956a28}
</style>
