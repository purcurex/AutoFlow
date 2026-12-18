type Row = Record<string, any>
type Entry = {
  id: string
  sku: string
  unit: string
  quantity: string | null
  sourceEntries: string[]
  purchaseSubline: boolean
}

const identity = (r: Row) => r.entity + ':' + r.billId
const positiveId = (value: unknown) => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value)
function entryKey(r: Row) {
  if (!positiveId(r?.billId) || !positiveId(r.entryId) ||
      typeof r.entity !== 'string' || !/^\w+$/.test(r.entity) ||
      typeof r.entryKey !== 'string' || !/^\w+$/.test(r.entryKey)) return null
  return [r.entity, r.billId, r.entryKey, r.entryId].join('/')
}
function decimal(v: unknown) {
  // Keep the exact decimal, including zero. Never round through a JS number.
  if (typeof v !== 'string' || !/^-?\d{1,30}(?:\.\d{1,20})?$/.test(v)) return null
  return v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v
}

/** Scope the ENTRY subgraph to verified paths from this authorized order.
 * A valid document graph does not imply that any quantity is attributable. */
export function projectEntryAllocations(raw: Row, root: string, documents: Row[], edges: Row[]) {
  const byDocument = new Map<string, Entry[]>()
  const unavailable = { byDocument, quantityComplete: false }
  if (raw.level !== 'ENTRY' || raw.complete !== true) return unavailable
  const { entries, entryLinks, allocations } = raw
  if (![entries, entryLinks, allocations].every(v => Array.isArray(v) && v.length <= 20000)) return unavailable

  const visible = new Set(documents.map(d => d.id))
  const paths = new Set(edges.map(e => e.id))
  const rows = new Map<string, Row>()
  const claims = new Map<string, Row>()
  for (const [items, index] of [[entries, rows], [allocations, claims]] as const) {
    for (const item of items) {
      const key = entryKey(item)
      if (!key || index.has(key)) return unavailable
      index.set(key, item)
    }
  }
  let complete = raw.quantityComplete === true && raw.quantityStatus === 'DETERMINED' &&
    rows.size > 0 && rows.size === claims.size
  const incoming = new Map<string, Set<string>>()
  for (const link of entryLinks) {
    const from = entryKey(link?.source), to = entryKey(link?.target)
    if (!from || !to || !rows.has(from) || !rows.has(to)) return unavailable
    if (!paths.has(identity(link.source) + '->' + identity(link.target)) || identity(link.target) === root) {
      complete = false
      continue
    }
    const sources = incoming.get(to) ?? new Set<string>()
    sources.add(from)
    incoming.set(to, sources)
  }

  // Restrict both the target and its claimed sources. Do not return unrelated
  // lines of a shared purchase, stock usages or FOP diagnostic messages.
  const origins = new Map<string, Set<string>>()
  const outgoing = new Map<string, string[]>()
  for (const [target, sources] of incoming) for (const source of sources) {
    const targets = outgoing.get(source) ?? []
    targets.push(target)
    outgoing.set(source, targets)
  }
  // sourceEntries contains root entries, even several hops downstream.
  // Propagate only across explicit links. Bound fan-out on malformed graphs.
  let visits = 0
  for (const [start, item] of rows) {
    if (identity(item) !== root) continue
    const seen = new Set([start])
    for (const key of seen) {
      const roots = origins.get(key) ?? new Set<string>()
      roots.add(start)
      origins.set(key, roots)
      for (const next of outgoing.get(key) ?? []) {
        if (++visits > 100000) return unavailable
        seen.add(next)
      }
    }
  }

  for (const [key, row] of rows) {
    const doc = identity(row), claim = claims.get(key)
    if (claim?.status === 'NOT_APPLICABLE') continue
    if (!visible.has(doc) || !origins.has(key) || !claim || claim.direction !== 'FORWARD') {
      complete = false
      continue
    }
    const sources: unknown = claim.sourceEntries
    if (!Array.isArray(sources) || !sources.length || !sources.every(s =>
      typeof s === 'string' && origins.get(key)?.has(s))) {
      complete = false
      continue
    }
    const quantity = claim.status === 'DETERMINED' && !claim.reasonCode &&
      positiveId(row.unitId) && row.unitId === claim.unitId ? decimal(claim.attributedQuantity) : null
    if (quantity === null) complete = false
    const lines = byDocument.get(doc) ?? []
    lines.push({
      id: key, quantity, sourceEntries: doc === root ? [] : [...new Set<string>(sources)],
      sku: typeof row.skuNumber === 'string' ? row.skuNumber : '',
      unit: typeof row.unitName === 'string' ? row.unitName : '',
      purchaseSubline: row.entryKey === 'hzkj_stock_purc_sub',
    })
    byDocument.set(doc, lines)
  }
  return { byDocument, quantityComplete: complete && byDocument.has(root) }
}
