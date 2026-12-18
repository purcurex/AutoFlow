import { expect,it } from 'vitest'
import { progressLayout } from '@/utils/order-progress-graph'
it('positions merged and branched relationships by document, deduplicating entry edges',()=>{
 const g:any={rootDocumentId:'a',documents:['a','b','c','d'].map(id=>({id,number:id})),relations:[['a','b'],['a','c'],['b','d'],['c','d'],['c','d'],['unknown','d']].map(([fromDocumentId,toDocumentId],i)=>({id:String(i),fromDocumentId,toDocumentId}))}
 const r=progressLayout(g)
 expect(r.edges).toHaveLength(4);expect(r.nodes[3]!.x).toBeGreaterThan(r.nodes[1]!.x)
 expect(r.nodes[1]!.x).toBe(r.nodes[2]!.x);expect(r.nodes[1]!.y).not.toBe(r.nodes[2]!.y)
})
it('bounds cyclic graphs without hanging',()=>{const r=progressLayout({documents:[{id:'a'},{id:'b'}],relations:[{id:'1',fromDocumentId:'a',toDocumentId:'b'},{id:'2',fromDocumentId:'b',toDocumentId:'a'}]} as any);expect(r.nodes).toHaveLength(2)})

import { mount } from '@vue/test-utils'
import OrderProgressGraph from '@/components/autoflow/OrderProgressGraph.vue'
it('shows only the selected document quantities and preserves confirmed zeros',async()=>{
 const doc=(id:string,sku:string,quantity:string|null)=>({
  id,number:id,entity:'hzkj_orders',sourceId:id,billStatus:null,capturedAt:null,
  entries:[{id,sku,quantity,unit:'PCS',purchaseSubline:false,sourceEntries:id==='a'?[]:['a']}],
 })
 const wrapper=mount(OrderProgressGraph,{props:{source:{rootDocumentId:'a',documents:[doc('a','SKU-A','0'),doc('b','SKU-B',null)],
  quantityComplete:false,builtAt:'now',relations:[]}}})
 expect(wrapper.get('.line-item').text()).toContain('0 PCS')
 expect(wrapper.text()).not.toContain('SKU-B')
 await wrapper.findAll('.document')[1]!.trigger('click')
 expect(wrapper.get('.line-item strong').text()).toBe('—')
 expect(wrapper.get('.line-item').text()).toContain('SKU-B')
 expect(wrapper.get('.line-item small').text()).toContain('SKU-A')
 expect(wrapper.find('.line-note').exists()).toBe(true)
})
