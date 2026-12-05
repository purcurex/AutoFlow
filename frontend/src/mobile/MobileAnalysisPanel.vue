<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import type { ChartId } from '@/api/fop-chart-access'
import type { LocalChartId } from '@/api/local-dashboard-analytics'
const props = defineProps<{ chartId: ChartId; title: string }>()
const LocalAnalytics = defineAsyncComponent(() => import('@/components/charts/LocalDashboardAnalytics.vue'))
const Freight = defineAsyncComponent(() => import('@/components/freight/LocalFreightAnalysis.vue'))
const root = ref<HTMLElement>()
const loaded = ref(false)
let observer: IntersectionObserver | undefined
onMounted(() => {
  if (!root.value || typeof IntersectionObserver === 'undefined') { loaded.value = true; return }
  observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return
    loaded.value = true
    observer?.disconnect()
  }, { root: root.value.closest('[data-page-scroll]'), rootMargin: '160px 0px' })
  observer.observe(root.value)
})
onBeforeUnmount(() => observer?.disconnect())
</script>
<template>
  <section ref="root" class="mobile-analysis-section" :aria-label="title" :data-analysis-chart="chartId">
    <template v-if="loaded">
      <Freight v-if="props.chartId === 'freight'" />
      <LocalAnalytics v-else :chart-id="props.chartId as LocalChartId" :title="title" />
    </template>
    <div v-else class="mobile-analysis-placeholder"><h2>{{ title }}</h2><p>滚动至此查看图表</p></div>
  </section>
</template>
