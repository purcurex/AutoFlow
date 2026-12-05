import { afterEach, expect, it } from 'vitest'
import api from '@/api'
import { captureSession } from '@/utils/session'
import { isMobileQueryMode, setMobileQueryMode } from '@/mobile/query-mode'

afterEach(() => setMobileQueryMode(false))

it('isolates cached and in-flight results across PC/mobile scope changes', () => {
  setMobileQueryMode(false)
  const pc = captureSession()
  setMobileQueryMode(true)
  expect(captureSession()).not.toBe(pc)
  const mobile = captureSession()
  setMobileQueryMode(true)
  expect(captureSession()).toBe(mobile)
  setMobileQueryMode(false)
  expect(captureSession()).not.toBe(mobile)
})

it('sends the personal-query channel only for mobile requests', async () => {
  for (const mobile of [true, false]) {
    setMobileQueryMode(mobile)
    expect(isMobileQueryMode()).toBe(mobile)
    await api.get('/read-only-test', { adapter: async config => {
      expect(config.headers.get('X-Hyperzone-Client')).toBe(mobile ? 'mobile' : undefined)
      return { config, data: {}, status: 200, statusText: 'OK', headers: {} }
    } })
  }
})
