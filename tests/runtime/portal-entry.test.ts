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

test('production entries isolate language, Zod, the email confirmation views, member-only card styles and the chat workspace',async()=>{
  const {build}=await import('vite');
  const preloads=new Map<string,string[]>();
  const result=await build({configFile:'apps/portal-web/vite.config.ts',logLevel:'silent',build:{
    write:false,
    modulePreload:{resolveDependencies(file,deps){
      preloads.set(file,deps);
      return deps;
    }},
  }});
  assert(!Array.isArray(result)&&'output' in result);
  const chunks=result.output.filter(asset=>asset.type==='chunk');
  const language=chunks.find(c=>c.moduleIds.some(id=>id.endsWith('/portal-web/src/language.tsx')));
  assert.ok(language);
  // The standalone arcade needs the document entry, React DOM and AbsurdDaily.
  for(const name of ['index','client','AbsurdDaily','Portal']){
    const entry=chunks.find(c=>c.name===name);
    assert.ok(entry,name);
    const deps=preloads.get(entry.fileName);
    assert.ok(deps,`missing preload list for ${name}`);
    assert.equal(deps.includes(language.fileName),name==='Portal',`${name} preload of ${language.fileName}`);
  }

  function staticGraph(...entries:string[]){
    const seen=new Set<string>();
    const modules=new Set<string>();
    const styles=new Set<string>();
    function visit(name:string){
      if(seen.has(name))return;
      seen.add(name);
      const chunk=chunks.find(c=>c.fileName===name);
      assert.ok(chunk,name);
      for(const [id,info] of Object.entries(chunk.modules))if(info.renderedLength)modules.add(id);
      chunk.viteMetadata?.importedCss.forEach(file=>styles.add(file));
      chunk.imports.forEach(visit);
    }
    for(const file of entries){
      const entry=chunks.find(c=>c.facadeModuleId?.endsWith('/portal-web/'+file));
      assert.ok(entry,file);
      visit(entry.fileName);
    }
    return {modules,styles,seen};
  }
  const guest=['index.html','src/Portal.tsx'];
  const {modules}=staticGraph(...guest);
  assert.ok([...modules].some(id=>id.includes('/zod/v4/mini/')));
  for(const id of modules)assert.doesNotMatch(id,/\/zod\/v4\/classic\//);
  for(const view of ['EmailChange','EmailVerification']){
    assert(![...modules].some(id=>id.endsWith('/'+view+'.tsx')),`guest entry loads ${view}`);
  }

  const card=staticGraph(...guest,'src/modules/PublicMemberPage.tsx');
  for(const file of card.styles){
    assert(!/\/(ProfilePublication|MemberDirectory|ModuleDiscovery|Membership)-/.test(file),`public card loads ${file}`);
  }

  // CSS modules can have zero rendered JS bytes and share a differently named asset.
  const home=staticGraph(...guest,'src/App.tsx','src/modules/MemberHome.tsx');
  const chatFiles=chunks.filter(chunk=>home.seen.has(chunk.fileName)).flatMap(chunk=>chunk.moduleIds)
    .filter(id=>/\/modules\/ChatWorkspace\.(tsx|css)$/.test(id));
  assert.deepEqual(chatFiles,[],'member home loads the chat workspace');
});
