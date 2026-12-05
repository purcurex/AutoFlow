import { IsolatedThrottlerStorage } from './isolated-throttler-storage'
import { Controller, Get, type INestApplication } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { Throttle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler'
import { Test } from '@nestjs/testing'
import * as request from 'supertest'

describe('independent API rate-limit windows', () => {
  let storage: IsolatedThrottlerStorage
  beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(0); storage = new IsolatedThrottlerStorage() })
  afterEach(() => { storage.onApplicationShutdown(); jest.useRealTimers() })
  const hit = (key: string, limit = 2, ttl = 60000, block = 60000) => storage.increment(key, ttl, limit, block, 'default')

  it('expires another route normally after the first route recovers from rate limiting', async () => {
    await hit('scope'); await hit('scope')
    expect((await hit('scope')).isBlocked).toBe(true)
    jest.advanceTimersByTime(30000)
    await hit('orders'); await hit('orders')
    jest.advanceTimersByTime(30001)
    expect((await hit('scope')).isBlocked).toBe(false)
    jest.advanceTimersByTime(30000)
    expect(await hit('orders')).toMatchObject({ totalHits: 1, isBlocked: false })
  })

  it('expires another client normally after a blocked client recovers', async () => {
    await hit('client-a', 1); await hit('client-a', 1)
    jest.advanceTimersByTime(10000)
    await hit('client-b', 1)
    jest.advanceTimersByTime(50001)
    await hit('client-a', 1)
    jest.advanceTimersByTime(10000)
    expect(await hit('client-b', 1)).toMatchObject({ totalHits: 1, isBlocked: false })
  })

  it('keeps the existing limit and cooldown; repeated blocked requests do not extend the block', async () => {
    await hit('login', 10)
    for (let i = 1; i < 10; i++) expect((await hit('login', 10)).isBlocked).toBe(false)
    expect((await hit('login', 10)).isBlocked).toBe(true)
    jest.advanceTimersByTime(59000)
    expect(await hit('login', 10)).toMatchObject({ isBlocked: true, timeToBlockExpire: 1 })
    jest.advanceTimersByTime(1001)
    expect(await hit('login', 10)).toMatchObject({ totalHits: 1, isBlocked: false })
  })

  it('counts the rolling request window rather than clearing later requests at the first expiry', async () => {
    await hit('query')
    jest.advanceTimersByTime(30000)
    await hit('query')
    jest.advanceTimersByTime(30001)
    expect(await hit('query')).toMatchObject({ totalHits: 2, isBlocked: false })
    expect((await hit('query')).isBlocked).toBe(true)
  })

  it('honors a cooldown longer than the request window', async () => {
    await hit('short', 1, 10000, 60000)
    expect((await hit('short', 1, 10000, 60000)).isBlocked).toBe(true)
    jest.advanceTimersByTime(11000)
    expect((await hit('short', 1, 10000, 60000)).isBlocked).toBe(true)
    jest.advanceTimersByTime(50000)
    expect((await hit('short', 1, 10000, 60000)).isBlocked).toBe(false)
  })

  it('isolates named policies even if callers supply the same key', async () => {
    await hit('same')
    await storage.increment('same', 60000, 1, 60000, 'login')
    expect((await storage.increment('same', 60000, 1, 60000, 'login')).isBlocked).toBe(true)
    expect(await hit('same')).toMatchObject({ totalHits: 2, isBlocked: false })
  })
})

@Controller()
class RateLimitFixtureController {
  @Get('query') query() { return { ok: true } }
  @Get('login') @Throttle({ default: { limit: 1, ttl: 60000 } }) login() { return { ok: true } }
}

it('enforces both default and stricter route limits through the Nest guard', async () => {
  let app: INestApplication | undefined
  try {
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot({ storage: new IsolatedThrottlerStorage(), throttlers: [{ name: 'default', ttl: 60000, limit: 3 }] })],
      controllers: [RateLimitFixtureController], providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
    }).compile()
    app = module.createNestApplication(); await app.init()
    await request(app.getHttpServer()).get('/login').expect(200)
    await request(app.getHttpServer()).get('/login').expect(429)
    for (let i = 0; i < 3; i++) await request(app.getHttpServer()).get('/query').expect(200)
    await request(app.getHttpServer()).get('/query').expect(429)
  } finally { await app?.close() }
})
