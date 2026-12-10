import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { map } from 'rxjs'
import type { Request } from 'express'
import { ListDeltaStore } from './list-delta'

function canonical(value:unknown):unknown {
 if(Array.isArray(value))return value.map(canonical)
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='refresh').sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)]))
 return value
}
@Injectable()
export class ListDeltaInterceptor implements NestInterceptor {
 private readonly baselines=new ListDeltaStore()
 intercept(context:ExecutionContext,next:CallHandler){
  const req=context.switchToHttp().getRequest<Request>()
  if(req.headers['x-workbench-delta']!=='1')return next.handle()
  const token=req.headers['x-workbench-base']
  const base=typeof token==='string'&&/^[\da-f-]{36}$/i.test(token)?token:undefined
  const scope=JSON.stringify([req.user?.userId,req.user?.sessionVersion,req.path,canonical(req.query),req.headers['x-hyperzone-client']??'desktop'])
  // Do not short-circuit the handler: current authorization, filtering, sorting and totals are authoritative.
  return next.handle().pipe(map(page=>this.baselines.encode(scope,page,base)))
 }
}
