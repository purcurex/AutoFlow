<script setup lang="ts">
import { useI18n } from 'vue-i18n'
defineProps<{ visible?:boolean }>()
const {locale}=useI18n()
</script>
<template><p v-if="visible" class="local-query-notice" role="status">{{ String(locale).startsWith('zh') ? '更新暂未完成，当前保留上次成功查询结果，稍后自动重试。' : 'Update pending. Showing the last successful result and retrying shortly.' }}</p></template>
<style scoped>.local-query-notice{margin:0;padding:8px 18px;color:var(--color-text-secondary);background:var(--color-background);font-size:12px;border-bottom:1px solid var(--color-border)}</style>
