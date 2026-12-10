import {ExceptionPageCache} from './exception-page-cache'
import {collectedOrganizationQuery} from './collected-organization-query'
type Row=Record<string,any>
export class LocalDirectoryCache {
 private readonly cache=new ExceptionPageCache<{nodes:Row[];employees:Row[]}>(()=>Date.now(),30*60_000,32,8*1024*1024)
 async read(q:{query:(sql:string,params?:any[])=>Promise<any>},owner:string,tenant:string,company:string,revision:string|undefined){
  const load=async()=>({nodes:await q.query('SELECT id,parent_id,name,kind FROM organization_nodes WHERE owner_user_id=$1 ORDER BY id',[owner]),employees:await q.query(collectedOrganizationQuery,[owner,tenant,company])})
  return revision?this.cache.read(JSON.stringify([owner,tenant,company,revision]),load):load()
 }
}
