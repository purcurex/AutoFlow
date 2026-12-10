import { NotFoundException, ConflictException } from '@nestjs/common'
import type { LocalSupplierRead } from '../fop-data/native-supplier-contact'
type Row=Record<string,any>
/** Read only the same published batch as the authorized root. Never fall back to FOP. */
export function localSupplierSource(db:{query:(sql:string,params?:any[])=>Promise<Row[]>},batch:{id:string;company_id:string}):LocalSupplierRead {
 return {document:async(kind,expected)=>{
  const entity={purchase:'purchase',inbound:'inbound',receipt:'receipt_notice'}[kind]
  const params:any[]=[batch.id,entity],clauses=['batch_id=$1','entity_type=$2']
  if(expected.id){params.push(expected.id);clauses.push(`source_id=$${params.length}`)}
  if(expected.number){params.push(expected.number);clauses.push(`raw->>'billno'=$${params.length}`)}
  if(params.length===2)throw new NotFoundException('采购来源单据未明确')
  const rows=await db.query(`/* supplier-local-source */ SELECT raw FROM hz_fop_collected_entities WHERE ${clauses.join(' AND ')} LIMIT 2`,params)
  if(rows.length!==1)throw new NotFoundException({code:'supplier_source_not_synced',message:'关联采购来源单据未同步或不唯一，请在同步完成后重试。'})
  const raw=rows[0].raw,company=raw?.org_id??raw?.org?.id
  if(!raw||company!=null&&String(company)!==batch.company_id)throw new ConflictException('采购来源公司不一致，请核查同步数据。')
  return raw
 }}
}
