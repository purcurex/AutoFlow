<script setup lang="ts">
import {workbenchSyncNotice} from '@/composables/sharedWorkbenchSync'
import { isMobileQueryMode } from '@/mobile/query-mode'
import { computed, inject } from 'vue'
import { workbenchRefreshActions } from '@/composables/useWorkbenchRefresh'
import { workbenchRefreshTarget } from '@/composables/workbenchRefreshTarget'
import { useI18n } from 'vue-i18n'
import { RefreshCw } from 'lucide-vue-next'

defineProps<{ busy?: boolean; disabled?: boolean; offline?: boolean; refreshedAt?: string | null }>()
const emit=defineEmits<{ refresh: [] }>()
const actions=inject(workbenchRefreshActions,undefined)
async function refresh(){
 if(isMobileQueryMode()||!actions){emit('refresh');return}
 if(actions.syncing.value)return
 if(await actions.request())emit('refresh')
}
const { locale } = useI18n()
const target = inject(workbenchRefreshTarget, undefined)
const refreshTarget = computed(() => target?.value ?? null)
const zh = computed(() => String(locale.value).startsWith('zh'))
const text = (cn: string, en: string) => zh.value ? cn : en
const syncNotice=computed(()=>workbenchSyncNotice(actions?.notice.value??'',zh.value))
function time(value?: string | null) {
  return value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat(zh.value ? 'zh-CN' : 'en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(value))
    : '—'
}
</script>

<template>
  <Teleport :to="refreshTarget || 'body'" :disabled="!refreshTarget">
  <div class="workbench-refresh-control">
    <span class="workbench-refresh-status" aria-live="polite">
      <span :role="actions?.error.value ? 'alert' : undefined">{{ syncNotice || (offline ? text('网络已断开', 'Offline') : busy ? text('正在查询…', 'Loading…') : actions?.syncing.value ? text('正在同步…','Syncing…') : actions?.automatic.value ? text('自动更新', 'Auto-updating') : text('手动刷新', 'Manual refresh')) }}</span>
      <span>{{ text('最近查询', 'Last queried') }} {{ time(refreshedAt) }} · UTC+8</span>
    </span>
    <button type="button" class="workbench-button workbench-refresh refresh-orders" :disabled="busy || disabled || offline || (!isMobileQueryMode() && actions?.syncing.value)" :aria-busy="!!busy || actions?.syncing.value" :title="syncNotice" @click="refresh">
      <RefreshCw :size="15" :class="{ spinning: busy || actions?.syncing.value }" />{{ text('刷新', 'Refresh') }}
    </button>
  </div>
  </Teleport>
</template>

<style scoped>
/* Match the export toolbar's inset, including its enclosing panel's 1px border. */
.workbench-refresh-control{display:grid;grid-template-columns:190px 78px;align-items:center;gap:12px;flex-shrink:0;margin-inline-end:calc(var(--workbench-filter-inline-padding,20px) + 1px)}
.workbench-refresh-status{min-width:0;display:grid;grid-template-rows:20px 20px;text-align:right;font-size:11px;line-height:20px;color:var(--color-text-secondary);white-space:nowrap;font-variant-numeric:tabular-nums}

.spinning{animation:workbench-refresh-spin 1s linear infinite}
@keyframes workbench-refresh-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.spinning{animation:none}}
</style>
