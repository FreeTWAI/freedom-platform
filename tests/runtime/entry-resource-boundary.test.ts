import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildSync} from 'esbuild';
import {fileURLToPath} from 'node:url';

function graph(relative:string){
  const entry=fileURLToPath(new URL(`../../apps/portal-web/src/${relative}`,import.meta.url));
  const {inputs}=buildSync({entryPoints:[entry],bundle:true,write:false,metafile:true,packages:'external',platform:'browser',format:'esm',loader:{'.css':'empty'},logLevel:'silent'}).metafile!;
  const root=Object.keys(inputs).find(path=>path.endsWith('/'+relative));
  assert.ok(root,`Missing graph root ${relative}`);
  const staticPaths=new Set<string>();
  function visit(path:string){
    if(staticPaths.has(path))return;
    staticPaths.add(path);
    for(const dep of inputs[path]?.imports??[])if(!dep.external&&dep.kind!=='dynamic-import')visit(dep.path);
  }
  visit(root);
  return {inputs,staticPaths:[...staticPaths],root};
}

test('guest entry keeps the resource disclosure eager but skill dialogue and installation code optional',()=>{
  const app=graph('App.tsx'), resources=graph('modules/EntryResources.tsx'), intro=graph('modules/SkillBookIntro.tsx');
  assert.ok(app.staticPaths.some(path=>path.endsWith('/EntryResources.tsx')));
  for(const name of ['SkillBookIntro.tsx','SkillBookCover.tsx','SkillInstall.tsx']){
    for(const source of [app,resources])assert.equal(source.staticPaths.some(path=>path.endsWith('/'+name)),false,`${name} must not be in ${source.root}`);
    assert.ok(intro.staticPaths.some(path=>path.endsWith('/'+name)),`Expected dialogue dependency ${name}`);
  }
  assert.ok(resources.inputs[resources.root].imports.some(dep=>dep.kind==='dynamic-import'&&dep.path.endsWith('/SkillBookIntro.tsx')));
});
