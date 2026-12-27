import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pool } from 'pg';
import { createApp } from '../../apps/platform-api/src/app.js';
import { createWorkerHandler, type WorkerEnv } from '../../apps/platform-api/src/worker.js';
import { sitemapXml } from '../../apps/platform-api/src/routes/public-index.js';
import { fixture, community, origin, live } from './public-wall-fixture.js';

const {pool,events,links,publicApp}=fixture();
function host(worker:boolean,env:'public'|'staging'|'local',enabled:boolean,broken?:'query'|'readiness') {
  const base=env==='public'?live:env==='local'?origin:'https://staging-next.freetwai.com';
  // Readiness facts belong to the host. All sitemap, rate and authority queries use the isolated database.
  const db={
    connect:()=>pool.connect(),end:async()=>{},
    async query(sql:string,args?:unknown[]){
      if(broken==='readiness')throw Error('readiness failure');
      if(sql.includes('current_database()'))return {rows:[{name:'freedom_candidate',rolsuper:false}],rowCount:1};
      if(sql.includes('@local.test'))return {rows:[],rowCount:0};
      if(broken&&sql.includes('FROM community_events'))throw Error('database failure');
      return pool.query(sql,args);
    }
  } as unknown as Pool;
  if(!worker){
    const app=createApp(db,base,env,{communityDiscoveryEnabled:enabled,registrationCommunityId:community});
    app.get('*',c=>c.html('SPA'));
    return async(path:string,method='GET')=>app.request(base+path,{method});
  }
  const handler=createWorkerHandler({createPool:()=>db,scope:(_,run)=>run()});
  const bindings={FREEDOM_ENV:env,APP_ORIGIN:base,FREEDOM_RELEASE_SHA:'a'.repeat(40),FREEDOM_DATABASE_NAME:'freedom_candidate',
    FREEDOM_TRUST_CF_CONNECTING_IP:env==='local'?undefined:'true',FREEDOM_REGISTRATION_COMMUNITY_ID:community,FREEDOM_COMMUNITY_DISCOVERY_ENABLED:String(enabled),
    HYPERDRIVE:{connectionString:'fixture'},ASSETS:{fetch:async()=>new Response('SPA')}} as unknown as WorkerEnv;
  return async(path:string,method='GET')=>handler.fetch(new Request(base+path,{method}),bindings,{waitUntil:()=>{}});
}

for(const worker of [false,true]){
  const name=worker?'Worker':'Node';
  test(name+' serves real robots and XML before assets, public × discovery, GET and HEAD',async()=>{
    const [id]=await links(1),[event]=await events(1,'-1 day'),[referral]=await events(1,'1 day','referral');
    for(const env of ['public','local','staging'] as const)for(const enabled of [false,true]){
      const isPublic=env==='public',request=host(worker,env,enabled);
      for(const path of ['/robots.txt','/sitemap.xml']){
        const r=await request(path),head=await request(path,'HEAD');
        assert.equal(r.status,200);
        assert.equal(head.status,200);
        assert.equal(await head.text(),'');
        assert.equal(head.headers.get('content-type'),r.headers.get('content-type'));
        assert.equal(r.headers.get('cache-control'),'no-store');
        const text=await r.text();
        assert.doesNotMatch(text,/SPA/);
        if(path==='/robots.txt'){
          assert.match(r.headers.get('content-type')!,/^text\/plain/i);
          if(isPublic){
            assert.ok(text.endsWith(`Sitemap: ${live}/sitemap.xml\n`));
            assert.match(text,/Disallow: \/api\//);
            assert.doesNotMatch(text,/Disallow: \/s\//);
          }else assert.equal(text,'User-agent: *\nDisallow: /\n');
        }else{
          assert.match(r.headers.get('content-type')!,/^application\/xml/i);
          assert.match(text,/^<\?xml.*\n<urlset /);
          assert.equal(text.includes('/s/'+id),isPublic&&enabled);
          assert.equal(text.includes('/events/'+event),isPublic);
          assert.ok(!text.includes(referral));
          for(const p of ['/','/rules','/privacy'])assert.equal(text.includes(`<loc>${live}${p}</loc>`),isPublic);
          if(!isPublic){
            assert.doesNotMatch(text,/<url>/);
            assert.equal(r.headers.get('x-robots-tag'),'noindex,nofollow');
          }
        }
      }
    }
  });
  test(name+' failures and network limits never fall through to the shell',async()=>{
    const path='/sitemap.xml',request=host(worker,'public',true);
    const failed=await host(worker,'public',true,'query')(path);
    assert.equal(failed.status,503);
    assert.match(failed.headers.get('content-type')!,/^text\/plain/);
    assert.equal(failed.headers.get('retry-after'),'60');
    assert.doesNotMatch(await failed.text(),/database failure|SPA/);
    assert.equal((await request(path+'?page=3')).status,422);
    for(let i=1;i<12;i++)assert.equal((await request(path)).status,200);
    const limited=await request(path);
    assert.equal(limited.status,429);
    assert.equal(limited.headers.get('retry-after'),'60');
    assert.doesNotMatch(await limited.text(),/SPA/);
  });
}

test('Worker readiness failures before routing return a plain 503 for GET and HEAD',async()=>{
  const request=host(true,'public',true,'readiness');
  for(const method of ['GET','HEAD']){
    const response=await request('/sitemap.xml',method);
    assert.equal(response.status,503);
    assert.match(response.headers.get('content-type')!,/^text\/plain/);
    assert.equal(response.headers.get('retry-after'),'60');
    assert.equal(await response.text(),method==='HEAD'?'':'Service unavailable');
  }
});

test('independent 1000 and 4000 caps, XML escaping and lastmod',async()=>{
  await links(4001);
  await events(1001);
  const xml=await (await publicApp.request(live+'/sitemap.xml')).text();
  assert.equal(xml.match(/<url>/g)?.length,5003);
  assert.equal(xml.match(/\/events\//g)?.length,1000);
  assert.equal(xml.match(/\/s\//g)?.length,4000);
  assert.equal(xml.match(/<lastmod>/g)?.length,5000);
  assert.ok(sitemapXml(live,[{path:'/a&b'}]).includes('/a&amp;b'));
});
