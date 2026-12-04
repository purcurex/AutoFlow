import { normalizeCollectedAnalyticsFact } from '../fop-data/collected-analytics-facts'
type Row = Record<string, any>
const stable = (v: any): string => JSON.stringify(v, (_key, value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(k => [k,value[k]])) : value)
/** Native payment time wins. Receipt evidence stays separate from the source raw document. */
export function stockPaymentFallback(stock: Row, receipts: Row[], companyId: string, entityType: 'stock' | 'fulfillment' = 'stock') {
  const sourceTypes = entityType === 'stock' ? ['C'] : ['A', 'B']
  const context = { companyId, capturedAt: new Date().toISOString(), scopeVerified: true as const }
  const native = normalizeCollectedAnalyticsFact(entityType, stock, context).facts.dates.paidAt
  if (native) return { date: native, evidence: null }
  const matches = receipts.filter(r => String(r.org_id) === companyId && r.billstatus === 'C' && r.hzkj_receive_status === 'B' && ['', '0'].includes(r.hzkj_void_status ?? '') && (
    sourceTypes.includes(r.hzkj_src_type) && r.hzkj_src_bill === stock.billno ||
    (r.entryentity ?? []).some((l: Row) => sourceTypes.includes(l.hzkj_entry_src_type) && l.hzkj_src_order === stock.billno)
  )).map(r => ({ r, date: normalizeCollectedAnalyticsFact('receipt', r, context).facts.dates.paidAt })).filter(x => x.date)
  matches.sort((a,b) => String(a.r.id).localeCompare(String(b.r.id)))
  const times = new Set(matches.map(x => x.date.value))
  // Multiple distinct collection times require explicit business selection; do not invent one.
  if (times.size !== 1) return { date: null, evidence: null }
  return { date: matches[0].date, evidence: { basis: 'linked_received_receipt', sourceField: 'hzkj_receive_time', receiptIds: matches.map(x => x.r.id), receiptNumbers: matches.map(x => x.r.billno), value: matches[0].date.value } }
}
export async function refreshStockPaymentFallback(db: any, batchId: string, companyId: string) {
  const stocks = await db.query("SELECT source_id,raw,paid_at,facts FROM hz_fop_collected_analytics_facts WHERE batch_id=$1 AND company_id=$2 AND entity_type='stock'", [batchId, companyId])
  const receipts = await db.query("SELECT raw FROM hz_fop_collected_analytics_facts WHERE batch_id=$1 AND company_id=$2 AND entity_type='receipt'", [batchId, companyId])
  const receiptRows = receipts.map((r: Row) => r.raw)
  const numbers = new Map<string, number>()
  for (const s of stocks) numbers.set(s.raw.billno, (numbers.get(s.raw.billno) ?? 0) + 1)
  let supplemented = 0, changed = 0
  for (const s of stocks) {
    const { date, evidence } = stockPaymentFallback(s.raw, numbers.get(s.raw.billno) === 1 ? receiptRows : [], companyId)
    const facts = { ...s.facts, dates: { ...s.facts.dates, paidAt: date }, paymentTimeFallback: evidence }
    const value = date?.value ?? null
    if (evidence) supplemented++
    if ((s.paid_at ? new Date(s.paid_at).toISOString() : null) === value && stable(s.facts.paymentTimeFallback ?? null) === stable(evidence)) continue
    await db.query("UPDATE hz_fop_collected_analytics_facts SET paid_at=$3,occurred_at=$3,facts=$4 WHERE batch_id=$1 AND entity_type='stock' AND source_id=$2", [batchId, s.source_id, value, JSON.stringify(facts)])
    changed++
  }
  return { supplemented, changed }
}

/** Rebuild only missing or previously supplemented fulfillment dates using an indexed receipt lookup. */
export async function refreshFulfillmentPaymentFallback(db: any, batchId: string, companyId: string) {
  const stocks: Row[] = await db.query(`SELECT source_id,document_number,paid_at,jsonb_build_object('paymentTimeFallback',facts->'paymentTimeFallback') facts,
    jsonb_build_object('id',source_id,'billno',document_number,'hzkj_receipt_date',raw->'hzkj_receipt_date') raw
    FROM hz_fop_collected_analytics_facts WHERE batch_id=$1 AND company_id=$2 AND entity_type='fulfillment'
    AND (paid_at IS NULL OR facts->'paymentTimeFallback'->>'basis'='linked_received_receipt')`, [batchId,companyId])
  const receipts: Row[] = await db.query("SELECT raw FROM hz_fop_collected_analytics_facts WHERE batch_id=$1 AND company_id=$2 AND entity_type='receipt'",[batchId,companyId])
  const indexed = new Map<string, Row[]>()
  for (const {raw:r} of receipts) {
    const numbers = new Set<string>()
    if (['A','B'].includes(r.hzkj_src_type) && r.hzkj_src_bill) numbers.add(r.hzkj_src_bill)
    for (const l of r.entryentity ?? []) if (['A','B'].includes(l.hzkj_entry_src_type) && l.hzkj_src_order) numbers.add(l.hzkj_src_order)
    for (const n of numbers) indexed.set(n,[...(indexed.get(n)??[]),r])
  }
  const duplicates = new Set((await db.query("SELECT document_number FROM hz_fop_collected_analytics_facts WHERE batch_id=$1 AND company_id=$2 AND entity_type='fulfillment' GROUP BY document_number HAVING count(*)>1",[batchId,companyId])).map((r:Row)=>r.document_number))
  let supplemented=0,changed=0,unresolved=0
  for(const s of stocks){
    const {date,evidence}=stockPaymentFallback(s.raw,duplicates.has(s.document_number)?[]:indexed.get(s.document_number)??[],companyId,'fulfillment')
    const value=date?.value??null
    if(evidence)supplemented++;else if(!date)unresolved++
    const same=(s.paid_at?new Date(s.paid_at).toISOString():null)===value&&stable(s.facts.paymentTimeFallback??null)===stable(evidence)
    if(!same){
      const facts={...s.facts,dates:{...s.facts.dates,paidAt:date},paymentTimeFallback:evidence}
      await db.query("UPDATE hz_fop_collected_analytics_facts SET paid_at=$3,occurred_at=$3,facts=jsonb_set(jsonb_set(facts,'{dates,paidAt}',$4::jsonb->'dates'->'paidAt'),'{paymentTimeFallback}',$4::jsonb->'paymentTimeFallback') WHERE batch_id=$1 AND entity_type='fulfillment' AND source_id=$2",[batchId,s.source_id,value,JSON.stringify(facts)])
      changed++
    }
    // Do not change source paid status, raw source date, or C-end source payment time.
    if(evidence || s.facts.paymentTimeFallback){
      await db.query(`UPDATE hz_fop_collected_orders SET paid_at=$3,display=jsonb_set(jsonb_set(display,'{paidAt}',$4::jsonb),'{paymentTimeFallback}',$5::jsonb)
        WHERE batch_id=$1 AND source_id=$2 AND (paid_at IS DISTINCT FROM $3::timestamptz OR display->'paymentTimeFallback' IS DISTINCT FROM $5::jsonb)`,[batchId,s.source_id,value,JSON.stringify(value),JSON.stringify(evidence)])
    }
  }
  return {supplemented,changed,unresolved}
}
