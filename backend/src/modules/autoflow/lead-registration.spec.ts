import { Workbook } from 'exceljs'
import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { RegisterLeadDto, ListLeadsQueryDto } from './dto/autoflow.dto'
import { leadTemplate, readLeadWorkbook } from './lead-registration'
async function workbook(rows: unknown[][]) { const w=new Workbook();const s=w.addWorksheet('leads');rows.forEach(r=>s.addRow(r));return Buffer.from(await w.xlsx.writeBuffer()) }
describe('lead registration import contract',()=>{
 it('creates a template with required headers and no editable origin',async()=>{const w=new Workbook();await w.xlsx.load(await leadTemplate() as any);const row=w.worksheets[0].getRow(1);expect(row.values).toEqual(expect.arrayContaining(['客户名称','国家','店铺链接']));expect(row.values).not.toContain('线索类型')})
 it('validates each row, skips blanks, supports Excel dates, and rejects formulas',async()=>{
  const rows=await readLeadWorkbook(await workbook([['客户名称','国家','店铺链接','联系日期'],['Acme','US','https://acme.example',new Date('2026-11-18T00:00:00Z')],[],['Broken','US','javascript:alert(1)'],['Formula','US',{formula:'"https://bad.example"',result:'https://bad.example'}]]))
  expect(rows).toHaveLength(3);expect(rows[0]).toMatchObject({row:2,data:{contactedOn:'2026-11-18'}});expect(rows[0].error).toBeUndefined();expect(rows[1].error).toContain('店铺链接');expect(rows[2].error).toContain('公式')
 })
 it('rejects missing required columns',async()=>{await expect(readLeadWorkbook(await workbook([['客户名称'],['Acme']]))).rejects.toThrow('国家')})
 it('rejects caller supplied origin and owner',async()=>{const dto=plainToInstance(RegisterLeadDto,{brandName:'Acme',country:'US',storeUrl:'https://acme.example',leadType:'automatic',ownerUserId:'someone'});const errors=await validate(dto,{whitelist:true,forbidNonWhitelisted:true});expect(errors.map(e=>e.property)).toEqual(expect.arrayContaining(['leadType','ownerUserId']))})
})

it('validates lead date sorting fields and directions',async()=>{
 expect(await validate(plainToInstance(ListLeadsQueryDto,{sortBy:'contactedOn',sortDirection:'asc'}))).toHaveLength(0)
 const errors=await validate(plainToInstance(ListLeadsQueryDto,{sortBy:'ownerUserId',sortDirection:'DESC NULLS FIRST'}))
 expect(errors.map(e=>e.property)).toEqual(expect.arrayContaining(['sortBy','sortDirection']))
})

it('accepts only the six registration categories or an empty selection',async()=>{
 const base={brandName:'Demo',country:'US',storeUrl:'https://example.com'}
 for(const category of ['Home & Garden','Fashion & Apparel','Sports & Outdoors','Health & Beauty','Electronics & Accessories','Pet Supplies',''])expect(await validate(plainToInstance(RegisterLeadDto,{...base,category}))).toHaveLength(0)
 expect((await validate(plainToInstance(RegisterLeadDto,{...base,category:'Other'}))).map(e=>e.property)).toContain('category')
 const rows=await readLeadWorkbook(await workbook([['客户名称','国家','店铺链接','产品分类'],['Demo','US','https://example.com','Other']]))
 expect(rows[0].error).toContain('产品分类')
})

it('keeps ownership outside import columns and documents the importing account rule',async()=>{
 const w=new Workbook();await w.xlsx.load(await leadTemplate() as any)
 expect(w.worksheets[0].getRow(1).values).not.toEqual(expect.arrayContaining(['业务员']))
 expect(w.worksheets[0].getRow(1).values).not.toEqual(expect.arrayContaining(['业务部门']))
 expect(w.getWorksheet('填写说明')?.getCell('A2').text).toContain('实际导入')
 const rows=await readLeadWorkbook(await workbook([['客户名称','国家','店铺链接','业务员','业务部门','ownerUserId'],['Acme','US','https://acme.example','其他人','其他部门','other-id']]))
 expect(rows[0].data).toEqual({brandName:'Acme',country:'US',storeUrl:'https://acme.example'})
})
