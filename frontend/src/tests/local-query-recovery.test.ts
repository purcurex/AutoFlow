import { describe,it,expect } from 'vitest'
import { localQueryRetryDelay } from '@/api/fop-access'
describe('local list recovery only',()=>{
 it('waits for version conflicts and respects a one-minute local throttle cooldown',()=>{
  expect(localQueryRetryDelay({statusCode:409})).toBe(5000)
  expect(localQueryRetryDelay({response:{status:429}})).toBe(60000)
 })
 it.each([{statusCode:403},{statusCode:401},{statusCode:400},{statusCode:429,code:'fop_source_rate_limited'},new Error('Unexpected queue data')])('does not retry permission, source quota or invalid data failures: %j',error=>{expect(localQueryRetryDelay(error)).toBeUndefined()})
})
