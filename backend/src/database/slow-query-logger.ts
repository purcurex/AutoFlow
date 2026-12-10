import { createHash } from 'crypto'
import { performance } from 'perf_hooks'
import { AdvancedConsoleLogger, type Logger, type LoggerOptions, type QueryRunner } from 'typeorm'

const WINDOW_MS = 60_000
const MAX_EVENTS = 20
const MAX_SQL_LENGTH = 65_536
const processBudget = new Map<string, number>()
const categories = new Set(['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'BEGIN', 'COMMIT', 'ROLLBACK', 'CREATE', 'ALTER', 'DROP', 'EXPLAIN'])

/** Normalize in bounded memory. Only the digest and an allowlisted verb leave this function. */
export function slowQueryIdentity(sql: string): { fingerprint: string; category: string } | undefined {
  if (sql.length > MAX_SQL_LENGTH) return undefined
  const tokens: string[] = []
  for (let i = 0; i < sql.length;) {
    const tail = sql.slice(i)
    if (/^\s/.test(tail)) { i++; continue }
    if (tail.startsWith('--')) { const end = sql.indexOf('\n', i + 2); i = end < 0 ? sql.length : end + 1; continue }
    if (tail.startsWith('/*')) {
      i += 2
      let depth = 1
      while (i < sql.length && depth) {
        if (sql.startsWith('/*', i)) { depth++; i += 2 }
        else if (sql.startsWith('*/', i)) { depth--; i += 2 }
        else i++
      }
      continue
    }
    const dollar = tail.match(/^\$(?:[a-zA-Z_][a-zA-Z_0-9]*)?\$/)?.[0]
    if (dollar) {
      const end = sql.indexOf(dollar, i + dollar.length)
      i = end < 0 ? sql.length : end + dollar.length
      tokens.push('?'); continue
    }
    if (tail[0] === "'" || tail[0] === '"') {
      const quote = tail[0]
      i++
      while (i < sql.length) {
        if (sql[i] === '\\' && quote === "'") { i += 2; continue }
        if (sql[i++] === quote) {
          if (sql[i] === quote) { i++; continue }
          break
        }
      }
      tokens.push('?'); continue
    }
    const value = tail.match(/^(?:\$\d+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)/i)?.[0]
    if (value) { i += value.length; tokens.push('?'); continue }
    const word = tail.match(/^[a-zA-Z_][a-zA-Z_0-9$]*/)?.[0]
    if (word) { i += word.length; tokens.push(word.toUpperCase()); continue }
    tokens.push(sql[i++]!)
  }
  const first = tokens[0] ?? ''
  return { fingerprint: createHash('sha256').update(tokens.join(' ')).digest('hex'), category: categories.has(first) ? first : 'OTHER' }
}

/** The shared budget caps all DataSources in this process, with no SQL or parameters retained. */
export class SlowQueryLogger implements Logger {
  private readonly existing: Logger
  constructor(
    logging: LoggerOptions,
    private readonly threshold: number,
    private readonly write: (message: string) => void = message => console.warn(message),
    private readonly now: () => number = () => performance.now(),
    private readonly budget: Map<string, number> = processBudget,
  ) { this.existing = new AdvancedConsoleLogger(logging) }

  // Successful query text/parameters are deliberately never logged, including in development.
  logQuery(_query: string, _parameters?: any[], _queryRunner?: QueryRunner): void {}
  logQuerySlow(time: number, query: string, _parameters?: any[], _queryRunner?: QueryRunner): void {
    if (!Number.isFinite(time) || time <= this.threshold) return
    const now = this.now()
    for (const [key, at] of this.budget) if (now - at >= WINDOW_MS || now < at) this.budget.delete(key)
    if (this.budget.size >= MAX_EVENTS) return
    const identity = slowQueryIdentity(query)
    if (!identity || this.budget.has(identity.fingerprint)) return
    this.budget.set(identity.fingerprint, now)
    try { this.write(JSON.stringify({ event: 'db_slow_query', durationMs: Math.round(time), ...identity })) }
    catch { /* Observability must not change a completed query's outcome. */ }
  }
  // Keep TypeORM's existing environment-dependent error/schema/migration logging policy.
  logQueryError(error: string | Error, query: string, parameters?: any[], queryRunner?: QueryRunner): void {
    this.existing.logQueryError(error, query, parameters, queryRunner)
  }
  logSchemaBuild(message: string, queryRunner?: QueryRunner): void { this.existing.logSchemaBuild(message, queryRunner) }
  logMigration(message: string, queryRunner?: QueryRunner): void { this.existing.logMigration(message, queryRunner) }
  log(level: 'log' | 'info' | 'warn', message: any, queryRunner?: QueryRunner): void { this.existing.log(level, message, queryRunner) }
}

export function databaseLoggingOptions(environment: unknown, configuredThreshold?: unknown) {
  const value = configuredThreshold === undefined || String(configuredThreshold).trim() === '' ? 1000 : Number(configuredThreshold)
  if (!Number.isInteger(value) || value < 1 || value > 3_600_000) throw new Error('DB_SLOW_QUERY_MS must be an integer from 1 to 3600000.')
  const logging = environment === 'development'
  return { logging, maxQueryExecutionTime: value, logger: new SlowQueryLogger(logging, value) }
}
