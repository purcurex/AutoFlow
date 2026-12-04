import { DataSource } from 'typeorm'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { LocalReadSnapshot } from './local-read-snapshot'

const database=process.env.TIMESTAMP_PROJECTION_TEST_DB
const integration=database&&/^hz_timestamp_test_\d+$/.test(database)?describe:describe.skip
integration('local read snapshot during concurrent publication',()=>{
 let db:DataSource,id:string
 const snapshot=new LocalReadSnapshot()
 beforeAll(async()=>{
  db=await new DataSource({type:'postgres',host:'127.0.0.1',port:55432,username:'autoflow_demo',database,
   password:readFileSync(resolve(__dirname,'../../../../.runtime/local-demo/database-password'),'utf8').trim(),synchronize:false}).initialize()
  await db.query('CREATE TABLE IF NOT EXISTS test_local_read_snapshot(id uuid PRIMARY KEY, revision int NOT NULL)')
 })
 afterAll(async()=>{await db?.destroy()})
 beforeEach(async()=>{id=randomUUID();await db.query('INSERT INTO test_local_read_snapshot VALUES($1,1)',[id])})
 afterEach(async()=>{await db.query('DELETE FROM test_local_read_snapshot WHERE id=$1',[id])})
 const revision=async(reader:Pick<DataSource,'query'>)=>(await reader.query('SELECT revision FROM test_local_read_snapshot WHERE id=$1',[id]))[0].revision
 it('keeps all reads on the committed snapshot while the writer publishes, then verifies against current data',async()=>{
  const result=await snapshot.run(db,async()=>{
   expect(await revision(snapshot.reader!)).toBe(1)
   await db.query('UPDATE test_local_read_snapshot SET revision=2 WHERE id=$1',[id])
   expect(await revision(snapshot.reader!)).toBe(1)
   expect((await snapshot.reader!.query("SELECT current_setting('transaction_read_only') readonly"))[0].readonly).toBe('on')
   return 'complete'
  },async()=>{expect(snapshot.reader).toBeUndefined();expect(await revision(db)).toBe(2)})
  expect(result).toBe('complete');expect(snapshot.reader).toBeUndefined()
 })
 it('does not deliver the snapshot when the live permission check fails',async()=>{
  await expect(snapshot.run(db,async()=>{
   await db.query('UPDATE test_local_read_snapshot SET revision=2 WHERE id=$1',[id]);return ['old authorized data']
  },async()=>{if(await revision(db)===2)throw Error('permission_revoked')})).rejects.toThrow('permission_revoked')
  expect(snapshot.reader).toBeUndefined()
 })
 it('releases the transaction after a failed query so a later read can recover',async()=>{
  await expect(snapshot.run(db,async()=>{await snapshot.reader!.query('SELECT missing_snapshot_column');return null},async()=>{})).rejects.toThrow()
  await expect(snapshot.run(db,()=>revision(snapshot.reader!),async()=>{})).resolves.toBe(1)
 })
})
