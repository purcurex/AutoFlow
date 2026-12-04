type Row = Record<string, any>
const text = (v: unknown): string | null => typeof v === 'string' && v.trim() ? v.trim() : null
/** FOP bill-type reference; never infer sample orders from number, amount or SKU. */
export function orderDocumentType(raw: Row) {
  const ref = raw.hzkj_billtype
  const name = ref?.name
  return {
    orderTypeCode: text(ref?.number) ?? text(raw.hzkj_billtype_number),
    orderTypeName: text(name) ?? text(name?.zh_CN) ?? text(raw.hzkj_billtype_name),
  }
}

/** Explicit source type and a known zero amount; missing amounts are never zero. */
export function isZeroAmountSampleOrder(raw: Row | undefined): boolean {
  return !!raw && orderDocumentType(raw).orderTypeCode === 'hzkj_orders_BT_Sample'
    && /^-?0+(?:\.0+)?$/.test(String(raw.hzkj_total_amount ?? '').trim())
}
export function sampleOrderSql(raw = 'raw'): string {
  return `coalesce(coalesce(NULLIF(${raw}->'hzkj_billtype'->>'number',''),${raw}->>'hzkj_billtype_number')='hzkj_orders_BT_Sample',false)`
}
export function zeroAmountSampleOrderSql(raw = 'raw'): string {
  return `(${sampleOrderSql(raw)} AND coalesce(trim(${raw}->>'hzkj_total_amount') ~ '^-?0+([.]0+)?$',false))`
}

/** Both native types share hzkj_orders and all fulfillment workbench queues. */
export const fulfillmentOrderTypeCodes = ['hzkj_orders_BT','hzkj_orders_BT_Sample'] as const
export function isFulfillmentOrderType(code: unknown): boolean {
  return typeof code === 'string' && (fulfillmentOrderTypeCodes as readonly string[]).includes(code)
}
