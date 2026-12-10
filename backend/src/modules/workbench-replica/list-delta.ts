import { createHash, randomUUID } from 'node:crypto'

type Row=Record<string,any>
type Fingerprints=Record<string,Map<string,string>>
type Baseline={scope:string;dataset:string;collections:Fingerprints;expires:number;size:number}
const fields=['items','parcelGroups'] as const

/** Keeps only row fingerprints, never business row bodies. Authorization still runs on every read. */
export class ListDeltaStore {
 private entries=new Map<string,Baseline>()
 private size=0
 constructor(private readonly now=()=>Date.now(),private readonly ttl=2*60*60_000,private readonly limit=128,private readonly maxSize=16_000_000){}
 private remove(token:string){this.size-=this.entries.get(token)?.size??0;this.entries.delete(token)}
 encode(scope:string,page:Row,baseToken?:string):Row {
  if(page?.replica?.readMode!=='local'||!page.replica.datasetId||!Array.isArray(page.items)
   ||page.dataAvailability?.queueAvailable===false||page.dataAvailability?.missingDatasets?.length)return page
  const collections:Fingerprints={};let size=scope.length
  for(const field of fields){
   if(!Array.isArray(page[field]))continue
   const hashes=new Map<string,string>()
   for(const row of page[field]){
    if(typeof row?.id!=='string'||!row.id||hashes.has(row.id))return page
    hashes.set(row.id,createHash('sha256').update(JSON.stringify(row)).digest('hex'));size+=row.id.length+64
   }
   collections[field]=hashes
  }
  if(size>this.maxSize)return page
  for(const [token,entry] of this.entries)if(entry.expires<=this.now())this.remove(token)
  const previous=baseToken?this.entries.get(baseToken):undefined
  const base=previous?.scope===scope&&previous.dataset===page.replica.datasetId?previous:undefined
  const patches:Row={}
  for(const [field,hashes] of Object.entries(collections))patches[field]={order:[...hashes.keys()],upserts:page[field].filter((row:Row)=>base?.collections[field]?.get(row.id)!==hashes.get(row.id))}
  const unchanged=base&&Object.keys(base.collections).length===Object.keys(collections).length&&Object.entries(patches).every(([field,p])=>
   !p.upserts.length&&JSON.stringify(p.order)===JSON.stringify([...base.collections[field].keys()]))
  const token=unchanged?baseToken!:randomUUID()
  if(unchanged)this.remove(token)
  while(this.entries.size>=this.limit||this.size+size>this.maxSize)this.remove(this.entries.keys().next().value!)
  this.entries.set(token,{scope,dataset:page.replica.datasetId,collections,expires:this.now()+this.ttl,size});this.size+=size
  if(!base)return {...page,listToken:token}
  const response:Row={...page,listToken:token,listDelta:{baseToken,collections:patches}}
  for(const field of Object.keys(collections))delete response[field]
  return response
 }
}
