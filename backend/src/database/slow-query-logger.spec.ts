import { AdvancedConsoleLogger, DataSource } from 'typeorm'
import { databaseLoggingOptions, SlowQueryLogger, slowQueryIdentity } from './slow-query-logger'

afterEach(() => jest.restoreAllMocks())
function fixture(logging = false) {
  let clock = 0
  const write = jest.fn(), budget = new Map<string, number>()
  const logger = new SlowQueryLogger(logging, 1000, write, () => clock, budget)
  return { logger, write, budget, advance: (ms: number) => { clock += ms } }
}
it('defaults to 1000ms and accepts explicit thresholds with the existing environment policy', () => {
  expect(databaseLoggingOptions('production')).toMatchObject({ logging: false, maxQueryExecutionTime: 1000 })
  expect(databaseLoggingOptions('development', '250')).toMatchObject({ logging: true, maxQueryExecutionTime: 250 })
})
it.each(['0', '-1', 'NaN', '1.5', '3600001'])('rejects invalid thresholds without echoing the value (%s)', value => {
  expect(() => databaseLoggingOptions('production', value)).toThrow('DB_SLOW_QUERY_MS must be an integer from 1 to 3600000.')
})
it('normalizes literals, bind positions, spacing, comments and quoted values without returning SQL', () => {
  const first = slowQueryIdentity(`/* trace account A /* nested */ */ SELECT "private" FROM orders WHERE id=$1 AND note='secret' AND amount=123.4 -- user\n`)
  expect(first).toEqual(slowQueryIdentity(`select "other" from orders where id=$9 and note=$payload$customer name$payload$ and amount=987`))
  expect(first).toEqual({ fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/), category: 'SELECT' })
  expect(slowQueryIdentity("SELECT 'a''b', E'c\\'d', $$secret$$")).toEqual(slowQueryIdentity("SELECT 'x', E'y', $$z$$"))
  expect(slowQueryIdentity('private_business_command secret')?.category).toBe('OTHER')
})
it('never logs ordinary SQL or parameters and emits only safe slow fields', () => {
  const f = fixture(true), query = "SELECT * FROM customer WHERE email='person@example.com' AND id=$1"
  f.logger.logQuery(query, ['account-secret'])
  f.logger.logQuerySlow(1000, query, ['account-secret'])
  expect(f.write).not.toHaveBeenCalled()
  f.logger.logQuerySlow(1001.4, query, ['account-secret'])
  expect(JSON.parse(f.write.mock.calls[0][0])).toEqual({ event: 'db_slow_query', durationMs: 1001, category: 'SELECT', fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) })
  expect(JSON.stringify([...f.budget])).not.toMatch(/customer|account-secret|person@example/)
})
it('bounds duplicate frequency, process-shared count and memory with a rolling minute window', () => {
  const f = fixture()
  const second = new SlowQueryLogger(false, 1000, f.write, () => 0, f.budget)
  for (let i = 0; i < 50; i++) f.logger.logQuerySlow(2000, `SELECT * FROM orders WHERE id=${i}`)
  expect(f.write).toHaveBeenCalledTimes(1)
  for (let i = 0; i < 50; i++) second.logQuerySlow(2000, `SELECT * FROM table_${i}`)
  expect(f.write).toHaveBeenCalledTimes(20); expect(f.budget.size).toBe(20)
  f.advance(59_999); f.logger.logQuerySlow(2000, 'SELECT new_kind')
  expect(f.write).toHaveBeenCalledTimes(20)
  f.advance(1); f.logger.logQuerySlow(2000, 'SELECT * FROM orders WHERE id=1')
  expect(f.write).toHaveBeenCalledTimes(21); expect(f.budget.size).toBe(1)
})
it('skips oversized SQL and never changes a query result when the log sink throws', () => {
  const f = fixture()
  f.logger.logQuerySlow(2000, 'X'.repeat(65_537)); expect(f.write).not.toHaveBeenCalled()
  f.write.mockImplementation(() => { throw Error('sink unavailable') })
  expect(() => f.logger.logQuerySlow(2000, 'SELECT 1')).not.toThrow()
})
it.each([true, false])('delegates errors unchanged under the existing logging policy (%s)', logging => {
  const old = jest.spyOn(AdvancedConsoleLogger.prototype, 'logQueryError').mockImplementation(() => {})
  const f = fixture(logging), error = Error('original'), params = ['parameter']
  f.logger.logQueryError(error, 'SELECT $1', params)
  expect(old).toHaveBeenCalledWith(error, 'SELECT $1', params, undefined)
  expect(f.write).not.toHaveBeenCalled()
})
it('receives real TypeORM PostgresQueryRunner slow callbacks without connecting to a database', async () => {
  const f = fixture(true)
  const source = new DataSource({ type: 'postgres', ...databaseLoggingOptions('development'), logger: f.logger })
  const runner = source.createQueryRunner()
  jest.spyOn(runner, 'connect').mockResolvedValue({ query: async () => ({ rows: [{ ok: 1 }], rowCount: 1, command: 'SELECT' }) })
  jest.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValueOnce(1250)
  expect(await runner.query('SELECT $1 AS secret', ['sensitive-account'])).toEqual([{ ok: 1 }])
  expect(JSON.parse(f.write.mock.calls[0][0])).toMatchObject({ event: 'db_slow_query', durationMs: 1250, category: 'SELECT' })
  expect(f.write.mock.calls[0][0]).not.toContain('secret')
  expect(f.write.mock.calls[0][0]).not.toContain('sensitive-account')
})
