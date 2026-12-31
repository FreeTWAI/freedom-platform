import {assertPublicHead} from './public-page-meta.js';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Pool} from 'pg';
import {createApp,nodeRuntime} from '../../apps/platform-api/src/app.js';
import {createPlatformApp,platformContentSecurityPolicy} from '../../apps/platform-api/src/platform-app.js';
import {createWorkerHandler,type WorkerEnv} from '../../apps/platform-api/src/worker.js';
import {POLICY_UPDATED,renderPolicyPage} from '../../modules/community/policy-pages.js';
import {COMMUNITY_GROUPS} from '../../modules/community-hub/index.js';

const origin='http://127.0.0.1:18651';
const flags=[false,true];
test('policy copy independently follows wall, email code and Agent forum availability',()=>{
  assert.equal(POLICY_UPDATED,'2026-12-27');
  for(const wall of flags)for(const emailCode of flags)for(const agentForum of flags){
    const features={wall,emailCode,agentForum};
    const rules=renderPolicyPage('rules',origin,features);
    const privacy=renderPolicyPage('privacy',origin,features);
    assert.equal(rules.includes('公開列在首頁'),wall);
    assert.equal(privacy.includes('誰會在首頁看到你'),wall);
    assert.equal(privacy.includes('公開列在首頁'),wall);
    for(const phrase of ['用 Email 驗證碼新建','申請 Email 驗證碼時','六位數驗證碼'])assert.equal(privacy.includes(phrase),emailCode);
    assert.equal(privacy.includes('若你也授權論壇操作，Agent 可在你的閱讀與發文權限內參與討論。'),agentForum);
    assert.equal(privacy.match(/<h2>/g)?.length,wall?12:11);
    assert.equal(rules.match(/<h2>/g)?.length,10);
    assert.match(privacy,/停用仍保留帳號/);
    assert.match(rules,/單是隱藏不會扣回貢獻/);
  }
});

for(const wall of flags)test(`anonymous documents ignore identity and parameters on both hosts (wall=${wall})`,async()=>{
  let reads=0;
  function unexpected(){reads++;throw Error('unexpected database or asset access');}
  const pool={query:unexpected,connect:unexpected,async end(){}} as unknown as Pool;
  const app=createApp(pool,origin,'local',{communityDiscoveryEnabled:wall});
  const env:WorkerEnv={FREEDOM_ENV:'local',APP_ORIGIN:origin,HYPERDRIVE:{connectionString:'unused'},
    FREEDOM_COMMUNITY_DISCOVERY_ENABLED:String(wall),ASSETS:{fetch:unexpected} as unknown as WorkerEnv['ASSETS']};
  const worker=createWorkerHandler({createPool:()=>pool});
  const pending:Promise<unknown>[]=[];
  const discord=COMMUNITY_GROUPS.find(group=>group.id==='discord-freedom')!;
  for(const host of ['node','worker']){
    const request=(url:string,method:string,cookie=false)=>{
      const req=new Request(url,{method,headers:cookie?{Cookie:'freedom_local_session=private-fixture'}:{}});
      return host==='node'?app.request(req):worker.fetch(req,env,{waitUntil:p=>pending.push(p)});
    };
    for(const method of ['GET','HEAD']){
      const redirect=await request(origin+'/terms?ref=private-fixture',method);
      assert.equal(redirect.status,301);
      assert.equal(redirect.headers.get('location'),'/rules');
      assert.equal(redirect.headers.has('set-cookie'),false);
      if(method==='HEAD')assert.equal(await redirect.text(),'');
      for(const kind of ['rules','privacy'] as const){
        const path='/'+kind;
        const response=await request(origin+path+'?app=1&ref=%3Cscript%3E&return=https://other.invalid',method,true);
        assert.equal(response.status,200);
        const h=response.headers;
        assert.match(h.get('content-type')??'',/^text\/html;?\s*charset=utf-8/i);
        assert.equal(h.get('cache-control'),host==='worker'?'no-store, no-transform':'no-store');
        assert.equal(h.get('x-content-type-options'),'nosniff');
        assert.equal(h.get('referrer-policy'),'no-referrer');
        assert.equal(h.get('content-security-policy'),platformContentSecurityPolicy(path));
        assert.equal(h.has('set-cookie'),false);
        assert.doesNotMatch(h.get('vary')??'',/cookie/i);
        const html=await response.text();
        if(method==='HEAD'){assert.equal(html,'');continue;}
        assert.ok(html===await (await request(origin+path,method)).text());
        assert.ok(html===renderPolicyPage(kind,origin,{wall,emailCode:false,agentForum:false}));
        assert.match(html,/<html lang="zh-Hant">/);
        assert.equal(html.match(/<h1>/g)?.length,1);
        assert.ok(html.includes(`rel="canonical" href="${origin}${path}"`));
        const tags=assertPublicHead(html,origin+path);
        assert.ok(html.includes('<p>'+tags.get('description')+'</p>'));
        assert.match(html,/<time datetime="2026-12-27">/);
        assert.match(html,/本頁依自由工坊 0\.16\.0（2026-12-27）的實際功能撰寫，尚未經法律專業審閱。/);
        assert.ok(html.includes('href="/event-page.css"')&&html.includes('<img class="logo" src="/brand/freedom-workshop-compact-transparent.webp"'));
        assert.ok(html.includes(`href="/${kind==='rules'?'privacy':'rules'}"`));
        assert.ok(html.includes(`href="${discord.url}" rel="noopener noreferrer"`));
        assert.doesNotMatch(html,/<script|<style|<form|id="root"|\/assets\/|private-fixture|other\.invalid/);
      }
    }
    assert.equal((await request('http://other.invalid/rules','GET')).status,403);
    assert.ok((await request(origin+'/privacy','POST')).status>=400);
  }
  await Promise.all(pending);
  assert.equal(reads,0);
});

test('installed broker origin retains the global HTML referrer policy',async()=>{
  const runtime=nodeRuntime('local',origin);
  const broker='https://broker.example.test';
  const app=createPlatformApp({} as Pool,origin,'local',{...runtime,privateAiProduct:{} as NonNullable<typeof runtime.privateAiProduct>,privateAiSetupOrigin:()=>broker});
  for(const path of ['/rules','/privacy']){
    const response=await app.request(origin+path);
    assert.equal(response.headers.get('referrer-policy'),'strict-origin');
    assert.equal(response.headers.get('content-security-policy'),platformContentSecurityPolicy(path,broker));
  }
});
