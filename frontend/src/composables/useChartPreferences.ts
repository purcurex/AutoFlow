import { onBeforeUnmount, watch, type Ref } from 'vue'
import { isMobileQueryMode } from '@/mobile/query-mode'
import { captureSession, isCurrentSession, onSessionReset } from '@/utils/session'

type Value = string | number | boolean
type Values<F extends Record<string, Ref<Value>>> = { [K in keyof F]: F[K]['value'] }
type Rules<T> = { [K in keyof T]: (value: unknown) => boolean }

export const preferenceChoice = (...values: Value[]) => (value: unknown) => values.includes(value as Value)
export const preferenceId = (value: unknown) => typeof value === 'string' && value.length <= 200
export const preferenceDate = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value

function accountId(): string {
  try {
    const id = JSON.parse(localStorage.getItem('user') ?? 'null')?.id
    return typeof id === 'string' && id.length > 0 && id.length <= 200 ? id : ''
  } catch { return '' }
}

/** Persist filter scalars only. Authorization and business results stay session-bound. */
export function useChartPreferences<F extends Record<string, Ref<Value>>>(
  chart: string,
  fields: F,
  rules: Rules<Values<F>>,
  normalize: (values: NoInfer<Values<F>>, phase: 'restore' | 'save') => Values<F> | null = values => values,
) {
  const user = accountId(), session = captureSession()
  const key = `autoflow-chart-preferences:v1:${encodeURIComponent(user)}:${isMobileQueryMode() ? 'mobile' : 'desktop'}:${chart}`
  const names = Object.keys(fields) as (keyof F)[]
  const snapshot = () => Object.fromEntries(names.map(name => [name, fields[name]!.value])) as Values<F>
  let active = !!user, restored = false
  if (active) {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (saved?.version === 1 && saved.filters && typeof saved.filters === 'object' && !Array.isArray(saved.filters)) {
        const values = snapshot()
        for (const name of names) if (rules[name](saved.filters[name])) values[name] = saved.filters[name]
        const normalized = normalize(values, 'restore')
        if (normalized && names.every(name => rules[name](normalized[name]))) {
          for (const name of names) fields[name]!.value = normalized[name]
          restored = true
        }
      }
    } catch { /* Unavailable storage or obsolete preferences retain the existing defaults. */ }
  }
  function save(resetting = false) {
    if (!active || accountId() !== user || (!resetting && !isCurrentSession(session))) return
    const values = normalize(snapshot(), 'save')
    if (!values || !names.every(name => rules[name](values[name]))) return
    try { localStorage.setItem(key, JSON.stringify({ version: 1, filters: values })) } catch { /* Filtering works without browser storage. */ }
  }
  const unwatch = watch(() => names.map(name => fields[name]!.value), () => save(), { flush: 'post' })
  // Capture pending edits before component reset handlers replace filters with defaults.
  const off = onSessionReset(() => { save(true); active = false })
  onBeforeUnmount(() => { save(); active = false; unwatch(); off() })
  return { restored }
}
