import { describe, expect, it } from 'vitest'
import { comparisonAxis, niceAxis, type AxisReference } from '@/utils/chart-axis'

const reference=(monthly:number,halfYear:number):AxisReference=>({periods:[
 {id:'current',from:'2026-12-01',to:'2026-12-04'},
 {id:'previous',from:'2026-11-01',to:'2026-11-30'},
 {id:'halfYear',from:'2026-07-01',to:'2026-12-04'},
],bounds:[
 {period:'current',dimension:'department',metric:'amount',currency:'USD',min:20,max:monthly/2},
 {period:'previous',dimension:'department',metric:'amount',currency:'USD',min:10,max:monthly},
 {period:'halfYear',dimension:'department',metric:'amount',currency:'USD',min:0,max:halfYear},
]})
describe('fixed calendar comparison axes',()=>{
 it('shares only the two month bounds and always scales six months independently',()=>{
  const ref=reference(100,300)
  const axes=ref.periods.map(p=>comparisonAxis(ref,p,'department','amount','USD'))
  expect(axes[0]).toEqual({min:0,max:120,interval:20})
  expect(axes[1]).toEqual(axes[0])
  expect(axes[2]).toEqual({min:0,max:400,interval:100})
 })
 it('keeps both month axes unchanged when the six-month peak changes',()=>{
  const ref=reference(100,1000)
  const axes=ref.periods.map(p=>comparisonAxis(ref,p,'department','amount','USD'))
  expect(axes[0]).toEqual(axes[1]);expect(axes[2]!.max).toBeGreaterThan(axes[0]!.max)
  expect(axes[0]!.max).toBeGreaterThan(100)
  const smaller=reference(100,30)
  expect(comparisonAxis(smaller,smaller.periods[0]!,'department','amount','USD')).toEqual(axes[0])
  expect(comparisonAxis(smaller,smaller.periods[2]!,'department','amount','USD')).toEqual({min:0,max:40,interval:10})
 })
 it('does not use another currency, metric or arbitrary date range',()=>{
  const ref=reference(100,300)
  ref.bounds.push({period:'halfYear',dimension:'department',metric:'amount',currency:'CNY',min:0,max:100000})
  expect(comparisonAxis(ref,ref.periods[0]!,'department','amount','USD')!.max).toBeLessThan(1000)
  expect(comparisonAxis(ref,{from:'2026-11-02',to:'2026-11-30'},'department','amount','USD')).toBeUndefined()
  expect(comparisonAxis(ref,ref.periods[0]!,'department','quantity')).toBeUndefined()
 })
 it('handles zero months, negative values and integer counts without clipping',()=>{
  const ref=reference(0,1000)
  expect(comparisonAxis(ref,ref.periods[0]!,'department','amount','USD')!.max).toBeGreaterThan(0)
  const axis=niceAxis([-103,17],false)
  expect(axis.min).toBeLessThan(-103);expect(axis.max).toBeGreaterThan(17)
  expect(niceAxis([0,3],true).interval).toBeGreaterThanOrEqual(1)
  expect(niceAxis([null,NaN,Infinity],true)).toEqual({min:0,max:5,interval:1})
 })
})
