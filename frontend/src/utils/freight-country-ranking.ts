import type { CustomSeriesOption, CustomSeriesRenderItem } from 'echarts'
import type { FreightSeries } from '@/api/local-freight'
import { freightBarLayout } from './freight-chart-layout'
import { countryFlagPattern } from './country-chart-flags'

/** Rank independently in each period; never move the combined remainder ahead of a country. */
export function freightCountryOrder(rows: FreightSeries[], period: number): number[] {
  return rows.map((_, index) => index).sort((a, b) => {
    const left = rows[a]!, right = rows[b]!
    if ((left.id === '__others') !== (right.id === '__others')) return left.id === '__others' ? 1 : -1
    const amount = (row: FreightSeries) => Number(row.values[period]?.amount ?? 0)
    return amount(right) - amount(left)
      || (right.values[period]?.billCount ?? 0) - (left.values[period]?.billCount ?? 0)
      || left.id.localeCompare(right.id)
  })
}

/** Retain one series per country and one data index per period for legend filtering and drill-down. */
export function freightCountrySeries(rows: FreightSeries[], comparison: boolean): CustomSeriesOption[] {
  const orders = rows[0]?.values.map((_, period) => freightCountryOrder(rows, period)) ?? []
  const renderItem: CustomSeriesRenderItem = (params, api) => {
    const period = Number(api.value(0)), raw = api.value(1), value = Number(raw)
    if (raw == null || !Number.isFinite(value)) return
    const visible = new Set(api.currentSeriesIndices())
    const order = (orders[period] ?? []).filter(index => visible.has(index))
    const rank = order.indexOf(params.seriesIndex)
    if (rank < 0) return
    const band = api.size?.([1, 0])
    const bandWidth = Array.isArray(band) ? Math.abs(band[0]!) : Math.abs(band ?? 0)
    const width = Math.min(freightBarLayout.barMaxWidth, bandWidth * .6 / Math.max(1, order.length + (order.length - 1) * .6))
    const zero = api.coord([period, 0]), end = api.coord([period, value])
    const groupWidth = width * (order.length + (order.length - 1) * .6)
    const fill = api.visual('color')
    return {
      type: 'rect', focus: 'series',
      shape: { x: zero[0]! - groupWidth / 2 + rank * width * 1.6, y: Math.min(zero[1]!, end[1]!), width, height: Math.abs(end[1]! - zero[1]!) },
      style: { fill: fill && typeof fill === 'object' && 'image' in fill ? countryFlagPattern(fill.image as string, width) : fill },
    }
  }
  return rows.map(row => ({
    id: row.id, name: row.label, type: 'custom', coordinateSystem: 'cartesian2d', clip: true,
    renderItem, dimensions: ['period', 'freight'], encode: { x: 0, y: 1 },
    data: row.values.map((value, period) => [period, comparison ? value.delta === null ? null : Number(value.delta) : Number(value.amount)]),
  }))
}
