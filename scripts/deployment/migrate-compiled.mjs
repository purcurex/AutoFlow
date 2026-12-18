import 'reflect-metadata'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { config } from 'dotenv'
import { DataSource, MigrationExecutor } from 'typeorm'

const action = process.argv[2] || 'show'
const confirmedRevert = process.argv.includes('--confirm-revert')
const root = resolve(import.meta.dirname, '..', '..')
const backendRoot = resolve(root, 'backend')
const envPath = resolve(backendRoot, '.env')

if (existsSync(envPath)) {
  config({ path: envPath, override: false })
}

for (const key of ['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE']) {
  if (!String(process.env[key] || '').trim()) {
    throw new Error(`${key} must be provided through backend/.env or the process environment.`)
  }
}

const normalizeGlob = (value) => value.replaceAll('\\', '/')
const sslEnabled = process.env.DB_SSL === 'true'
const dataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  ssl: sslEnabled
    ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' }
    : false,
  entities: [normalizeGlob(resolve(backendRoot, 'dist', 'src', 'modules', '**', '*.entity.js'))],
  migrations: [normalizeGlob(resolve(backendRoot, 'dist', 'src', 'database', 'migrations', '[0-9]*.js'))],
  migrationsTableName: 'typeorm_migrations',
  synchronize: false,
  // An inspection must not install extensions or create a migration table.
  installExtensions: action === 'run',
  logging: false,
})

const sameMigration = (a, b) => a?.name === b.name && String(a.timestamp) === String(b.timestamp)

async function inspect(runner, migrations, strict) {
  const [target] = await runner.query(`SELECT current_database() AS db, current_schema() AS schema,
    to_regclass('public.typeorm_migrations') IS NOT NULL AS tracked`)
  console.log(`Database connection: ok (${target.db})`)
  if (strict && ['postgres', 'template0', 'template1'].includes(target.db)) throw Error('maintenance_database')
  if (strict && target.schema !== 'public') throw Error('migration_schema_mismatch')
  const applied = target.tracked ? await runner.query(
    'SELECT "timestamp", name FROM public.typeorm_migrations ORDER BY "timestamp"'
  ) : []
  // Several historical migrations share a timestamp. Never rely on their SQL row order.
  const expected = new Map(migrations.map(m => [m.name,m]))
  const recorded = new Map(applied.map(m => [m.name,m]))
  const pending = migrations.filter(m => !sameMigration(recorded.get(m.name),m))
  if (strict) {
    if (!applied.length) throw Error('migration_history_missing')
    const file = resolve(root, 'deployment/database/migration-inventory.json')
    const inventory = JSON.parse(readFileSync(file, 'utf8'))
    const packaged = new Map(inventory.migrations.map(m => [m.name,m]))
    if (!migrations.length || inventory.count !== migrations.length ||
        inventory.migrations.length !== migrations.length ||
        migrations.some(m => !sameMigration(packaged.get(m.name),m))) {
      throw Error('migration_package_mismatch')
    }
    const conflict = applied.find(row => !sameMigration(expected.get(row.name),row))
    const gap = pending.find(m => m.timestamp < Number(applied.at(-1).timestamp))
    if (conflict || gap || recorded.size !== applied.length) {
      throw Error('migration_history_mismatch: ' + (conflict?.name ?? gap?.name ?? 'duplicate'))
    }
  }
  console.log(`Registered migrations: ${migrations.length}`)
  console.log(`Applied migrations: ${applied.length}`)
  console.log(`Pending migrations: ${pending.length ? 'yes' : 'no'}`)
  for (const m of pending) console.log('  - ' + m.name)
  return pending
}

async function existingDatabase() {
  const runner = dataSource.createQueryRunner()
  const apply = action === 'upgrade'
  let locked = false
  try {
    // The same connection owns the lock and runs every migration, including its commits.
    if (apply) {
      const [row] = await runner.query("SELECT pg_try_advisory_lock(hashtextextended('hyperzone:release-migrations',0)) AS acquired")
      locked = row.acquired
      if (!locked) throw Error('migration_already_running')
    } else {
      await runner.query('BEGIN READ ONLY')
    }
    const executor = new MigrationExecutor(dataSource, runner)
    const migrations = executor.getMigrations()
    const pending = await inspect(runner, migrations, action !== 'show')
    if (!apply) return
    executor.transaction = 'each'
    const executed = pending.length ? await executor.executePendingMigrations() : []
    console.log(`Executed migrations: ${executed.length}`)
    for (const m of executed) console.log('  + ' + m.name)
    if (pending.length && (await inspect(runner, migrations, true)).length) throw Error('migration_still_pending')
  } finally {
    try {
      if (locked) await runner.query("SELECT pg_advisory_unlock(hashtextextended('hyperzone:release-migrations',0))")
      if (!apply) await runner.query('ROLLBACK')
    } finally {
      await runner.release()
    }
  }
}

async function main() {
  await dataSource.initialize()
  if (['show','plan','upgrade'].includes(action)) return existingDatabase()

  if (action === 'run') {
    const executed = await dataSource.runMigrations({ transaction: 'each' })
    console.log(`Executed migrations: ${executed.length}`)
    for (const migration of executed) console.log(`  + ${migration.name}`)
    if (executed.length === 0) console.log('Database schema is already current.')
    return
  }

  if (action === 'revert') {
    if (!confirmedRevert) {
      throw new Error('Reverting is destructive. Add --confirm-revert after taking a database backup.')
    }
    await dataSource.undoLastMigration({ transaction: 'each' })
    console.log('Latest migration reverted.')
    return
  }

  throw new Error(`Unsupported action "${action}". Use plan or upgrade for an existing deployment. Other actions: show, run, revert.`)
}

main()
  .finally(async () => {
    if (dataSource.isInitialized) await dataSource.destroy()
  })
  .catch((error) => {
    console.error(`Migration command failed: ${error.message}`)
    process.exitCode = 1
  })
