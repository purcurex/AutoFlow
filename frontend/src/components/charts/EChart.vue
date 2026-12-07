<script setup lang="ts">
import { fitChartWidth } from '@/utils/fit-chart-width'
import { uiText } from '@/i18n/ui-text'
import { isMobileQueryMode } from '@/mobile/query-mode'
import { mobileChartPage } from '@/mobile/chart-layout'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useChartCapabilities } from '@/composables/useChartAccess'
import { useTheme } from '@/composables/useTheme'
import { applyChartTheme } from '@/utils/chartTheme'
import { init, use, type EChartsCoreOption, type EChartsType } from 'echarts/core'
import { BarChart, LineChart, CustomChart } from 'echarts/charts'
import { AriaComponent, DataZoomComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, ToolboxComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'

use([BarChart, LineChart, CustomChart, AriaComponent, DataZoomComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, ToolboxComponent, SVGRenderer])
const props = withDefaults(defineProps<{ option: EChartsCoreOption; label: string; canExport?: boolean; logisticsColors?: boolean; countryColors?: boolean; fitWidth?: boolean; allCategoryLabels?: boolean; legendFocus?: boolean }>(), { canExport: undefined, legendFocus: true })
const { canExport: inheritedExport } = useChartCapabilities()
const { isDark, palette } = useTheme()
const allowExport = computed(() => !isMobileQueryMode() && (props.canExport ?? inheritedExport.value))
export interface ChartClick { seriesId?: string; seriesIndex?:number; dataIndex?: number; name?: string }
export interface ChartZoom { start?: number; end?: number; startValue?: number; endValue?: number; batch?: ChartZoom[] }
const emit = defineEmits<{ select: [event: ChartClick]; zoom: [event: ChartZoom] }>()
defineExpose({ zoom: (event: ChartZoom) => {
  chart?.dispatchAction({ ...(event.batch?.[0] ?? event), type: 'dataZoom' }, { silent: true })
  rememberRange()
} })
const mobile=isMobileQueryMode(), mobilePage=ref(0)
const pageWindow=computed(()=>mobileChartPage(props.option,mobilePage.value))
const element = ref<HTMLDivElement>()
let chart: EChartsType | undefined
let observer: ResizeObserver | undefined
let frame: number | undefined
let dragOrigin: { x: number; y: number } | undefined
let dragged = false
let focusedLegend: string | undefined
let acceptedRanges: { dataZoomIndex: number; start: number; end: number }[] = []

function rememberRange() {
  const ranges = chart?.getOption().dataZoom as { start: number; end: number }[] | undefined
  acceptedRanges = (ranges ?? []).map(({ start, end }, dataZoomIndex) => ({ dataZoomIndex, start, end }))
}
function renderOption(preserveRange = false, styleOnly = false) {
  if (!chart) return
  const base=mobile?pageWindow.value.option:props.option
  const source=props.fitWidth?fitChartWidth(base,element.value?.clientWidth||600,props.allCategoryLabels):base
  const raw = source.dataZoom
  const sliders = (Array.isArray(raw) ? raw : raw ? [raw] : [])
    .filter(item => item.type !== 'inside')
    .map((item, index) => ({
      ...item, brushSelect: false, zoomLock: true,
      ...(preserveRange && acceptedRanges[index] ? {
        start: acceptedRanges[index].start, end: acceptedRanges[index].end,
        startValue: undefined, endValue: undefined,
      } : {}),
    }))
  const filterToolbox = (item: Record<string, any>) => {
    const feature = { ...item.feature }
    if (!allowExport.value) { delete feature.saveAsImage; delete feature.dataView }
    return { ...item, feature }
  }
  const toolbox = source.toolbox
  const themed = applyChartTheme({ ...source, ...(toolbox ? { toolbox: Array.isArray(toolbox) ? toolbox.map(filterToolbox) : filterToolbox(toolbox) } : {}), dataZoom: sliders }, isDark.value, palette.value, props.logisticsColors, props.countryColors, element.value?.clientWidth || undefined)
  if(props.legendFocus){
    const series=(Array.isArray(themed.series)?themed.series:themed.series?[themed.series]:[]) as Record<string,any>[]
    if(focusedLegend&&!series.some(s=>s.name===focusedLegend))focusedLegend=undefined
    themed.series=series.map(s=>focusedLegend&&s.name!==focusedLegend?{...s,data:Array.isArray(s.data)?s.data.map((point:any)=>point&&typeof point==='object'&&!Array.isArray(point)?{...point,itemStyle:{...point.itemStyle,color:'#94a3b8',opacity:0.35}}:point):s.data,itemStyle:{...s.itemStyle,color:'#94a3b8',opacity:0.35},lineStyle:{...s.lineStyle,color:'#94a3b8',opacity:0.35},areaStyle:{...s.areaStyle,color:'#94a3b8',opacity:0.06},label:{...s.label,show:false},silent:true,emphasis:{disabled:true}}:s)
    const legends=Array.isArray(themed.legend)?themed.legend:themed.legend?[themed.legend]:[]
    const names=series.map(s=>s.name).filter((name):name is string=>typeof name==='string'&&!!name)
    themed.legend=legends.map(legend=>({...legend,selected:Object.fromEntries(names.map(name=>[name,true])),data:(legend.data??names).map((entry:any)=>{
      const item=typeof entry==='string'?{name:entry}:entry
      return {...item,...focusedLegend&&item.name!==focusedLegend?{itemStyle:{...item.itemStyle,color:'#94a3b8'},textStyle:{...item.textStyle,color:'#94a3b8'}}:{}}
    })}))
    if(focusedLegend){
      const focus=focusedLegend
      const original=themed.tooltip as Record<string,any>|undefined
      const formatValue=(value:any,index:number)=>{
        if(value==null)return '—'
        const formatter=series[index]?.tooltip?.valueFormatter??original?.valueFormatter
        if(typeof formatter==='function')return formatter(value)
        const axis=Array.isArray(themed.yAxis)?themed.yAxis[series[index]?.yAxisIndex??0]:themed.yAxis
        const format=axis?.axisLabel?.formatter
        return typeof format==='function'?format(value):typeof format==='string'?format.replace('{value}',String(value)):typeof value==='number'?value.toLocaleString(undefined,{maximumFractionDigits:2}):String(value)
      }
      themed.tooltip={...original,confine:true,renderMode:'richText',formatter:(raw:any)=>{
        const points=(Array.isArray(raw)?raw:[raw]).filter(p=>p&&p.seriesName===focus)
        if(!points.length)return ''
        const heading=points[0].axisValueLabel??points[0].name
        return [heading,...points.map(p=>`${p.seriesName}：${formatValue(p.value,p.seriesIndex)}`)].filter(Boolean).join('\n')
      }}
    }
  }
  if (styleOnly) {
    // Recolor the existing scene; preserve legend selection and avoid entry animations.
    const current = chart.getOption()
    if (!props.legendFocus && themed.legend && current.legend) {
      const legends = Array.isArray(themed.legend) ? themed.legend : [themed.legend]
      const previous = current.legend as { selected?: Record<string, boolean> }[]
      themed.legend = legends.map((legend, index) => ({ ...legend, selected: previous[index]?.selected }))
    }
    chart.setOption({ ...themed, animation: false }, { notMerge: false })
  } else chart.setOption({...themed,animation:false,animationDurationUpdate:0}, { notMerge: true })
  dragged = false
  rememberRange()
}
function startDrag(event: PointerEvent) {
  dragged = false
  dragOrigin = event.button === 0 ? { x: event.clientX, y: event.clientY } : undefined
}
function moveDrag(event: PointerEvent) {
  if (dragOrigin && event.buttons && Math.hypot(event.clientX - dragOrigin.x, event.clientY - dragOrigin.y) >= 3) dragged = true
}
function endDrag() { dragOrigin = undefined }
function changeRange(event: ChartZoom) {
  // ECharts also jumps its slider on a single track click. Restore that change;
  // only an actual drag may alter the user's window or synchronize other charts.
  if (!dragged) {
    if (acceptedRanges.length) chart?.dispatchAction({ type: 'dataZoom', batch: acceptedRanges }, { silent: true })
    return
  }
  rememberRange()
  emit('zoom', event)
}

onMounted(() => {
  if (!element.value) return
  chart = init(element.value, undefined, { renderer: 'svg' })
  renderOption()
  chart.on('click', event => emit('select', event as ChartClick))
  chart.on('legendselectchanged', event => {
    if(!props.legendFocus)return
    const name=(event as {name:string}).name
    focusedLegend=focusedLegend===name?undefined:name
    renderOption(true)
  })
  chart.on('datazoom', event => changeRange(event as ChartZoom))
  window.addEventListener('pointermove', moveDrag, true)
  window.addEventListener('pointerup', endDrag, true)
  window.addEventListener('pointercancel', endDrag, true)
  observer = new ResizeObserver(() => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      chart?.resize()
      if (props.countryColors || props.fitWidth) renderOption(true, true)
    })
  })
  observer.observe(element.value)
})
watch([() => props.option, allowExport, isDark, palette, () => props.logisticsColors, () => props.countryColors], ([option, access, dark, color, logistics, countries], [previousOption, previousAccess, previousDark, previousColor, previousLogistics, previousCountries]) => {
  const styleOnly = option === previousOption && access === previousAccess && (dark !== previousDark || color !== previousColor || logistics !== previousLogistics || countries !== previousCountries)
  if(option!==previousOption){mobilePage.value=0;focusedLegend=undefined}
  renderOption(styleOnly, styleOnly)
})
function turnPage(delta:number){mobilePage.value=Math.max(0,Math.min(pageWindow.value.pages-1,mobilePage.value+delta));renderOption()}
onBeforeUnmount(() => {
  observer?.disconnect()
  if (frame !== undefined) cancelAnimationFrame(frame)
  chart?.dispose()
  window.removeEventListener('pointermove', moveDrag, true)
  window.removeEventListener('pointerup', endDrag, true)
  window.removeEventListener('pointercancel', endDrag, true)
})
</script>

