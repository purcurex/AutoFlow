import { describe, expect, it } from 'vitest'
import { analyticsDateRange, defaultAnalyticsMonth, initialAnalyticsRange } from '@/utils/analytics-date-default'

describe('analytics default calendar month',()=>{
 it.each([
  ['2026-06-01','previous'],['2026-06-07','previous'],['2026-06-08','current'],
  ['2026-12-01','previous'],['2026-12-06','previous'],['2026-12-07','previous'],['2026-12-13','previous'],['2026-12-14','current'],
  ['2026-11-01','previous'],['2026-11-08','previous'],['2026-11-09','current'],
  ['2027-01-01','previous'],['2027-01-10','previous'],['2027-01-11','current'],
 ])('selects %s using the first complete Monday–Sunday week', (date,expected)=>{
  expect(defaultAnalyticsMonth(date)).toBe(expected)
 })
 it('selects the previous calendar year and leap February correctly',()=>{
  expect(initialAnalyticsRange('2027-01-01')).toMatchObject({shortcut:'previous',from:'2026-12-01',to:'2026-12-31'})
  expect(initialAnalyticsRange('2028-03-05')).toMatchObject({shortcut:'previous',from:'2028-02-01',to:'2028-02-29'})
 })
 it('clamps capture coverage without moving the meaning of last month back another month',()=>{
  expect(initialAnalyticsRange('2027-01-01',{min:'2026-01-01',max:'2026-12-31'})).toMatchObject({shortcut:'previous',from:'2026-12-01',to:'2026-12-31'})
  expect(initialAnalyticsRange('2026-12-04',{max:'2026-11-16'})).toMatchObject({shortcut:'previous',from:'2026-11-01',to:'2026-11-16'})
  expect(initialAnalyticsRange('2027-01-02',{min:'2026-11-01',max:'2026-11-16'})).toMatchObject({shortcut:'',from:'2026-11-01',to:'2026-11-16'})
 })
 it('does not default to an unavailable pre-business month',()=>{
  expect(initialAnalyticsRange('2026-01-02')).toMatchObject({shortcut:'current',from:'2026-01-01',to:'2026-01-02'})
  expect(initialAnalyticsRange('2026-06-02',{min:'2026-06-01'})).toMatchObject({shortcut:'current',from:'2026-06-01',to:'2026-06-02'})
 })
 it('preserves the actual calendar for manual shortcuts',()=>{
  expect(analyticsDateRange('2027-01-02','previous',{max:'2026-12-31'})).toEqual({from:'2026-12-01',to:'2026-12-31'})
  expect(analyticsDateRange('2027-01-02','last6months')).toEqual({from:'2026-08-01',to:'2027-01-02'})
 })
})

it.each([
 ['2026-12-05','2026-12-05','2026-11-28','2026-12-04'],
 ['2026-12-06','2026-12-05','2026-11-28','2026-12-04'],
 ['2026-12-11','2026-12-05','2026-11-28','2026-12-04'],
 ['2027-01-01','2026-12-26','2026-12-19','2026-12-25'],
 ['2028-03-01','2028-02-26','2028-02-19','2028-02-25'],
])('uses Saturday–Friday business weeks for %s',(today,start,previousStart,previousEnd)=>{
 expect(analyticsDateRange(today,'currentWeek')).toEqual({from:start,to:today})
 expect(analyticsDateRange(today,'previousWeek')).toEqual({from:previousStart,to:previousEnd})
})
