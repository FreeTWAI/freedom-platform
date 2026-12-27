import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const tools=readFileSync('apps/portal-web/src/PageTools.tsx','utf8');
const toolCss=readFileSync('apps/portal-web/src/PageTools.css','utf8');
const bell=readFileSync('apps/portal-web/src/modules/NotificationBell.tsx','utf8');
const bellCss=readFileSync('apps/portal-web/src/modules/NotificationBell.css','utf8');
const shell=readFileSync('apps/portal-web/src/LayoutDesign.css','utf8');
const rpg=readFileSync('apps/portal-web/src/rpg-theme.css','utf8');
const app=readFileSync('apps/portal-web/src/App.tsx','utf8');
const settingsMenu=readFileSync('apps/portal-web/src/modules/SettingsMenu.tsx','utf8');

test('all three page tools show their name inside the same accessible name; 提出想法 stays the filled one',()=>{
  assert.match(tools,/idea:'提出想法',help:'頁面說明',edit:'參與編修'/);
  assert.match(tools,/page-tool-button--\$\{item\}/);
  assert.match(tools,/aria-label=\{names\[item\]\}/);
  assert.match(tools,/className="page-tool-label">\{names\[item\]\}</);
  assert.doesNotMatch(toolCss,/drop-shadow|rgba\(196,\s*255,\s*32/);
  assert.match(toolCss,/html \.page-tool-button--idea\{[^}]*background:var\(--green\)/);
  assert.match(toolCss,/html \.page-tool-button\{[^}]*background:var\(--green-soft\)/);
  assert.match(toolCss,/\.page-tool-button\{[^}]*min-width:44px/);
  assert.match(toolCss,/\.page-tool-button\{[^}]*height:44px/);
});

test('登出 sits in the profile menu, not as a separate top-bar button',()=>{
  assert.doesNotMatch(app,/登出/);
  // The compact menu renders its root actions from data, not separate buttons.
  assert.match(settingsMenu,/key:'logout',label:t\('settings\.logout'\),disabled:logoutDisabled,run:\(\)=>\{if\(!logoutDisabled\)\{close\(true\);onLogout\(\);\}\}/);
  assert.match(settingsMenu,/item\.key==='logout'\?' settings-menu-logout':''/);
  assert.match(settingsMenu,/aria-disabled=\{item\.disabled\|\|undefined\}/);
  assert.match(settingsMenu,/onClick=\{item\.run\}/);
  assert.match(settingsMenu,/\{item\.label\}/);
});

test('top-bar icon buttons share one 44px box and the profile avatar stays 36px',()=>{
  assert.match(bell,/width="20" height="20"/);
  assert.match(bellCss,/\.notification-bell-trigger\{[^}]*height:44px/);
  assert.match(bellCss,/\.notification-bell-trigger svg\{width:20px;height:20px/);
  assert.match(shell,/\.topbar-actions \.btn \{[^}]*height: 44px/);
  assert.match(rpg,/\.topbar-actions \.btn\{[^}]*height:44px/);
  assert.match(rpg,/\.topbar \.member-avatar\.topbar-avatar\{width:36px;height:36px/);
});

test('page toolbar identifiers and titles come from the same canonical leaf as the complete development catalog',async()=>{
  const {developmentPages}=await import('../../modules/development/pages.js');
  const {DEVELOPMENT_PAGE_TITLES,developmentPageTitle}=await import('../../modules/development/page-titles.js');
  assert.deepEqual(developmentPages.map(page=>[page.id,page.title]),Object.entries(DEVELOPMENT_PAGE_TITLES));
  for(const page of developmentPages)assert.equal(developmentPageTitle(page.id),page.title);
  for(const id of ['not-a-page','__proto__','constructor','toString'])assert.equal(developmentPageTitle(id),undefined);
});

test('only the explicitly opened dialog may include the full development guide in its resolved static dependency graph',async()=>{
  const {buildSync}=await import('esbuild');
  const inputs=(entry:string)=>{
    const {inputs}=buildSync({entryPoints:[entry],bundle:true,write:false,metafile:true,packages:'external',platform:'browser',format:'esm',loader:{'.css':'empty'},logLevel:'silent'}).metafile!;
    const seen=new Set<string>();
    function visit(path:string){
      if(seen.has(path))return;
      assert.ok(inputs[path],`missing resolved graph input ${path}`);
      seen.add(path);
      for(const dependency of inputs[path].imports)if(!dependency.external&&dependency.kind!=='dynamic-import')visit(dependency.path);
    }
    visit(entry);return seen;
  };
  for(const entry of ['apps/portal-web/src/App.tsx','apps/portal-web/src/PageTools.tsx']){
    const paths=inputs(entry);
    assert(paths.has('modules/development/page-titles.ts'),'toolbar titles are available synchronously');
    assert(!paths.has('modules/development/pages.ts'),`${entry} must not eagerly import the complete guide`);
  }
  assert(inputs('modules/portal-shell/page-tools/Dialog.tsx').has('modules/development/pages.ts'),'actual selected dialog retains the complete guide');
});

test('development guide keeps the original Hao0321 repositories on their respective pages',async()=>{
  const {developmentPages}=await import('../../modules/development/pages.js');
  const repositories=(id:string)=>developmentPages.find(page=>page.id===id)?.related_repositories;
  assert.ok(repositories('retail')?.includes('Hao0321/pos-pro'));
  assert.ok(repositories('cocreation')?.includes('Hao0321/video-autopilot-kit'));
  assert.ok(repositories('marketing')?.includes('Hao0321/claude-skill-social-post'));
  assert.ok(repositories('marketing')?.includes('Hao0321/typo-studio'));
});
