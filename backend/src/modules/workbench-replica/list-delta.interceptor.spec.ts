import { firstValueFrom, of, throwError } from 'rxjs'
import { ListDeltaInterceptor } from './list-delta.interceptor'
import type { ExecutionContext } from '@nestjs/common'

const page={items:[{id:'a',status:'paid'}],total:1,page:1,replica:{readMode:'local',datasetId:'b',revision:'r1'}}
const context=(overrides={})=>({switchToHttp:()=>({getRequest:()=>({user:{userId:'a',sessionVersion:1},path:'/api/autoflow/integrations/fop/stock-orders',query:{page:1},headers:{'x-workbench-delta':'1'},...overrides})})}) as unknown as ExecutionContext
it('always executes the authorized handler, even when a cached baseline is supplied',async()=>{
 const interceptor=new ListDeltaInterceptor(),handler={handle:jest.fn(()=>of(page))}
 const first=await firstValueFrom(interceptor.intercept(context(),handler))
 const next=await firstValueFrom(interceptor.intercept(context({headers:{'x-workbench-delta':'1','x-workbench-base':first.listToken}}),handler))
 expect(handler.handle).toHaveBeenCalledTimes(2);expect(next.listDelta.collections.items.upserts).toEqual([])
 await expect(firstValueFrom(interceptor.intercept(context({headers:{'x-workbench-delta':'1','x-workbench-base':first.listToken}}),{handle:()=>throwError(()=>Error('forbidden'))}))).rejects.toThrow('forbidden')
})
it('requires explicit protocol opt-in and isolates account, session, query and mobile scope',async()=>{
 const interceptor=new ListDeltaInterceptor(),handler={handle:()=>of(page)}
 expect(await firstValueFrom(interceptor.intercept(context({headers:{}}),handler))).toEqual(page)
 const first=await firstValueFrom(interceptor.intercept(context(),handler))
 const headers={'x-workbench-delta':'1','x-workbench-base':first.listToken}
 for(const difference of [{user:{userId:'other',sessionVersion:1}},{user:{userId:'a',sessionVersion:2}},{query:{page:2}},{headers:{...headers,'x-hyperzone-client':'mobile'}}]){
  const next=await firstValueFrom(interceptor.intercept(context({headers,...difference}),handler))
  expect(next.listDelta).toBeUndefined();expect(next.items).toEqual(page.items)
 }
 const refresh=await firstValueFrom(interceptor.intercept(context({headers,query:{page:1,refresh:true}}),handler))
 expect(refresh.listDelta.collections.items.upserts).toEqual([])
})
