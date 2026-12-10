import { physicalPurchaseGroups } from '../fop-data/physical-business-lines'
import { purchasePayment } from '../fop-data/purchase-payment'
import { normalizeBusinessTimestamp } from '../fop-data/fop-business-time'
type Row=Record<string,any>
/** Same-batch verified purchase facts only; an incomplete set must not imply a payment date. */
export function collectedProcurementPaidAt(parent:Row,groups:{raw:Row;display:Row}[]):string|null {
 const linked=physicalPurchaseGroups(parent,groups).filter(g=>g.raw.hzkj_cancelstatus!=='B'&&purchasePayment(g.raw)!=='cancelled')
 if(!linked.length)return null
 const dates:string[]=[]
 for(const g of linked){
  const rows=(g.display.rows??[]).filter((r:Row)=>r.orderId===parent.id)
  if(g.raw.hzkj_cancelstatus!=='A'||purchasePayment(g.raw)!=='paid'||g.display.association?.state==='conflict'||!rows.length||rows.some((r:Row)=>r.associationState!=='verified'))return null
  const date=normalizeBusinessTimestamp(g.raw.hzkj_pay_time)
  if(!date)return null
  dates.push(date)
 }
 return dates.sort()[0]
}
