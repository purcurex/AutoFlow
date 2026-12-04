import { AsyncLocalStorage } from 'node:async_hooks'
import type { DataSource, QueryRunner } from 'typeorm'

/** Isolate each local read from concurrent publication without locking the sync writer. */
export class LocalReadSnapshot {
 private readonly storage=new AsyncLocalStorage<QueryRunner>()
 get reader(){return this.storage.getStore()}
 async run<T>(source:DataSource,read:()=>Promise<T>,verify:(result:T)=>Promise<void>):Promise<T>{
  const runner=source.createQueryRunner()
  let result:T
  try{
   await runner.connect()
   await runner.startTransaction('REPEATABLE READ')
   await runner.query('SET TRANSACTION READ ONLY')
   result=await this.storage.run(runner,read)
   await runner.commitTransaction()
  }catch(cause){if(runner.isTransactionActive)await runner.rollbackTransaction();throw cause}
  finally{await runner.release()}
  // Current authorization must be checked outside the old data snapshot.
  await verify(result!)
  return result!
 }
}
