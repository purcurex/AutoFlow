import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {mkdtempSync, mkdirSync, copyFileSync, writeFileSync, symlinkSync, rmSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {Client} from 'pg'

// Only local sockets in a fresh cluster. No application .env or shared database.
test('release plan is read-only and upgrade applies only the missing suffix on an existing database', async () => {
  const root = mkdtempSync('/tmp/hz-upgrade-')
  const data = join(root, 'data')
  const cmd = (file, args) => execFileSync(file, args, {stdio:'pipe',env:{...process.env,LC_ALL:'C'}})
  const host = root, port = 55577, user = 'release_test', database = 'release_fixture'
  let started = false, db
  try {
    cmd('initdb', ['-D',data,'-A','trust','--no-locale','-E','UTF8','-U',user])
    cmd('pg_ctl', ['-D',data,'-o',`-p ${port} -k ${host} -c listen_addresses=''`,'-l',join(root,'server.log'),'-w','start'])
    started = true
    cmd('createdb',['-h',host,'-p',String(port),'-U',user,database])
    db = new Client({host,port,user,database})
    await db.connect()
    const script = 'scripts/deployment/migrate-compiled.mjs'
    const migrations = join(root,'backend/dist/src/database/migrations')
    mkdirSync(migrations,{recursive:true})
    mkdirSync(join(root,'scripts/deployment'),{recursive:true})
    mkdirSync(join(root,'deployment/database'),{recursive:true})
    symlinkSync(resolve('node_modules'),join(root,'node_modules'),'dir')
    copyFileSync(script,join(root,script))
    const names = ['Initial1700000000001','Sibling1700000000001','AddStatus1700000000002']
    const inventory = {count:3,migrations:names.map(name=>({name,timestamp:name.slice(-13)}))}
    const file = join(root,'deployment/database/migration-inventory.json')
    writeFileSync(file,JSON.stringify(inventory))
    const statements = ['CREATE TABLE orders(id int PRIMARY KEY)', 'SELECT 1', 'ALTER TABLE orders ADD COLUMN status int DEFAULT 1']
    names.forEach((name,i)=>writeFileSync(join(migrations,name.slice(-13)+'-'+i+'.js'),
      `module.exports={${name}:class ${name}{async up(q){await q.query('${statements[i]}')} async down(){}}}`))
    const invoke = (action,ok=true,target=database) => {
      const r = spawnSync(process.execPath,[script,action],{cwd:root,encoding:'utf8',env:{
        PATH:process.env.PATH,DB_HOST:host,DB_PORT:String(port),DB_DATABASE:target,DB_USERNAME:user,DB_PASSWORD:'fixture',
      }})
      assert.equal(r.status,ok?0:1,r.stdout+r.stderr)
      return r.stdout+r.stderr
    }
    assert.match(invoke('show'),/Applied migrations: 0/)
    assert.match(invoke('plan',false),/migration_history_missing/)
    assert.match(invoke('upgrade',false),/migration_history_missing/)
    assert.match(invoke('upgrade',false,'postgres'),/maintenance_database/)
    assert.equal((await db.query("SELECT to_regclass('typeorm_migrations') AS history")).rows[0].history,null)
    await db.query(`CREATE TABLE typeorm_migrations(id serial PRIMARY KEY,"timestamp" bigint NOT NULL,name varchar NOT NULL);
      INSERT INTO typeorm_migrations("timestamp",name) VALUES(1700000000001,'Sibling1700000000001'),(1700000000001,'Initial1700000000001');
      CREATE TABLE orders(id int PRIMARY KEY); INSERT INTO orders VALUES(123)`)
    writeFileSync(file,JSON.stringify({...inventory,count:2}))
    assert.match(invoke('upgrade',false),/migration_package_mismatch/)
    writeFileSync(file,JSON.stringify(inventory))
    assert.match(invoke('plan'),/AddStatus1700000000002/)
    assert.deepEqual((await db.query('SELECT * FROM orders')).rows,[{id:123}])
    await db.query("SELECT pg_advisory_lock(hashtextextended('hyperzone:release-migrations',0))")
    assert.match(invoke('upgrade',false),/migration_already_running/)
    await db.query('SELECT pg_advisory_unlock_all()')
    assert.match(invoke('upgrade'),/Executed migrations: 1/)
    assert.match(invoke('upgrade'),/Executed migrations: 0/)
    assert.match(invoke('plan'),/Pending migrations: no/)
    assert.deepEqual((await db.query('SELECT * FROM orders')).rows,[{id:123,status:1}])
    await db.query("UPDATE typeorm_migrations SET name='Initial1700000000001' WHERE id=1")
    assert.match(invoke('upgrade',false),/migration_history_mismatch/)
    await db.query("UPDATE typeorm_migrations SET name='Unknown' WHERE id=1")
    assert.match(invoke('upgrade',false),/migration_history_mismatch/)
    await db.query('DELETE FROM typeorm_migrations WHERE id=1')
    assert.match(invoke('plan',false),/migration_history_mismatch/)
    await db.query("INSERT INTO typeorm_migrations VALUES(1,1700000000001,'Sibling1700000000001'),(4,1700000000003,'Newer1700000000003')")
    assert.match(invoke('upgrade',false),/migration_history_mismatch/)
  } finally {
    await db?.end()
    if(started)cmd('pg_ctl',['-D',data,'-m','fast','-w','stop'])
    rmSync(root,{recursive:true,force:true})
  }
})
