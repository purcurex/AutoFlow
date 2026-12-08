import { readProjectionRows } from './timestamp-projection-publisher'
it('awaits page consumption before fetching again and excludes relation API payloads from the entity cursor',async()=>{
 let fetched=0,consumed=0;const statements:string[]=[]
 const q={query:jest.fn(async(sql:string)=>{
  statements.push(sql)
  if(sql.startsWith('FETCH')){expect(consumed).toBe(fetched*200);fetched++;return fetched===1?Array.from({length:200},(_,i)=>({source_id:String(i)})):[]}
  return []
 })}
 await readProjectionRows(q as any,'b','hz_fop_collected_entities',async()=>{await Promise.resolve();consumed++})
 expect(consumed).toBe(200)
 expect(statements[0]).toContain("entity_type<>'api_bill_relations'")
 expect(statements[statements.length-1]).toBe('CLOSE hz_projection_rows')
})
