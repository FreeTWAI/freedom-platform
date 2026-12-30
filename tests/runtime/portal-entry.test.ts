// Guard both halves of the cold guest boot, stopping at dynamic imports.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {staticImports} from './static-imports.js';

const src='apps/portal-web/src/';
test('Portal loads member code only for a session, first card input or password submit',()=>{
  const portal=readFileSync(src+'Portal.tsx','utf8');
  const calls=portal.match(/.*\bmemberEntry\s*\(/g)??[];
  assert.deepEqual(calls.map(line=>line.trim()),[
    'void memberEntry(',
    'const warm=()=>void memberEntry(',
    "if(activeMode==='login')void memberEntry(",
  ]);
  // The only other references are the import and the session state type.
  assert.equal(portal.match(/\bmemberEntry\b/g)?.length,calls.length+2);
  assert.match(portal,/card\.addEventListener\('input',warm,\{once:true\}\)/);
  assert.match(portal,/<section ref=\{warmMemberOnInput\} className="card login-card"/);
  assert.equal(portal.match(/\bwarmMemberOnInput\b/g)?.length,2);
});

for(const entry of ['main.tsx','Portal.tsx'])test(`${entry} keeps member code out of the guest graph`,()=>{
  const {inputs,staticPaths}=staticImports(src+entry);
  for(const path of staticPaths){
    assert.doesNotMatch(path,/\/portal-web\/src\/(App|GameConsole|modules\/GitHubSocial)\.tsx$|^contracts\/guild-launchpad\//);
    for(const edge of inputs[path].imports){
      if(edge.kind==='dynamic-import'||!edge.external)continue;
      assert.doesNotMatch(edge.path,/^three(?:\/|$)/,`${path} imports ${edge.path}`);
      // The shared CSP initializer imports only configuration from the package root.
      if(path!==src+'zod-csp.ts')assert.doesNotMatch(edge.path,/^zod(?:$|\/(?!mini$|v4\/(?:mini|core)$))/,`${path} imports ${edge.path}`);
    }
  }
});

test('the production guest graph includes Zod Mini and no classic Zod, even through the CSP initializer',async()=>{
  const {build}=await import('vite');
  const result=await build({configFile:'apps/portal-web/vite.config.ts',logLevel:'silent',build:{write:false}});
  assert(!Array.isArray(result)&&'output' in result);
  const chunks=result.output.filter(asset=>asset.type==='chunk');
  const seen=new Set<string>();
  const modules=new Set<string>();
  function visit(name:string){
    if(seen.has(name))return;
    seen.add(name);
    const chunk=chunks.find(c=>c.fileName===name);
    assert.ok(chunk,name);
    for(const [id,info] of Object.entries(chunk.modules))if(info.renderedLength)modules.add(id);
    chunk.imports.forEach(visit);
  }
  for(const file of ['index.html','src/Portal.tsx']){
    const entry=chunks.find(c=>c.facadeModuleId?.endsWith('/portal-web/'+file));
    assert.ok(entry,file);
    visit(entry.fileName);
  }
  assert.ok([...modules].some(id=>id.includes('/zod/v4/mini/')));
  for(const id of modules)assert.doesNotMatch(id,/\/zod\/v4\/classic\//);
});
