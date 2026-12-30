import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {escapeHtml} from '../../packages/shared/html.js';

test('HTML escaping preserves the exact five-character text and attribute encoding',()=>{
 const cases=[
  ['&','&amp;'],['<','&lt;'],['>','&gt;'],['"','&quot;'],["'",'&#39;'],
  [`&<>"'`,'&amp;&lt;&gt;&quot;&#39;'],['&amp;','&amp;amp;'],['',''],['繁體中文','繁體中文'],['😀','😀'],
 ];
 for(const [input,expected] of cases)assert.equal(escapeHtml(input),expected,input);
});

test('renderers import the shared HTML escaper instead of keeping private copies',()=>{
 const files=[
  'apps/platform-api/src/routes/published-skills.ts',
  'modules/agent-commerce/payments/handoff-page.ts',
  'modules/community/event-highlights-page.ts',
  'modules/community/event-outcomes-page.ts',
  'modules/community/public-social-post-page.ts',
  'modules/identity-membership/squad-outcomes-page.ts',
  'modules/opportunity-project-work/public-work-page.ts',
  'modules/shares/sanitize.ts',
  'apps/portal-web/src/games/preview.ts',
 ];
 for(const file of files){
  const source=readFileSync(new URL('../../'+file,import.meta.url),'utf8');
  assert.match(source,/import\s*\{\s*escapeHtml(?:\s+as\s+escape)?(?:,publicPageMeta)?\s*\}\s*from\s*['"][^'"]*packages\/shared\/html(?:\.js)?['"]/,file);
  assert.ok(!source.includes("'&amp;'"),file);
 }
});
