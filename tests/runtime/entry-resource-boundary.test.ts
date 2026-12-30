import assert from 'node:assert/strict';
import {test} from 'node:test';
import {staticImports} from './static-imports.js';

function graph(relative:string){
  const {root,inputs,staticPaths}=staticImports('apps/portal-web/src/'+relative);
  return {root,inputs,staticPaths:[...staticPaths]};
}

test('guest entry keeps the resource disclosure eager but skill dialogue and installation code optional',()=>{
  const app=graph('Portal.tsx'), resources=graph('modules/EntryResources.tsx'), intro=graph('modules/SkillBookIntro.tsx');
  assert.ok(app.staticPaths.some(path=>path.endsWith('/EntryResources.tsx')));
  for(const name of ['SkillBookIntro.tsx','SkillBookCover.tsx','SkillInstall.tsx']){
    for(const source of [app,resources])assert.equal(source.staticPaths.some(path=>path.endsWith('/'+name)),false,`${name} must not be in ${source.root}`);
    assert.ok(intro.staticPaths.some(path=>path.endsWith('/'+name)),`Expected dialogue dependency ${name}`);
  }
  assert.ok(resources.inputs[resources.root].imports.some(dep=>dep.kind==='dynamic-import'&&dep.path.endsWith('/SkillBookIntro.tsx')));
});
