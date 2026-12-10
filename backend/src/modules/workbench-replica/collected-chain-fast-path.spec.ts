import {rebuildCollectedChain,chainSourceSignature} from './collected-chain-storage'
import {chainId} from './collected-business-chain'
const batch={id:'b',workspace_owner_id:'u',tenant_id:'tenant',company_id:'100000',source_as_of:'2026-12-09',metadata:{}}
const rows=[{key:'chain-reset',generation:'g',revision:'0'}]
const connectionId=chainId('u','tenant','offline-collected-chain')
const scope=JSON.stringify({connectionId,companyId:chainId(connectionId,'100000'),sourceCompanyId:'100000',datasetId:chainId('b','collected-business-chain')})
function fixture(patch:any={},revision=rows){
 let inputReads=0
 const q={query:jest.fn(async(sql:string)=>{
  if(sql.includes('SELECT * FROM hz_fop_collected_batches'))return [batch]
  if(sql.includes('SELECT c.id AS connection_id'))return []
  if(sql.includes(' AS tracked'))return [{tracked:true}]
  if(sql.includes('to_regclass'))return [{available:true}]
  if(sql.includes('FROM public.hz_local_query_revisions'))return revision
  if(sql.includes('SELECT * FROM hz_fop_collected_chains'))return [{dataset_id:chainId('b','collected-business-chain'),mapping_version:4,source_signature:chainSourceSignature(batch),summary:{documents:1,inputRevision:JSON.stringify(rows),inputScope:scope},...patch}]
  if(sql.includes('SELECT company_id,connection_id,snapshot_id FROM hz_fop_datasets'))return [{company_id:chainId(connectionId,'100000'),connection_id:connectionId,snapshot_id:'collected:b'}]
  if(sql.includes('SELECT source_id,raw,display')){inputReads++;throw Error('full input load')}
  return []
 })}
 return {q,reads:()=>inputReads}
}
it('skips full input reads when transactional revision, scope, source and mapping are unchanged',async()=>{
 const {q,reads}=fixture();expect(await rebuildCollectedChain(q as any,'b')).toMatchObject({reused:true,documents:1});expect(reads()).toBe(0)
})
it.each([
 ['mapping',{mapping_version:3}],['source',{source_signature:'changed'}],
 ['scope',{summary:{documents:1,inputRevision:JSON.stringify(rows),inputScope:'other-company'}}],
 ['missing baseline',{summary:{documents:1}}],
])('falls back to complete input verification after %s changes',async(_,patch)=>{
 const {q,reads}=fixture(patch);await expect(rebuildCollectedChain(q as any,'b')).rejects.toThrow('full input load');expect(reads()).toBe(1)
})
it('falls back when an input transaction advances or when revision tracking is unavailable',async()=>{
 for(const revision of [[{key:'chain-reset',generation:'g',revision:'1'}],[]]){
  const {q,reads}=fixture({},revision);await expect(rebuildCollectedChain(q as any,'b')).rejects.toThrow('full input load');expect(reads()).toBe(1)
 }
})
