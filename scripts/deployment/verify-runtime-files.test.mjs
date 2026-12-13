import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {verifyRuntimeFiles} from './verify-runtime-files.mjs'
test('compiled runtime dependencies fail closed even with a self-consistent file manifest',()=>{
 const root=mkdtempSync(join(tmpdir(),'hz-runtime-files-'))
 const write=(file,content)=>{mkdirSync(join(root,file,'..'),{recursive:true});writeFileSync(join(root,file),content)}
 try{
  write('backend/dist/src/app.module.js','require("./database/logger"); require("typeorm");')
  assert.throws(()=>verifyRuntimeFiles(root),/app.module.js -> .\/database\/logger/)
  write('backend/dist/src/database/logger.js','require("../common/redact");')
  assert.throws(()=>verifyRuntimeFiles(root),/logger.js -> ..\/common\/redact/)
  write('backend/dist/src/common/redact.js','exports.redact = () => "redacted"')
  assert.deepEqual(verifyRuntimeFiles(root),{runtimeFiles:3,localDependencies:2})
 }finally{rmSync(root,{recursive:true,force:true})}
})
