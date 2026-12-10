import { localResourceVersions, resourceFamily, nextResourceRevisions } from './local-resource-version'
const batch=(revisions:Record<string,number>)=>({id:'b',metadata:{readPublication:{resourceRevisions:revisions}}})
it('keeps unrelated query families stable after freight-only publication',()=>{
 const old=localResourceVersions(batch({workflow:1,freight:1})),next=localResourceVersions(batch({workflow:1,freight:2}))
 expect(next.freight).not.toBe(old.freight);expect(next.fulfillment).toBe(old.fulfillment);expect(next.registrations).toBe(old.registrations);expect(next.performance).toBe(old.performance)
})
it('increments a changed family once and preserves unchanged versions on replay',()=>{
 expect(nextResourceRevisions({workflow:3,freight:2},['freight','freight'])).toEqual({workflow:3,freight:3})
 expect(nextResourceRevisions({workflow:3},[])).toEqual({workflow:3})
})
it('classifies changed, deleted and newly introduced records conservatively',()=>{
 expect(resourceFamily('hz_fop_collected_analytics_facts','dispatch')).toBe('freight')
 expect(resourceFamily('hz_fop_collected_customer_registrations')).toBe('registrations')
 expect(resourceFamily('hz_fop_collected_entities','stock_orders')).toBe('stock')
 expect(resourceFamily('hz_fop_collected_entities','future_new_entity')).toBe('workflow')
 expect(resourceFamily('hz_fop_document_relations')).toBe('workflow')
})
it('falls back to the global revision for older publications rather than reusing stale results',()=>{
 expect(localResourceVersions({id:'b',metadata:{localReadRevision:1}}).freight).not.toBe(localResourceVersions({id:'b',metadata:{localReadRevision:2}}).freight)
})

it('invalidates fulfillment and receipt source documents after stock or purchase analytics changes',()=>{
 const old=localResourceVersions(batch({workflow:1,performance:1})),next=localResourceVersions(batch({workflow:1,performance:2}))
 expect(next.fulfillment).not.toBe(old.fulfillment);expect(next.receipt).not.toBe(old.receipt);expect(next.registrations).toBe(old.registrations)
})
