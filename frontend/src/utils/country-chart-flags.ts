import { COUNTRY_FLAGS } from './countryFlags'
import { freightBarLayout } from './freight-chart-layout'
import type { EChartsCoreOption } from 'echarts/core'

const aliases: Record<string, string> = { USA: 'US', GBR: 'GB', UK: 'GB', AUS: 'AU', DEU: 'DE', FRA: 'FR', CHE: 'CH', CAN: 'CA', ESP: 'ES', ITA: 'IT', AUT: 'AT' }

export function countryChartFlag(value: unknown): string | undefined {
  const code = String(value ?? '').trim().toUpperCase()
  return Object.hasOwn(COUNTRY_FLAGS, aliases[code] ?? code) ? COUNTRY_FLAGS[aliases[code] ?? code] : undefined
}

/** Match each 4:3 flag tile to the bar width, including narrow viewports. */
export function countryFlagBarWidth(option: EChartsCoreOption, viewportWidth = 1024): number {
  const grid = Array.isArray(option.grid) ? option.grid[0] : option.grid
  const axis = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis
  const count = Array.isArray(option.series) ? option.series.length : 1
  const periods = axis?.data?.length || 1
  const margin = (value: unknown, fallback: number) => typeof value === 'number' ? value : typeof value === 'string' && value.endsWith('%') ? viewportWidth * parseFloat(value) / 100 : fallback
  const plotWidth = Math.max(1, viewportWidth - margin(grid?.left, 75) - margin(grid?.right, 24))
  const width = plotWidth / periods * .6 / Math.max(1, count + (count - 1) * .6)
  return Math.max(.5, Math.min(freightBarLayout.barMaxWidth, width))
}

export function countryFlagPattern(image: string, width: number) {
  return { image, imageWidth: width, imageHeight: width * .75, repeat: 'repeat-y' as const }
}
