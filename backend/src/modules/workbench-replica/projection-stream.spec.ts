import { readPendingProjectionTasks, readProjectionRows } from './timestamp-projection-publisher'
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

it.each(['hz_fop_collected_orders','hz_fop_collected_entities'] as const)('does not load search text or exception payloads into the full %s map',async table=>{
 const q={query:jest.fn(async()=>[])}
 await readProjectionRows(q as any,'b',table,()=>{})
 const sql=String((q.query.mock.calls as unknown[][])[0][0])
 expect(sql).not.toContain('SELECT *')
 expect(sql).not.toContain('search_text')
 expect(sql).not.toContain('exception_')
 expect(sql).toContain('raw,display')
})

it('loads pending raw payloads in bounded ordered pages and releases each consumed page entry',async()=>{
 const tasks=Array.from({length:401},(_,i)=>({entity_code:i<201?'hzkj_orders':'hzkj_alloc_bill',source_id:String(i)}))
 let consumed=0
 const pages:any[][]=[]
 const q={query:jest.fn(async(sql:string,args:any[])=>{
  expect(sql).toContain('ORDER BY wanted.position')
  expect(args[1]).toHaveLength(Math.min(200,401-consumed))
  const page=args[1].map((entity_code:string,i:number)=>({entity_code,source_id:args[2][i],current_raw:{large:'payload'}}))
  pages.push(page);return page
 })}
 for await(const task of readPendingProjectionTasks(q as any,'b',tasks)){
  expect(task).toMatchObject(tasks[consumed])
  expect(pages[pages.length-1][consumed%200]).toBeUndefined()
  consumed++
 }
 expect(consumed).toBe(401)
 expect(q.query).toHaveBeenCalledTimes(3)
 expect(tasks.every(task=>!('current_raw' in task))).toBe(true)
})

it('fails if a pending payload disappears instead of silently publishing incomplete work',async()=>{
 const q={query:jest.fn(async()=>[])}
 await expect(async()=>{for await(const task of readPendingProjectionTasks(q as any,'b',[{entity_code:'hzkj_orders',source_id:'1'}]))void task}).rejects.toThrow('timestamp_projection_tasks_changed')
})
