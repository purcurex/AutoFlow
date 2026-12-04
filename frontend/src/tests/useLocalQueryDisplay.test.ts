import { mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { expect, it } from 'vitest'
import { useLocalQueryDisplay } from '@/composables/useLocalQueryDisplay'
import { invalidateSession } from '@/utils/session'
it('retains identical-query rows on temporary failures, clears changed filters and accepts genuine empty results',()=>{
 const data=ref<{rows:number[]}>(),query=ref({department:'own',page:1})
 let display!:ReturnType<typeof useLocalQueryDisplay>
 const wrapper=mount(defineComponent({setup(){display=useLocalQueryDisplay(data,()=>query.value);return()=>null}}))
 display.begin();data.value={rows:[1]};display.success()
 display.begin();display.failure({statusCode:409});expect(data.value?.rows).toEqual([1]);expect(display.retryAfterMs.value).toBe(5000)
 display.begin();display.failure({statusCode:503});expect(data.value?.rows).toEqual([1])
 query.value={department:'own',page:2};display.begin();expect(data.value).toBeUndefined()
 display.failure({statusCode:503});expect(data.value).toBeUndefined()
 data.value={rows:[]};display.success();expect(display.retryAfterMs.value).toBeUndefined();expect(data.value.rows).toEqual([])
 wrapper.unmount()
})
it('clears data for revoked access, an ownership fence, invalid results and logout',()=>{
 const data=ref<{rows:number[]}>();let display!:ReturnType<typeof useLocalQueryDisplay>
 const wrapper=mount(defineComponent({setup(){display=useLocalQueryDisplay(data,()=>({department:'own'}));return()=>null}}))
 for(const cause of [{statusCode:403},{statusCode:503,code:'timestamp_ownership_projection_pending'},new Error('Unexpected queue data')]){
  display.begin();data.value={rows:[1]};display.success();display.failure(cause);expect(data.value).toBeUndefined()
 }
 display.begin();data.value={rows:[1]};display.success();invalidateSession();expect(data.value).toBeUndefined()
 wrapper.unmount()
})
