import test from 'node:test'
import assert from 'node:assert/strict'
import {relationQueryParameters,relationRefreshOptions} from './workbench-automatic-relations.mjs'
import {buildRequest} from './fop-workbench-openapi.mjs'
test('manual and automatic queue use authorized root query contracts',()=>{
 const requests=[{root_kind:'fulfillment',root_number:'TO1'},{root_kind:'stock',root_number:'IO2'}].map(t=>{const{operation,saveResponse,...p}=relationQueryParameters([t]);return buildRequest(operation,p).body});assert.deepEqual(requests,[{billNos:['TO1'],level:'BILL'},{billNos:['IO2'],level:'BILL'}])
})

test('manual and automatic refresh share the DFF3 default, budget and explicit document mode',()=>{
 assert.deepEqual(relationRefreshOptions({}),{level:'ENTRY',limit:800})
 assert.deepEqual(relationRefreshOptions({WORKBENCH_RELATION_LEVEL:'BILL',WORKBENCH_RELATION_REFRESH_LIMIT:'17'}),{level:'BILL',limit:17})
 assert.throws(()=>relationRefreshOptions({WORKBENCH_RELATION_LEVEL:'unknown'}),/relation_level_invalid/)
})
