<script setup lang="ts">
import { computed } from 'vue'
import { useTheme } from '@/composables/useTheme'
import { uiText } from '@/i18n/ui-text'
import { departmentChartColor } from '@/utils/department-chart-colors'
import { themedEmployeeColor } from '@/utils/employee-chart-colors'
import { compareBusinessDepartments } from '@/utils/salesperson-revenue-chart'
const props = defineProps<{ names: string[] }>()
const { isDark } = useTheme()
const departments = computed(() => [...new Set(props.names)].sort(compareBusinessDepartments))
</script>
<template>
  <span v-for="name in departments" :key="name" class="department-key"><i :style="{ background: themedEmployeeColor(departmentChartColor(name), isDark) }" />{{ uiText(name) }}</span>
</template>
<style scoped>
.department-key{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}.department-key i{display:inline-block;width:10px;height:10px;border-radius:2px;flex-shrink:0}
</style>
