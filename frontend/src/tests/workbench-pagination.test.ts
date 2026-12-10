import { expect, it } from 'vitest'
import { workbenchPageSize } from '@/utils/workbench-pagination'

it.each([undefined, null, '', 'bad', '0', '101'])('defaults missing or unsupported sizes to 100 (%s)', value => {
  expect(workbenchPageSize(value)).toBe(100)
})
it.each([20, 50, 100, 200, 500, 1000, 2000])('preserves an explicit supported page size %i', size => {
  expect(workbenchPageSize(String(size))).toBe(size)
})
