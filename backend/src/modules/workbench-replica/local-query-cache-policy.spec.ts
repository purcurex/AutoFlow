import {ConfigService} from '@nestjs/config'
import {CollectedWorkbenchService} from './collected-workbench.service'
import {localQueryCacheRetention} from './local-query-cache-policy'
it.each(['SELECT now()','SELECT NOW ()','SELECT CURRENT_DATE','SELECT current_timestamp'])('keeps relative-time SQL short: %s',sql=>expect(localQueryCacheRetention(sql)).toBe(30_000))
it('retains fixed queries for four hours while versions, permissions and manual refresh take effect immediately',async()=>{
 const now=jest.spyOn(Date,'now').mockReturnValue(1000)
 try{
  const db={query:jest.fn(async()=>[{count:1}])},service=new CollectedWorkbenchService(db as any,{} as any,new ConfigService())
  const c:any={authorizationSignature:'a1',batch:{id:'b',metadata:{readPublication:{resourceRevisions:{workflow:1}}}}}
  const reader=(refresh=false)=>(service as any).listReader('u','sales',c,{refresh})
  const sql='SELECT count(*) FROM local_orders WHERE paid_at >= $1',params=['2026-12-01']
  await reader().query(sql,params)
  for(const elapsed of [30*60_000,60*60_000,4*60*60_000-1]){now.mockReturnValue(1000+elapsed);await reader().query(sql,params)}
  expect(db.query).toHaveBeenCalledTimes(1)
  now.mockReturnValue(1000+4*60*60_000);await reader().query(sql,params);expect(db.query).toHaveBeenCalledTimes(2)
  c.batch.metadata.readPublication.resourceRevisions.workflow++;await reader().query(sql,params);expect(db.query).toHaveBeenCalledTimes(3)
  c.authorizationSignature='a2';await reader().query(sql,params);expect(db.query).toHaveBeenCalledTimes(4)
  await reader(true).query(sql,params);expect(db.query).toHaveBeenCalledTimes(5)
  const rolling='SELECT now()';await reader().query(rolling);now.mockReturnValue(1000+4*60*60_000+30_000);await reader().query(rolling)
  expect(db.query).toHaveBeenCalledTimes(7)
 }finally{now.mockRestore()}
})
