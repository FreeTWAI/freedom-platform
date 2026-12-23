import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {test} from 'node:test';
import {interfaceMessages,type InterfaceMessage} from '../../apps/portal-web/src/interface-messages.js';
import {interfaceText,loadInterfaceLanguage} from '../../apps/portal-web/src/language.js';

const languages=['zh-Hant','en','ja','ko','es'] as const;
test('an unloaded language falls back synchronously and concurrent loads share a promise',async()=>{
  assert.equal(interfaceText('en','auth.login'),'登入');
  const pending=loadInterfaceLanguage('en');
  assert.equal(loadInterfaceLanguage('en'),pending);
  await pending;
  assert.equal(interfaceText('en','auth.login'),'Sign in');
  await loadInterfaceLanguage('en');
  assert.equal(interfaceText('en','nv.progress',{count:3}),'Local progress 3 / 5');
});

for(const [index,language] of languages.entries())test(`${language} generated interface table matches the authoring catalog`,async()=>{
  const path=new URL(`../../apps/portal-web/src/interface-locales/${language}.ts`,import.meta.url);
  assert.ok(existsSync(path),`${language} generated interface table must exist`);
  const {default:table}=await import(path.href);
  assert.deepEqual(Object.keys(table),Object.keys(interfaceMessages));
  for(const key of Object.keys(interfaceMessages) as InterfaceMessage[])assert.equal(table[key],interfaceMessages[key][index],`${language}: ${key}`);
});

test('language runtime imports only the default locale statically and the catalog as a type',()=>{
  const source=readFileSync(new URL('../../apps/portal-web/src/language.tsx',import.meta.url),'utf8');
  const catalogImports=source.match(/^import\s+[^;]*from\s+['"]\.\/interface-messages['"];?/gm)??[];
  assert.equal(catalogImports.length,1);
  assert.match(catalogImports[0],/^import type\s/);
  assert.deepEqual([...source.matchAll(/^import\s+[^;]*from\s+['"]\.\/interface-locales\/([^'"]+)['"]/gm)].map(match=>match[1]),['zh-Hant']);
  assert.deepEqual([...source.matchAll(/import\(['"]\.\/interface-locales\/([^'"]+)['"]\)/g)].map(match=>match[1]),['en','ja','ko','es']);
});