<template>
  <div class="h-full min-h-64 w-full min-w-0 chart-frame" :class="{'mobile-chart-frame':mobile}">
   <div ref="element" data-chart-tooltip-boundary class="chart-canvas" role="img" :aria-label="label" @pointerdown.capture="startDrag" />
   <nav v-if="mobile&&pageWindow.pages>1" class="mobile-chart-pager" :aria-label="`${label} · ${uiText('图表分页')}`">
    <button :disabled="mobilePage===0" @click="turnPage(-1)" :aria-label="uiText('上一组数据')">{{ uiText('上一组') }}</button>
    <span aria-live="polite">{{pageWindow.start+1}}–{{pageWindow.end+1}} / {{pageWindow.count}}</span>
    <button :disabled="mobilePage>=pageWindow.pages-1" @click="turnPage(1)" :aria-label="uiText('下一组数据')">{{ uiText('下一组') }}</button>
   </nav>
  </div>
</template>

<style scoped>
.chart-frame{display:flex;flex-direction:column}.chart-canvas{flex:1;min-height:0;width:100%}
.mobile-chart-frame{min-width:0!important;max-width:100%;touch-action:pan-y}
.mobile-chart-pager{display:flex;align-items:center;justify-content:center;gap:16px;padding:5px 0 0;font-size:11px;color:var(--color-text-secondary);flex-shrink:0}
.mobile-chart-pager button{min-height:36px;padding:6px 12px;border:1px solid var(--color-border);border-radius:8px;color:var(--color-primary);background:var(--color-surface)}
.mobile-chart-pager button:disabled{opacity:.4}
</style>
