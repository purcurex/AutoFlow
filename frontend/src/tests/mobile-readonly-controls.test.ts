import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { expect, it, vi } from 'vitest'
const route=vi.hoisted(()=>({path:'/m/workbench/sales'}))
vi.mock('vue-router',()=>({useRoute:()=>route}))
import WorkbenchExportButton from '@/components/autoflow/WorkbenchExportButton.vue'
it('omits mobile exports while retaining the PC export action',async()=>{
 const options={props:{selectedCount:0,total:42},global:{plugins:[createI18n({legacy:false,locale:'zh-CN',messages:{}})]}}
 const phone=mount(WorkbenchExportButton,options)
 expect(phone.find('button').exists()).toBe(false);expect(phone.emitted('export')).toBeUndefined();phone.unmount()
 route.path='/workbench/sales'
 const desktop=mount(WorkbenchExportButton,options)
 await desktop.get('button').trigger('click');expect(desktop.emitted('export')).toEqual([['filtered']]);desktop.unmount()
})
