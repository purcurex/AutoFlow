import {existsSync,readdirSync,readFileSync,statSync} from 'node:fs'
import {dirname,join,relative,resolve,sep} from 'node:path'

function files(dir){
 if(!existsSync(dir))return []
 return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?files(join(dir,entry.name)):[join(dir,entry.name)])
}
/** Check compiled backend literal local module dependencies without executing application or migration code.
 * Computed imports and external npm dependencies are covered by the isolated runtime smoke test.
 */
export function verifyRuntimeFiles(root){
 root=resolve(root)
 const inputs=files(join(root,'backend/dist/src')).filter(p=>/\.(?:js|mjs|cjs)$/.test(p))
 const missing=[]
 let dependencies=0
 for(const file of inputs){
  const source=readFileSync(file,'utf8')
  const imports=[...source.matchAll(/\b(?:require(?:\.resolve)?|import)\s*\(\s*['"](\.{1,2}\/[^'"\r\n]+)['"]\s*\)/g),...source.matchAll(/\b(?:from\s*|import\s*)['"](\.{1,2}\/[^'"\r\n]+)['"]/g)]
  for(const match of imports){
   dependencies++
   const target=resolve(dirname(file),match[1])
   if(!target.startsWith(root+sep)||![target,target+'.js',target+'.json',join(target,'index.js'),join(target,'index.json')].some(p=>existsSync(p)&&statSync(p).isFile()))missing.push(`${relative(root,file)} -> ${match[1]}`)
  }
 }
 if(missing.length)throw Error('package_runtime_dependency_missing:\n'+[...new Set(missing)].join('\n'))
 return {runtimeFiles:inputs.length,localDependencies:dependencies}
}
