import { afterEach, expect, it } from 'vitest'
import { i18n } from '@/i18n'
import { logisticsProviderName, salespersonName } from '@/utils/business-display'
afterEach(()=>{i18n.global.locale.value='zh-CN'})
it('uses the nine verified carrier abbreviations in English',()=>{
 i18n.global.locale.value='en'
 expect(['万邦','云途','急速','递四方','顺友','华翰','原飞航','燕文','瀚程达'].map(logisticsProviderName)).toEqual(['WB','YT','JS','4PX','SY','HH','YFH','YW','HCD'])
 expect(logisticsProviderName('云途YT')).toBe('YT')
 expect(logisticsProviderName('HCD')).toBe('HCD')
 expect(logisticsProviderName('New carrier')).toBe('New carrier')
})
it('uses actual English names and does not invent names for Chinese-only records',()=>{
 i18n.global.locale.value='en'
 expect(salespersonName('袁倩倩（Wendy）')).toBe('Wendy')
 expect(salespersonName('叶力铭 (Jennie)')).toBe('Jennie')
 expect(salespersonName('李铭嵩','Ethan')).toBe('Ethan')
 expect(salespersonName('Cici')).toBe('Cici')
 expect(salespersonName('李铭嵩')).toBe('—')
})
it('preserves original Chinese-mode names',()=>{
 expect(salespersonName('袁倩倩（Wendy）')).toBe('袁倩倩（Wendy）')
 expect(logisticsProviderName('瀚程达')).toBe('瀚程达')
})
