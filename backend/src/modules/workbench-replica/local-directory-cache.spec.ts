import {LocalDirectoryCache} from './local-directory-cache'
import {LocalReadSnapshot} from './local-read-snapshot'
it('reuses stable directory data, isolates workspaces, and immediately changes results on revision change',async()=>{
 const cache=new LocalDirectoryCache(),reader={query:jest.fn(async(sql:string)=>sql.includes('organization_nodes')?[{id:'d1',name:'一部'}]:[{id:'e1',department_id:'d1'}])}
 const a=await cache.read(reader,'owner','tenant','company','v1');a.nodes[0].name='mutated'
 expect((await cache.read(reader,'owner','tenant','company','v1')).nodes[0].name).toBe('一部');expect(reader.query).toHaveBeenCalledTimes(2)
 reader.query.mockImplementation(async(sql:string)=>sql.includes('organization_nodes')?[{id:'d2',name:'二部'}]:[{id:'e1',department_id:'d2'}])
 expect((await cache.read(reader,'owner','tenant','company','v2')).employees[0].department_id).toBe('d2')
 await cache.read(reader,'other','tenant','company','v2');expect(reader.query).toHaveBeenCalledTimes(6)
})
it('does not reuse data without a verified revision and never caches a failed load',async()=>{
 const cache=new LocalDirectoryCache(),reader={query:jest.fn(async()=>[])}
 await cache.read(reader,'o','t','c',undefined);await cache.read(reader,'o','t','c',undefined);expect(reader.query).toHaveBeenCalledTimes(4)
 reader.query.mockRejectedValueOnce(Error('db'));await expect(cache.read(reader,'o','t','c','v')).rejects.toThrow('db')
 expect(await cache.read(reader,'o','t','c','v')).toEqual({nodes:[],employees:[]})
})
it('memoizes inside one snapshot only; verification uses a fresh context',async()=>{
 const snapshot=new LocalReadSnapshot();let reads=0
 const load=async()=>++reads
 const runner=()=>({connect:async()=>{},startTransaction:async()=>{},query:async()=>[],commitTransaction:async()=>{},release:async()=>{}})
 const db={createQueryRunner:runner} as any
 await snapshot.run(db,async()=>{expect(await snapshot.once('scope',load)).toBe(1);expect(await snapshot.once('scope',load)).toBe(1)},async()=>{expect(await snapshot.once('scope',load)).toBe(2)})
 await snapshot.run(db,async()=>{expect(await snapshot.once('scope',load)).toBe(3)},async()=>{})
})
