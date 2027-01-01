import {forgetFrameOrigins} from '../../modules/guild-tools/service.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { AssetStorageError, objectKey } from '../../packages/asset-storage/index.js';
import type { AssetR2Binding } from '../../packages/asset-storage/r2.js';
import sharp from 'sharp';
import { Hono } from 'hono';
import { Pool } from 'pg';
import { createPool, LOCAL_DATABASE_URL } from '../../packages/db/index.js';
import { migrate } from '../../scripts/database.js';
import { seedLocal, DEMO_USERS, DEMO_PASSWORD } from '../../packages/testing/seed.js';
import { tokenHash } from '../../modules/identity-membership/service.js';
import { GitHubSocial } from '../../modules/github-social/service.js';
import { createWorkerHandler, cloudflareSourceNetwork, rateLimitNetworkKey, readWorkerConfig, workerRuntime, workerScope, type WorkerEnv } from '../../apps/platform-api/src/worker.js';
import { installWorkerGuildToolSigner } from '../../apps/platform-api/src/worker-guild-tool-signer.js';
import { createApp } from '../../apps/platform-api/src/app.js';
import {readCommerceOrderNotificationsEnabled,readNodeCommerceSettings} from '../../modules/agent-commerce/operations/runtime-settings.js';
import {commerceOrderNotificationsInstalled,hostedCheckoutOptions} from '../../apps/platform-api/src/routes/hosted-checkout.js';
import {createPlatformApp} from '../../apps/platform-api/src/platform-app.js';
import { authoredUploadText } from '../../apps/platform-api/src/routes/published-skills.js';
import { currentImageProcessor } from '../../packages/shared/image-runtime.js';
import { assertPublicDatabase, assertStagingDatabase } from '../../apps/platform-api/src/readiness.js';
import { githubSocialCss, skillUploadProtocolMarkdown, skillUploadSkillMarkdown } from '../../apps/platform-api/src/generated/runtime-text.js';

beforeEach(()=>forgetFrameOrigins());

const leaseQuery=async(sql:string)=>{if(sql.includes('INSERT INTO github_feed_state'))return {rows:[{}]};if(sql.includes('DELETE FROM github_feed_state'))return {rows:[]};throw Error('unexpected query');};
const SHA_A = 'a'.repeat(40), SHA_B = 'b'.repeat(40);
const COMMUNITY = '10000000-0000-4000-8000-00000000000b';
const SECRET_DSN = 'postgres://candidate_user:do-not-print@db.internal.example:5432/freedom_candidate_secret';
const SHELL = '<!doctype html><title>shell</title>';

/** Records every query and whether the request pool was ended; answers readiness probes. */
function fakePool(facts: { name?: string; rolsuper?: boolean; community?: boolean; demo?: boolean; fail?: boolean; endFails?: boolean; emptyReads?: boolean; frameOriginsFail?: boolean } = {}) {
  const state = { queries: [] as string[], ended: 0 };
  const pool = {
    state,
    async query(sql: string) {
      state.queries.push(sql);
      if (facts.fail) throw new Error('connection refused ' + SECRET_DSN);
      if (sql.includes('FROM guild_tools')) {
        if (facts.frameOriginsFail) throw new Error('tool registry unavailable');
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('current_database()')) return { rows: [{ name: facts.name ?? 'freedom_candidate', rolsuper: facts.rolsuper ?? false }], rowCount: 1 };
      if (sql.includes('FROM communities')) return { rows: [], rowCount: facts.community === false ? 0 : 1 };
      if (sql.includes('@local.test')) return { rows: [], rowCount: facts.demo ? 1 : 0 };
      // Public page reads (editorial, discovery, metrics) see an empty database when allowed.
      if (facts.emptyReads && /^\s*(SELECT|WITH)\b/i.test(sql)) return { rows: [], rowCount: 0 };
      throw new Error('unexpected query in adapter test');
    },
    async connect() { throw new Error('unexpected transaction in adapter test'); },
    async end() { state.ended++; if (facts.endFails) throw new Error('end failed'); },
  };
  return pool;
}
type FakePool = ReturnType<typeof fakePool>;

function fakeAssets() {
  const seen: string[] = [];
  return {
    seen,
    async fetch(request: Request) {
      const path = new URL(request.url).pathname; seen.push(path);
      if (path === '/') return new Response(SHELL, { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=3600', ETag: '"shell"' } });
      if (path === '/assets/app.js') return new Response('console.log(1)', { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'public, max-age=31536000, immutable' } });
      return new Response('missing', { status: 404 });
    },
  };
}

function env(overrides: Partial<WorkerEnv> = {}): WorkerEnv & { ASSETS: ReturnType<typeof fakeAssets> } {
  return { HYPERDRIVE: { connectionString: SECRET_DSN }, ASSETS: fakeAssets(), FREEDOM_ENV: 'local', APP_ORIGIN: 'http://127.0.0.1:8787', ...overrides } as any;
}
const stagingEnv = (o: Partial<WorkerEnv> = {}) => env({ FREEDOM_ENV: 'staging', APP_ORIGIN: 'https://staging-next.freetwai.com', FREEDOM_RELEASE_SHA: SHA_A, FREEDOM_DATABASE_NAME: 'freedom_candidate', FREEDOM_TRUST_CF_CONNECTING_IP: 'true', ...o });
const publicEnv = (o: Partial<WorkerEnv> = {}) => env({ FREEDOM_ENV: 'public', APP_ORIGIN: 'https://next.freetwai.com', FREEDOM_RELEASE_SHA: SHA_B, FREEDOM_DATABASE_NAME: 'freedom_candidate', FREEDOM_REGISTRATION_COMMUNITY_ID: COMMUNITY, FREEDOM_TRUST_CF_CONNECTING_IP: 'true', ...o });

test('agent object community is independent, defaults off and stays local to each Worker request',async()=>{
  for(const flag of ['TRUE','1',''])assert.throws(()=>readWorkerConfig(env({FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED:flag})),{name:'ReadinessError'});
  const handler=createWorkerHandler({createPool:()=>fakePool() as unknown as Pool});
  for(const flag of [undefined,'true','false','true',undefined]){
    const configuration=env({FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED:flag});
    assert.equal(workerRuntime(configuration,readWorkerConfig(configuration)).agentObjectCommunityEnabled,flag==='true');
    const pending:Promise<unknown>[]=[];
    const response=await handler.fetch(new Request('http://127.0.0.1:8787/api/v1/site'),configuration,{waitUntil:work=>pending.push(work)});
    assert.equal(response.status,200);
    assert.equal((await response.json() as {agent_object_community_enabled:boolean}).agent_object_community_enabled,flag==='true');
    await Promise.all(pending);
  }
});

test('appearance flag is an exact default-OFF boolean requiring only guild launchpad, independent of media',()=>{
  for(const flag of [undefined,'false']){
    const configuration=env({FREEDOM_STORE_APPEARANCE_ENABLED:flag});
    assert.equal(workerRuntime(configuration,readWorkerConfig(configuration)).storeAppearanceEnabled,false);
  }
  for(const flag of ['TRUE','1',''])assert.throws(()=>readWorkerConfig(env({FREEDOM_STORE_APPEARANCE_ENABLED:flag})),{name:'ReadinessError'});
  assert.throws(()=>readWorkerConfig(env({FREEDOM_STORE_APPEARANCE_ENABLED:'true'})),{name:'ReadinessError'});
  const configuration=env({FREEDOM_STORE_APPEARANCE_ENABLED:'true',FREEDOM_GUILD_LAUNCHPAD_ENABLED:'true'});
  const runtime=workerRuntime(configuration,readWorkerConfig(configuration));assert.equal(runtime.storeAppearanceEnabled,true);
  assert.equal(runtime.storePhotoAssetStore,undefined);assert.equal(runtime.storePhotoUploadsEnabled===true,false);
});

test('seller policies flag is an exact default-OFF boolean requiring only guild launchpad, independent of media',()=>{
  for(const flag of [undefined,'false']){
    const configuration=env({FREEDOM_STORE_POLICIES_ENABLED:flag});
    assert.equal(workerRuntime(configuration,readWorkerConfig(configuration)).storePoliciesEnabled,false);
  }
  for(const flag of ['TRUE','1',''])assert.throws(()=>readWorkerConfig(env({FREEDOM_STORE_POLICIES_ENABLED:flag})),{name:'ReadinessError'});
  assert.throws(()=>readWorkerConfig(env({FREEDOM_STORE_POLICIES_ENABLED:'true'})),{name:'ReadinessError'});
  const configuration=env({FREEDOM_STORE_POLICIES_ENABLED:'true',FREEDOM_GUILD_LAUNCHPAD_ENABLED:'true'});
  const runtime=workerRuntime(configuration,readWorkerConfig(configuration));assert.equal(runtime.storePoliciesEnabled,true);
  assert.equal(runtime.storePhotoAssetStore,undefined);assert.equal(runtime.storePhotoUploadsEnabled===true,false);
});

test('gallery flag is an exact default-OFF boolean requiring only guild launchpad, independent of media',()=>{
  for(const flag of [undefined,'false']){
    const configuration=env({FREEDOM_STORE_GALLERY_ENABLED:flag});
    assert.equal(workerRuntime(configuration,readWorkerConfig(configuration)).storeGalleryEnabled,false);
  }
  for(const flag of ['TRUE','1',''])assert.throws(()=>readWorkerConfig(env({FREEDOM_STORE_GALLERY_ENABLED:flag})),{name:'ReadinessError'});
  assert.throws(()=>readWorkerConfig(env({FREEDOM_STORE_GALLERY_ENABLED:'true'})),{name:'ReadinessError'});
  const configuration=env({FREEDOM_STORE_GALLERY_ENABLED:'true',FREEDOM_GUILD_LAUNCHPAD_ENABLED:'true'});
  const runtime=workerRuntime(configuration,readWorkerConfig(configuration));assert.equal(runtime.storeGalleryEnabled,true);
  assert.equal(runtime.storePhotoAssetStore,undefined);assert.equal(runtime.storePhotoUploadsEnabled===true,false);
});

test('offer photo flag parses exact booleans and requires supplier console and product-photo reads',()=>{
  for(const flag of [undefined,'false']) {
    const configuration=env({FREEDOM_SUPPLY_OFFER_PHOTOS_ENABLED:flag});
    assert.equal(workerRuntime(configuration,readWorkerConfig(configuration)).supplyOfferPhotosEnabled,false);
  }
  for(const flag of ['TRUE','1',''])assert.throws(()=>readWorkerConfig(env({FREEDOM_SUPPLY_OFFER_PHOTOS_ENABLED:flag})),{name:'ReadinessError'});
  const media={get(){},put(){},head(){},delete(){}} as unknown as WorkerEnv['MEDIA'];
  const configured:Partial<WorkerEnv>={FREEDOM_SUPPLY_OFFER_PHOTOS_ENABLED:'true',FREEDOM_GUILD_LAUNCHPAD_ENABLED:'true',FREEDOM_SUPPLIER_CONSOLE_ENABLED:'true',FREEDOM_HOSTED_STORE_PHOTOS_ENABLED:'true',MEDIA:media};
  const configuration=env(configured);
  assert.equal(workerRuntime(configuration,readWorkerConfig(configuration)).supplyOfferPhotosEnabled,true);
  for(const key of ['FREEDOM_GUILD_LAUNCHPAD_ENABLED','FREEDOM_SUPPLIER_CONSOLE_ENABLED','FREEDOM_HOSTED_STORE_PHOTOS_ENABLED'] as const)
    assert.throws(()=>readWorkerConfig(env({...configured,[key]:'false'})),{name:'ReadinessError'});
});

test('worker mounts the optional catalog photo list with the existing complete offer-photo installation only',async()=>{
  for(const enabled of [false,true]){
    let mounted=false;
    const pool=fakePool(),configuration=env({FREEDOM_GUILD_LAUNCHPAD_ENABLED:'true',FREEDOM_SUPPLIER_CONSOLE_ENABLED:'true',
      FREEDOM_HOSTED_STORE_PHOTOS_ENABLED:'true',FREEDOM_SUPPLY_OFFER_PHOTOS_ENABLED:String(enabled),
      MEDIA:{get(){},put(){},head(){},delete(){}} as unknown as WorkerEnv['MEDIA']});
    const handler=createWorkerHandler({createPool:()=>pool as unknown as Pool,createApp:(...args)=>{
      const app=createPlatformApp(...args);
      mounted=app.routes.some(route=>route.method==='GET'&&route.path==='/api/v1/tenants/:tenant_id/storefronts/:instance_id/supply-catalog-photos');
      return app;
    }});
    const pending:Promise<unknown>[]=[];
    const response=await handler.fetch(new Request('http://127.0.0.1:8787/api/v1/site'),configuration,{waitUntil:work=>pending.push(work)});
    assert.equal(response.status,200);assert.equal(mounted,enabled);
    assert.equal((await response.json() as {supply_offer_photos_enabled:boolean}).supply_offer_photos_enabled,enabled);
    await Promise.all(pending);
  }
});

test('incomplete outcome enablement fails closed before pools or browser fallback',async()=>{
 const h=harness(),configuration=env({FREEDOM_EVENT_OUTCOMES_ENABLED:'true',FREEDOM_SQUAD_OUTCOMES_ENABLED:'false'});
 const {result:value}=await quietly(()=>h.fetch('http://127.0.0.1:8787/squad-outcomes/'+randomUUID(),configuration));
 assert.equal(value.status,503);
 assert.equal(h.pools.length,0);
 assert.equal(configuration.ASSETS.seen.length,0);
});

test('disabled outcome APIs deny anonymous and stale sessions before authentication or pool reads',async()=>{
 const app=createApp({query:async()=>{throw new Error('Disabled outcome API must not query a session or private record.');}} as unknown as Pool,'http://127.0.0.1:4310');
 const id=randomUUID();
 for(const path of [`/squads/${id}/outcomes`,`/squad-outcomes/${id}`,`/me/squad-outcomes`,`/event-highlights/${id}/outcomes`,`/event-highlights/${id}/outcomes/own`,`/event-highlights/${id}/outcome-references`,`/event-outcomes/${id}`,`/event-outcome-backlinks/skill_book/video-autopilot`,`/public/event-outcomes/${id}`]){
  for(const headers of [new Headers(),new Headers({Cookie:'freedom_local_session='+ 'a'.repeat(43)})]){
   const response=await app.request('http://127.0.0.1:4310/api/v1'+path,{headers});
   assert.equal(response.status,404,path);
  }
 }
});

/** Handler with injected pools plus a ctx that records waitUntil work. */
function harness(facts: Parameters<typeof fakePool>[0] = {}) {
  const pools: FakePool[] = [];
  const handler = createWorkerHandler({ createPool: () => { const p = fakePool(facts); pools.push(p); return p as unknown as Pool; } });
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => { pending.push(p); } };
  const fetch = (url: string, e: WorkerEnv, init?: RequestInit) => handler.fetch(new Request(url, init), e, ctx);
  return { pools, pending, fetch, settle: () => Promise.all(pending) };
}
async function quietly<T>(run: () => Promise<T>) {
  const original = console.error, logged: string[] = [];
  console.error = (...args: unknown[]) => { logged.push(args.join(' ')); };
  try { return { result: await run(), logged }; } finally { console.error = original; }
}

test('worker config fails closed without echoing bindings', () => {
  const bad: Partial<WorkerEnv>[] = [
    { FREEDOM_ENV: undefined }, { FREEDOM_ENV: 'production' }, { APP_ORIGIN: undefined },
    { FREEDOM_ENV: 'public', APP_ORIGIN: 'https://127.0.0.1', FREEDOM_RELEASE_SHA: SHA_A },
    { FREEDOM_ENV: 'staging', APP_ORIGIN: 'http://staging-next.freetwai.com', FREEDOM_RELEASE_SHA: SHA_A },
    { FREEDOM_ENV: 'staging', APP_ORIGIN: 'https://staging-next.freetwai.com' },
    { FREEDOM_ENV: 'staging', APP_ORIGIN: 'https://staging-next.freetwai.com', FREEDOM_RELEASE_SHA: 'main' },
    { FREEDOM_TRUST_CF_CONNECTING_IP: 'true' }, { FREEDOM_TRUST_CF_CONNECTING_IP: 'yes' },
    { HYPERDRIVE: undefined as any }, { HYPERDRIVE: { connectionString: '' } }, { ASSETS: undefined as any },
  ];
  for (const override of bad) {
    assert.throws(() => readWorkerConfig(env(override)), (error: Error) => {
      assert.equal(error.name, 'ReadinessError');
      assert.ok(!error.message.includes('do-not-print') && !error.message.includes('freedom_candidate'));
      return true;
    }, JSON.stringify(Object.keys(override)));
  }
  assert.deepEqual(readWorkerConfig(stagingEnv()), { freedomEnv: 'staging', origin: 'https://staging-next.freetwai.com', release: SHA_A, trustConnectingIp: true, commerceSettings: {consoleEnabled:false,checkoutEnabled:false,quarantine:false,providerProfiles:[],emailEnabled:false}, commerceCredentialKeyring:null,commerceProviderEnvironment:'sandbox' });
});

test('notification preferences binding accepts exact booleans and rejects typos before I/O', async () => {
  for (const flag of [undefined, 'true', 'false']) {
    const configuration = env({ FREEDOM_NOTIFICATION_PREFERENCES_ENABLED: flag });
    assert.equal(workerRuntime(configuration, readWorkerConfig(configuration)).notificationPreferencesEnabled, flag === 'true');
  }
  for (const flag of ['treu', 'TRUE', '1', '']) {
    const configuration = env({ FREEDOM_NOTIFICATION_PREFERENCES_ENABLED: flag });
    assert.throws(() => readWorkerConfig(configuration), { name: 'ReadinessError', message: 'FREEDOM_NOTIFICATION_PREFERENCES_ENABLED must be true or false.' });
    const h = harness();
    for (const path of ['/', '/api/v1/health', '/api/v1/me/notification-preferences']) {
      const { result } = await quietly(() => h.fetch('http://127.0.0.1:8787' + path, configuration));
      assert.equal(result.status, 503);
    }
    assert.equal(h.pools.length, 0);
    assert.equal(configuration.ASSETS.seen.length, 0);
  }
});

test('invalid configuration answers 503 on every path, including the static shell, without opening a pool', async () => {
  const h = harness();
  for (const path of ['/', '/guilds', '/assets/app.js', '/api/v1/health']) {
    const { result, logged } = await quietly(() => h.fetch('https://next.freetwai.com' + path, publicEnv({ FREEDOM_RELEASE_SHA: undefined })));
    assert.equal(result.status, 503);
    const body = await result.text();
    assert.ok(!body.includes(SHELL) && !body.includes('do-not-print'));
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.ok(logged.every(line => !line.includes('do-not-print')));
  }
  assert.equal(h.pools.length, 0);
});

test('strict worker host: other hosts, loopback tunnels and workers.dev are rejected before any pool or asset', async () => {
  const h = harness(), e = stagingEnv();
  for (const url of ['https://next.freetwai.com/', 'https://freedom-platform-staging-next.example.workers.dev/', 'https://127.0.0.1/api/v1/health', 'https://staging-next.freetwai.com:8443/', 'https://evil.example/api/v1/health']) {
    const response = await h.fetch(url, e);
    assert.equal(response.status, 403, url);
    assert.equal(((await response.json()) as any).code, 'host_rejected');
  }
  const insecure = await h.fetch('http://staging-next.freetwai.com/guilds?x=1', e);
  assert.equal(insecure.status, 308);
  assert.equal(insecure.headers.get('location'), 'https://staging-next.freetwai.com/guilds?x=1');
  assert.equal((await h.fetch('http://staging-next.freetwai.com/api/v1/auth/login', e, { method: 'POST' })).status, 403);
  assert.equal(h.pools.length, 0);
  assert.deepEqual(e.ASSETS.seen, []);
});

test('client address headers are trusted only for an opted-in Cloudflare edge request', async () => {
  const probe = (trust: boolean) => {
    const app = new Hono(); app.get('/', c => c.text(cloudflareSourceNetwork(trust)(c)));
    return async (headers: Record<string, string>, cf?: object) => {
      const request = new Request('https://next.freetwai.com/', { headers });
      if (cf) Object.defineProperty(request, 'cf', { value: cf });
      return (await app.fetch(request)).text();
    };
  };
  const spoof = { 'CF-Connecting-IP': '192.0.2.10', 'X-Forwarded-For': '198.51.100.7', 'X-Real-IP': '198.51.100.8' };
  const untrusted = probe(false), trusted = probe(true);
  assert.equal(await untrusted(spoof, { colo: 'TPE' }), 'shared-server');
  assert.equal(await untrusted(spoof), 'shared-server');
  assert.equal(await trusted(spoof), 'shared-server', 'no request.cf: not an edge request');
  assert.equal(await trusted({ 'X-Forwarded-For': '198.51.100.7' }, { colo: 'TPE' }), 'shared-server');
  assert.equal(await trusted({ 'CF-Connecting-IP': 'not-an-ip' }, { colo: 'TPE' }), 'shared-server');
  assert.equal(await trusted(spoof, { colo: 'TPE' }), '192.0.2.10');
  assert.equal(await trusted({ 'CF-Connecting-IP': '2001:db8::1' }, { colo: 'TPE' }), '2001:db8::1');
  assert.equal(await trusted({ 'CF-Connecting-IP': '2001:db8:0:0:1::1' }, { colo: 'TPE' }), '2001:db8:0:0:1::1');
  assert.equal(await trusted({ 'CF-Connecting-IP': '2001:db8::ffff:2' }, { colo: 'TPE' }), '2001:db8::ffff:2');
  // Deployed local config cannot opt in at all.
  assert.throws(() => readWorkerConfig(env({ FREEDOM_TRUST_CF_CONNECTING_IP: 'true' })));
});

test('IPv6 rate-limit keys collapse to the /64 prefix and IPv4-mapped addresses keep their IPv4 budget', () => {
  assert.equal(rateLimitNetworkKey('192.0.2.10'), '192.0.2.10');
  assert.equal(rateLimitNetworkKey('::ffff:192.0.2.10'), '192.0.2.10');
  assert.equal(rateLimitNetworkKey('::FFFF:192.0.2.10'), '192.0.2.10');
  assert.equal(rateLimitNetworkKey('0:0:0:0:0:ffff:192.0.2.10'), '192.0.2.10');
  // The same mapped address in hex keeps the same IPv4 key; different IPv4s stay apart.
  assert.equal(rateLimitNetworkKey('::ffff:c000:20a'), '192.0.2.10');
  assert.equal(rateLimitNetworkKey('::ffff:c633:6407'), '198.51.100.7');
  // An embedded quad outside ::ffff:0:0/96 is just another host in that /64, not an IPv4 budget.
  assert.equal(rateLimitNetworkKey('2001:db8::ffff:192.0.2.10'), '2001:db8:0:0::/64');
  assert.equal(rateLimitNetworkKey('2001:db8::ffff:198.51.100.7'), '2001:db8:0:0::/64');
  assert.equal(rateLimitNetworkKey('2001:0DB8:0000:0001:aaaa:bbbb:cccc:dddd'), '2001:db8:0:1::/64');
  assert.equal(rateLimitNetworkKey('2001:db8:0:1::'), '2001:db8:0:1::/64');
  assert.equal(rateLimitNetworkKey('::1'), '0:0:0:0::/64');
  assert.equal(rateLimitNetworkKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(rateLimitNetworkKey('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
  assert.equal(rateLimitNetworkKey('2001:db8:1:2:ffff::'), '2001:db8:1:2::/64');
  assert.equal(rateLimitNetworkKey('2001:db8:1:3::1'), '2001:db8:1:3::/64');
});

test('concurrent requests with different bindings never share origin, community, release, keys or pools', async () => {
  const h = harness();
  const a = stagingEnv({ GITHUB_SOCIAL_TOKEN_KEY: Buffer.alloc(32, 1).toString('base64'), GITHUB_METRICS_TOKEN: 'github_pat_synthetic_staging_metrics' });
  const b = publicEnv({ GITHUB_SOCIAL_TOKEN_KEY: Buffer.alloc(32, 2).toString('base64') });
  const calls = Array.from({ length: 40 }, (_, i) => i % 2 === 0
    ? h.fetch('https://staging-next.freetwai.com/api/v1/' + (i % 4 ? 'site' : 'health'), a).then(r => ({ which: 'a', path: i % 4 ? 'site' : 'health', r }))
    : h.fetch('https://next.freetwai.com/api/v1/' + (i % 4 === 1 ? 'site' : 'health'), b).then(r => ({ which: 'b', path: i % 4 === 1 ? 'site' : 'health', r })));
  for (const { which, path, r } of await Promise.all(calls)) {
    assert.equal(r.status, 200);
    const data: any = await r.json();
    if (path === 'health') {
      assert.equal(data.release_sha, which === 'a' ? SHA_A : SHA_B);
      assert.equal(data.mode, which === 'a' ? 'staging' : 'public');
      assert.equal(data.runtime, 'cloudflare-workers');
      assert.ok(!JSON.stringify(data).includes('do-not-print'));
    } else {
      assert.equal(data.registration_enabled, which === 'b');
      assert.equal(data.public_mode, which === 'b');
    }
  }
  await h.settle();
  assert.equal(h.pools.length, 40);
  assert.ok(h.pools.every(p => p.state.ended === 1));
  // Each bindings object keeps its own runtime settings without using process.env.
  assert.equal(process.env.GITHUB_SOCIAL_TOKEN_KEY, undefined); assert.equal(process.env.GITHUB_METRICS_TOKEN, undefined);
  const ra = workerRuntime(a, readWorkerConfig(a)), rb = workerRuntime(b, readWorkerConfig(b));
  assert.equal(ra.githubTokenKey(), a.GITHUB_SOCIAL_TOKEN_KEY); assert.equal(rb.githubTokenKey(), b.GITHUB_SOCIAL_TOKEN_KEY);
  assert.equal(ra.githubMetricsToken(), 'github_pat_synthetic_staging_metrics'); assert.equal(rb.githubMetricsToken(), undefined);
  assert.equal(ra.registrationCommunityId(), undefined); assert.equal(rb.registrationCommunityId(), COMMUNITY);
  assert.deepEqual([...ra.allowedHosts], ['staging-next.freetwai.com']); assert.deepEqual([...rb.allowedHosts], ['next.freetwai.com']);
  assert.equal(ra.publicOrigin, 'https://staging-next.freetwai.com'); assert.equal(rb.publicOrigin, 'https://next.freetwai.com');
});

test('optional MEDIA is bound to its runtime and app storage cannot perform deletion', async () => {
  const calls: string[] = [];
  const bucket = (name: string): AssetR2Binding => ({
    head: async () => { calls.push(name); return null; },
    get: async () => null,
    put: async () => { throw new Error('unexpected native write'); },
    delete: async () => { throw new Error('delete must not reach native binding'); },
  }) as AssetR2Binding;
  const a = env({ MEDIA: bucket('a') }), b = env({ MEDIA: bucket('b') });
  const ra = workerRuntime(a, readWorkerConfig(a)), rb = workerRuntime(b, readWorkerConfig(b));
  a.MEDIA = bucket('replacement');
  const key = objectKey({ scopeId: randomUUID(), assetId: randomUUID(), representationId: randomUUID() });
  assert.ok(ra.avatarAssetStore && rb.avatarAssetStore);
  assert.deepEqual(await Promise.all([ra.avatarAssetStore.head(key), rb.avatarAssetStore.head(key)]), [null, null]);
  assert.deepEqual(calls, ['a', 'b']);
  await assert.rejects(ra.avatarAssetStore.delete(key), (error: unknown) =>
    error instanceof AssetStorageError && error.code === 'object_unavailable');
  const missing = env();
  assert.equal(workerRuntime(missing, readWorkerConfig(missing)).avatarAssetStore, undefined);
});

test('a failed optional MEDIA install serves once, then the recovered app is reused', async () => {
  const bindings = env(), stores: boolean[] = [], pending: Promise<unknown>[] = [];
  let fail = true;
  Object.defineProperty(bindings, 'MEDIA', { get() {
    if (fail) { fail = false; throw new Error('transient binding failure'); }
    return { get() {}, put() {}, head() {}, delete() {} };
  } });
  const handler = createWorkerHandler({
    createPool: () => fakePool() as unknown as Pool,
    createApp(...args) {
      stores.push(!!args[3].avatarAssetStore);
      return createPlatformApp(...args);
    },
  });
  for (let i = 0; i < 3; i++) {
    const response = await handler.fetch(new Request('http://127.0.0.1:8787/api/v1/health'), bindings, { waitUntil: work => pending.push(work) });
    assert.equal(response.status, 200);
  }
  await Promise.all(pending);
  assert.deepEqual(stores, [false, true]);
});

test('invalid optional MEDIA stays unavailable without affecting health or disclosing binding data', async () => {
  const invalid = { get put() { throw new Error('synthetic-private-storage-diagnostic'); } } as unknown as AssetR2Binding;
  const e = env({ MEDIA: invalid }), h = harness();
  assert.equal(workerRuntime(e, readWorkerConfig(e)).avatarAssetStore, undefined);
  const { result, logged } = await quietly(() => h.fetch('http://127.0.0.1:8787/api/v1/health', e));
  assert.equal(result.status, 200);
  assert.ok(!(await result.text()).includes('synthetic-private-storage-diagnostic'));
  assert.ok(logged.every(line => !line.includes('synthetic-private-storage-diagnostic')));
  await h.settle();
});

test('admin API fails closed with 503 when Access bindings are missing or invalid', async () => {
  const h = harness();
  for (const e of [publicEnv(), publicEnv({ FREEDOM_ADMIN_ACCESS_ISSUER: 'https://evil.example', FREEDOM_ADMIN_ACCESS_AUD: 'aud', FREEDOM_ADMIN_CSRF_SECRET: 'x'.repeat(32) }), publicEnv({ FREEDOM_ADMIN_ACCESS_ISSUER: 'https://team.cloudflareaccess.com', FREEDOM_ADMIN_ACCESS_AUD: 'aud', FREEDOM_ADMIN_CSRF_SECRET: 'short' })]) {
    const response = await h.fetch('https://next.freetwai.com/admin/api/bootstrap', e, { headers: { 'Cf-Access-Jwt-Assertion': 'forged' } });
    assert.equal(response.status, 503);
    assert.equal(((await response.json()) as any).code, 'admin_not_configured');
  }
  const configured = publicEnv({ FREEDOM_ADMIN_ACCESS_ISSUER: 'https://team.cloudflareaccess.com', FREEDOM_ADMIN_ACCESS_AUD: 'aud', FREEDOM_ADMIN_CSRF_SECRET: 'x'.repeat(32) });
  const missingToken = await h.fetch('https://next.freetwai.com/admin/api/bootstrap', configured);
  assert.equal(missingToken.status, 401);
  assert.equal(((await missingToken.json()) as any).code, 'admin_identity_required');
});

test('unknown machine paths return JSON 404 and never reach the browser shell', async () => {
  const h = harness(), e = env();
  for (const path of ['/api/unknown', '/api/v2/anything', '/client-api/v1/unknown', '/client-api/other', '/agent-api/v1/unknown', '/agent-api/x', '/development-agent/v1/unknown', '/development-agent/x']) {
    const response = await h.fetch('http://127.0.0.1:8787' + path, e);
    assert.ok(response.status >= 400 && response.status < 500, path + ' ' + response.status);
    assert.match(response.headers.get('content-type') ?? '', /application\/json/, path);
    assert.ok(!(await response.text()).includes(SHELL), path);
  }
  const api = await h.fetch('http://127.0.0.1:8787/api/unknown', e);
  assert.equal(api.status, 404); assert.equal(((await api.json()) as any).code, 'not_found');
  for (const path of ['/admin/api/unknown', '/admin/api', '/admin/api/v2/x', '/api', '/agent-api', '/client-api', '/development-agent']) {
    const response = await h.fetch('http://127.0.0.1:8787' + path, e);
    assert.ok(response.status >= 400 && response.status < 600, path + ' ' + response.status);
    assert.match(response.headers.get('content-type') ?? '', /application\/json/, path);
    assert.ok(!(await response.text()).includes(SHELL), path);
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const response = await h.fetch('http://127.0.0.1:8787/admin/api/unknown', e, { method, headers: { Origin: 'http://127.0.0.1:8787', 'Content-Type': 'application/json' }, body: '{}' });
    assert.match(response.headers.get('content-type') ?? '', /application\/json/, method);
  }
  assert.ok(e.ASSETS.seen.every(path => !/^\/(api|client-api|agent-api|admin\/api|development-agent)\//.test(path)), e.ASSETS.seen.join());
});

test('static files and navigation fallback come from ASSETS with platform security headers', async () => {
  const h = harness(), e = env();
  const file = await h.fetch('http://127.0.0.1:8787/assets/app.js', e);
  assert.equal(file.status, 200); assert.equal(await file.text(), 'console.log(1)');
  assert.equal(file.headers.get('cache-control'), 'no-store');
  assert.match(file.headers.get('content-type') ?? '', /javascript/);
  assert.match(file.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  for (const path of ['/', '/guilds', '/admin']) {
    const shell = await h.fetch('http://127.0.0.1:8787' + path, e);
    assert.equal(shell.status, 200, path); assert.equal(await shell.text(), SHELL);
    assert.equal(shell.headers.get('cache-control'), 'no-store, no-transform');
    assert.match(shell.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  }
  assert.match((await h.fetch('http://127.0.0.1:8787/admin', e)).headers.get('content-security-policy') ?? '', /github\.com\/organizations/);
  const post = await h.fetch('http://127.0.0.1:8787/guilds', e, { method: 'POST', headers: { Origin: 'http://127.0.0.1:8787', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(post.status, 404); assert.ok(!(await post.text()).includes(SHELL));
  const missingShell = harness();
  const bare = env({ ASSETS: { fetch: async () => new Response('missing', { status: 404 }) } as any });
  assert.equal((await missingShell.fetch('http://127.0.0.1:8787/guilds', bare)).status, 404);
});

test('tool origin read failure keeps the shell available and is cached briefly', async () => {
  const h = harness({ frameOriginsFail: true }), e = env();
  for (const path of ['/', '/play', '/play/']) {
    const shell = await h.fetch('http://127.0.0.1:8787' + path, e);
    assert.equal(shell.status, 200); assert.equal(await shell.text(), SHELL);
    assert.equal(shell.headers.get('content-security-policy')!.split('frame-src ')[1].split(';')[0],
      "'self' https://aisns.evitina.tw https://freetwai.github.io");
  }
  assert.equal(h.pools.flatMap(p => p.state.queries).filter(sql => sql.includes('FROM guild_tools')).length, 1);
  await h.settle();
});

test('embedded public text is the canonical source and is served without filesystem access', async () => {
  execFileSync(process.execPath, ['scripts/generate-runtime-text.mjs', '--check']);
  assert.equal(githubSocialCss, readFileSync('apps/portal-web/src/modules/GitHubSocial.css', 'utf8'));
  assert.equal(skillUploadSkillMarkdown, readFileSync('packages/skill-upload-client/SKILL.md', 'utf8'));
  assert.equal(skillUploadProtocolMarkdown, readFileSync('packages/skill-upload-client/protocol.md', 'utf8'));
  const h = harness(), e = env();
  const skill = await h.fetch('http://127.0.0.1:8787/development/skill-upload/SKILL.md', e);
  assert.equal(await skill.text(), authoredUploadText(skillUploadSkillMarkdown, 'http://127.0.0.1:8787')); assert.match(skill.headers.get('content-type') ?? '', /text\/markdown/);
  assert.equal(await (await h.fetch('http://127.0.0.1:8787/development/skill-upload/protocol.md', e)).text(), authoredUploadText(skillUploadProtocolMarkdown, 'http://127.0.0.1:8787'));
  assert.ok((await (await h.fetch('http://127.0.0.1:8787/development.css', e)).text()).endsWith(githubSocialCss));
});

const LIVE = 'https://freetwai.com';
/** Absolute links to the live site; the pinned intent.source_url attribution is the one allowed exception. */
const liveLinks = (text: string) => (text.match(/https:\/\/freetwai\.com[^\s"'<>)`，；。]*/g) ?? []).filter(url => !/^https:\/\/freetwai\.com\/development\/skills\/[a-z0-9-]+#collaboration-title$/.test(url));

test('candidate origin: canonical, og, share, guidance and upload examples point at the configured Worker origin', async () => {
  const h = harness({ emptyReads: true });
  for (const [e, origin] of [[publicEnv(), 'https://next.freetwai.com'], [stagingEnv(), 'https://staging-next.freetwai.com'], [env(), 'http://127.0.0.1:8787']] as const) {
    const get = async (path: string) => { const r = await h.fetch(origin + path, e); assert.equal(r.status, 200, path); return r.text(); };
    const skillPage = await get('/development/skills/video-autopilot?intro=1');
    assert.ok(skillPage.includes(`<link rel="canonical" href="${origin}/development/skills/video-autopilot">`), origin);
    assert.ok(skillPage.includes(`<meta property="og:url" content="${origin}/development/skills/video-autopilot?intro=1">`));
    assert.ok(skillPage.includes(`data-share-base="${origin}/development/skills/video-autopilot"`));
    assert.ok(skillPage.includes(`<meta property="og:image" content="${origin}/brand/skill-illustrations/`));
    const pageHtml = await get('/development/registration');
    assert.ok(pageHtml.includes(`<link rel="canonical" href="${origin}/development/registration">`));
    const pageSkill = await get('/development/registration/SKILL.md');
    assert.ok(pageSkill.includes(`完整頁面說明：${origin}/development/registration`) && pageSkill.includes(`開發地圖：${origin}/api/v1/development-map`));
    assert.ok((await get('/development/skills/video-autopilot/SKILL.md')).includes(`分支資料來源：${origin}/api/v1/development-map`));
    const upload = await get('/development/skill-upload');
    assert.ok(upload.includes(`<link rel="canonical" href="${origin}/development/skill-upload">`) && upload.includes(`npm install -g ${origin}/downloads/freedom-skill-client.tgz`));
    const skillMd = await get('/development/skill-upload/SKILL.md'), protocol = await get('/development/skill-upload/protocol.md');
    assert.ok(skillMd.includes(`init --origin ${origin} --key-stdin`));
    assert.ok(protocol.includes(`"submit_url": "${origin}/agent-api/v1/skill-submissions/`) && protocol.includes(`"review_url": "${origin}/#explore/resources"`));
    for (const [path, text] of Object.entries({ skillPage, pageHtml, pageSkill, upload, skillMd, protocol })) assert.deepEqual(liveLinks(text), [], `${origin} ${path}`);
  }
});

test('Node default keeps live-site links and serves the bundled upload text byte for byte', async () => {
  const node = createApp({ query: async () => ({ rows: [], rowCount: 0 }) } as any, 'http://127.0.0.1:4310');
  const get = async (path: string) => (await node.request('http://127.0.0.1:4310' + path)).text();
  assert.equal(await get('/development/skill-upload/SKILL.md'), skillUploadSkillMarkdown);
  assert.equal(await get('/development/skill-upload/protocol.md'), skillUploadProtocolMarkdown);
  assert.ok((await get('/development/skill-upload')).includes(`npm install -g ${LIVE}/downloads/freedom-skill-client.tgz`));
  assert.ok((await get('/development/registration')).includes(`<link rel="canonical" href="${LIVE}/development/registration">`));
  assert.ok((await get('/development/registration/SKILL.md')).includes(`開發地圖：${LIVE}/api/v1/development-map`));
  // Only the repository-authored upload text is rewritten, and only for another origin.
  assert.equal(authoredUploadText('see https://freetwai.com/x', LIVE), 'see https://freetwai.com/x');
  assert.equal(authoredUploadText('see https://freetwai.com/x', 'https://next.freetwai.com'), 'see https://next.freetwai.com/x');
});

test('request pool is ended after success, handler errors, readiness failures and failing cleanup', async () => {
  const ok = harness();
  await ok.fetch('http://127.0.0.1:8787/api/v1/health', env());
  const failing = harness({ fail: true });
  const { result: denied } = await quietly(() => failing.fetch('https://next.freetwai.com/api/v1/health', publicEnv()));
  assert.equal(denied.status, 503);
  const text = await denied.text(); assert.ok(!text.includes('do-not-print') && !text.includes('connection refused'));
  const throwing = harness();
  const { result: crashed } = await quietly(() => throwing.fetch('http://127.0.0.1:8787/api/v1/auth/login', env(), { method: 'POST', headers: { Origin: 'http://127.0.0.1:8787', 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@example.com', password: 'x' }) }));
  assert.equal(crashed.status, 500); assert.equal(((await crashed.json()) as any).code, 'internal_error');
  const endFails = harness({ endFails: true });
  const { logged } = await quietly(async () => { await endFails.fetch('http://127.0.0.1:8787/api/v1/health', env()); await endFails.settle(); });
  assert.ok(logged.includes('pool_end_failed'));
  for (const h of [ok, failing, throwing, endFails]) {
    await h.settle();
    assert.equal(h.pools.length, 1); assert.equal(h.pools[0].state.ended, 1);
  }
});

test('a throwing pool factory answers a sanitized 503 and schedules nothing', async () => {
  const pending: Promise<unknown>[] = [];
  const handler = createWorkerHandler({ createPool: () => { throw new Error('bad connection string ' + SECRET_DSN); } });
  const { result, logged } = await quietly(() => handler.fetch(new Request('https://next.freetwai.com/api/v1/health'), publicEnv(), { waitUntil: p => { pending.push(p); } }));
  assert.equal(result.status, 503); assert.equal(((await result.json()) as any).code, 'runtime_not_ready');
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.ok(logged.length > 0 && logged.every(line => !line.includes('do-not-print') && !line.includes('bad connection string')), logged.join());
  assert.equal(pending.length, 0);
});

test('default Worker scope uses the fail-closed image processor, not the Node sharp default', async () => {
  assert.equal(currentImageProcessor().name, 'node-sharp');
  const seen: string[] = [];
  await Promise.all([1, 2].map(() => workerScope(env(), async () => { await Promise.resolve(); seen.push(currentImageProcessor().name); return new Response(null); })));
  assert.deepEqual(seen, ['unavailable', 'unavailable']);
  assert.equal(currentImageProcessor().name, 'node-sharp');
});

test('startup readiness mirrors the Node public guard, isolates staging and caches only success', async () => {
  const cases: [Parameters<typeof fakePool>[0], WorkerEnv][] = [
    [{ rolsuper: true }, publicEnv()], [{ name: 'other_db' }, publicEnv()], [{ name: 'freedom_staging' }, publicEnv({ FREEDOM_DATABASE_NAME: 'freedom_staging' })],
    [{ community: false }, publicEnv()], [{ demo: true }, publicEnv()], [{}, publicEnv({ FREEDOM_REGISTRATION_COMMUNITY_ID: 'not-a-uuid' })],
    [{ rolsuper: true }, stagingEnv()], [{ name: 'freedom_local' }, stagingEnv({ FREEDOM_DATABASE_NAME: 'freedom_local' })], [{}, stagingEnv({ FREEDOM_DATABASE_NAME: undefined })],
    [{ community: false }, stagingEnv({ FREEDOM_REGISTRATION_COMMUNITY_ID: COMMUNITY })],
  ];
  for (const [facts, e] of cases) {
    const h = harness(facts);
    const { result, logged } = await quietly(() => h.fetch(e.APP_ORIGIN + '/', e));
    assert.equal(result.status, 503, JSON.stringify(facts));
    assert.ok(!(await result.text()).includes(SHELL));
    assert.ok(logged.every(line => !/freedom_candidate|other_db|do-not-print/.test(line)), logged.join());
    assert.deepEqual((e.ASSETS as ReturnType<typeof fakeAssets>).seen, []);
  }
  const h = harness(), e = publicEnv();
  assert.equal((await h.fetch('https://next.freetwai.com/', e)).status, 200);
  assert.equal((await h.fetch('https://next.freetwai.com/', e)).status, 200);
  // The first shell read adds the enabled-tool origins query; the next uses its resolved cache.
  assert.equal(h.pools[0].state.queries.length, 4); assert.equal(h.pools[1].state.queries.length, 0);
  // Failure is not cached: the next request checks again.
  const flaky = harness({ fail: true }), fe = publicEnv();
  await quietly(() => flaky.fetch('https://next.freetwai.com/', fe));
  await quietly(() => flaky.fetch('https://next.freetwai.com/', fe));
  assert.ok(flaky.pools.every(p => p.state.queries.length === 1));
  // The shared guard keeps the Node server's public messages.
  await assert.rejects(assertPublicDatabase(fakePool({ rolsuper: true }) as any, { registrationCommunityId: COMMUNITY, databaseName: 'freedom_candidate' }), /dedicated non-superuser database/);
  await assert.rejects(assertPublicDatabase(fakePool() as any, { databaseName: 'freedom_candidate' }), /explicit community ID/);
  await assertStagingDatabase(fakePool() as any, { databaseName: 'freedom_candidate' });
});

// Real PostgreSQL through the Worker handler, isolated schema, per-request pools.
const databaseUrl = process.env.TEST_DATABASE_URL ?? LOCAL_DATABASE_URL;
const schema = `fp_worker_test_${process.pid}_${Date.now()}`;
const admin = createPool(databaseUrl), setup = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 2 });
before(async () => { await admin.query(`CREATE SCHEMA ${schema}`); await migrate(setup); await seedLocal(setup); });
after(async () => { await setup.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });

test('real database: login, session and CSRF work across request-scoped pools; spoofed headers share one limit key', async () => {
  const pools: Pool[] = [];
  const handler = createWorkerHandler({ createPool: () => { const p = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 5 }); pools.push(p); return p; } });
  const pending: Promise<unknown>[] = [], ctx = { waitUntil: (p: Promise<unknown>) => { pending.push(p); } };
  const origin = 'http://127.0.0.1:8787', e = env();
  const call = (path: string, init: RequestInit = {}) => handler.fetch(new Request(origin + path, init), e, ctx);
  const login = await call('/api/v1/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.44', 'X-Forwarded-For': '198.51.100.44' }, body: JSON.stringify({ email: DEMO_USERS[0].email, password: DEMO_PASSWORD }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')!.split(';')[0], csrf = ((await login.json()) as any).csrf_token;
  const session = await call('/api/v1/session', { headers: { Cookie: cookie } });
  assert.equal(session.status, 200); assert.equal(((await session.json()) as any).user.email, DEMO_USERS[0].email);
  // Image mutations refuse with 503 in the Worker; nothing is stored and the session keeps working.
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#c4ff20' } }).png().toBuffer();
  const avatar = await call('/api/v1/me/avatar', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'X-CSRF-Token': csrf, 'Content-Type': 'image/png', 'If-Match': '"1"', 'Idempotency-Key': randomUUID() }, body: new Uint8Array(png) });
  assert.equal(avatar.status, 503); assert.equal(((await avatar.json()) as any).code, 'image_processing_unavailable');
  assert.equal((await setup.query('SELECT count(*)::int AS n FROM member_avatars WHERE image_bytes IS NOT NULL')).rows[0].n, 0);
  assert.equal((await call('/api/v1/session', { headers: { Cookie: cookie } })).status, 200);
  const forged = await call('/api/v1/auth/logout', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': 'wrong' }, body: '{}' });
  assert.equal(forged.status, 403);
  const logout = await call('/api/v1/auth/logout', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: '{}' });
  assert.equal(logout.status, 200);
  assert.equal((await call('/api/v1/session', { headers: { Cookie: cookie } })).status, 401);
  const buckets = (await setup.query('SELECT bucket FROM auth_rate_limits')).rows.map(row => row.bucket);
  assert.ok(buckets.includes(tokenHash('login-network/shared-server')));
  assert.ok(!buckets.includes(tokenHash('login-network/192.0.2.44')) && !buckets.includes(tokenHash('login-network/198.51.100.44')));
  await Promise.all(pending);
  assert.equal(pools.length, 7);
  assert.ok(pools.every(p => (p as any).ending === true && p.totalCount === 0));
});

test('real database: GitHub reads bypass the app pool and get independent provider queues', async t => {
  const origin = 'http://127.0.0.1:8787', bindings = env({ GITHUB_SOCIAL_TOKEN_KEY: Buffer.alloc(32, 1).toString('base64') });
  const sessions = t.mock.method(GitHubSocial.prototype, 'session');
  const queries = (pool: Pool) => {
    const query = t.mock.method(pool, 'query');
    return () => query.mock.calls.map(call => String(call.arguments[0]));
  };
  let facadeSql!: () => string[], requestSql!: () => string[], release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const admitted: string[] = [];
  const fetcher: typeof fetch = async url => {
    admitted.push(new URL(String(url)).pathname);
    await held;
    return new Response(null, { status: 204 });
  };
  const handler = createWorkerHandler({
    createPool() {
      const pool = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}` });
      requestSql = queries(pool);
      return pool;
    },
    createApp(pool, origin, mode, runtime, options) {
      facadeSql = queries(pool);
      return createPlatformApp(pool, origin, mode, runtime, { ...options, githubSocial: { fetcher } });
    },
  });
  const pending: Promise<unknown>[] = [], ctx = { waitUntil: (work: Promise<unknown>) => pending.push(work) };
  const call = (path: string, init?: RequestInit) => handler.fetch(new Request(origin + path, init), bindings, ctx);
  const login = await call('/api/v1/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: DEMO_USERS[1].email, password: DEMO_PASSWORD }) });
  assert.equal(login.status, 200);
  const headers = { Cookie: login.headers.get('set-cookie')!.split(';')[0] };
  const before = facadeSql().length;
  assert.equal((await call('/api/v1/site')).status, 200);
  assert.ok(facadeSql().length > before);
  const read = async () => {
    assert.equal((await call('/api/v1/me/github', { headers })).status, 200);
    assert.ok(requestSql().some(sql => sql.includes('github_social_apps')));
    assert.ok(!facadeSql().some(sql => sql.includes('github_social_apps')), 'GitHub SQL passed through the shared facade');
    // Observe the provider chosen by the real route, without making a live GitHub call.
    return (sessions.mock.calls.at(-1)!.this as GitHubSocial)['provider'];
  };
  const calls: Promise<boolean>[] = [];
  try {
    const a = await read();
    for (let i = 0; i < 5; i++) calls.push(a.starred('fixture/a', 'test'));
    assert.equal(admitted.length, 4);
    const b = await read();
    calls.push(b.starred('fixture/b', 'test'));
    assert.equal(admitted[4], '/user/starred/fixture/b');
  } finally {
    release();
    await Promise.all([...calls, ...pending]);
  }
});

test('real database: default Worker scope sends avatar uploads through this request\'s IMAGES binding', async () => {
  // Injected stand-in for env.IMAGES, rendered by real sharp in Node. It proves the default
  // scope consumes the request's binding; it says nothing about Cloudflare's own transforms.
  const calls: string[] = [];
  const read = async (stream: ReadableStream<Uint8Array>) => Buffer.from(await new Response(stream).arrayBuffer());
  const IMAGES = {
    async info(stream: ReadableStream<Uint8Array>) { calls.push('info'); const bytes = await read(stream), meta = await sharp(bytes).metadata(); return { format: `image/${meta.format}`, fileSize: bytes.length, width: meta.width, height: meta.height }; },
    input(stream: ReadableStream<Uint8Array>) {
      calls.push('input'); let size = { width: 0, height: 0 };
      const transformer = {
        transform(t: { width: number; height: number; fit: string }) { calls.push(`transform:${t.fit}:${t.width}x${t.height}`); size = t; return transformer; },
        async output(o: { format: string; quality: number }) {
          calls.push(`output:${o.format}`);
          const webp = await sharp(await read(stream)).resize(size.width, size.height, { fit: 'cover' }).webp({ quality: o.quality }).toBuffer();
          return { contentType: () => 'image/webp', image: () => new Blob([new Uint8Array(webp)]).stream() };
        },
      };
      return transformer;
    },
  };
  const pools: Pool[] = [];
  const handler = createWorkerHandler({ createPool: () => { const p = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 5 }); pools.push(p); return p; } });
  const pending: Promise<unknown>[] = [], ctx = { waitUntil: (p: Promise<unknown>) => { pending.push(p); } };
  const origin = 'http://127.0.0.1:8787', e = env({ IMAGES } as Partial<WorkerEnv>);
  const call = (path: string, init: RequestInit = {}) => handler.fetch(new Request(origin + path, init), e, ctx);
  const login = await call('/api/v1/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: DEMO_USERS[2].email, password: DEMO_PASSWORD }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')!.split(';')[0], csrf = ((await login.json()) as any).csrf_token;
  const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#c4ff20' } }).png().toBuffer();
  const avatar = await call('/api/v1/me/avatar', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'X-CSRF-Token': csrf, 'Content-Type': 'image/png', 'If-Match': '"1"', 'Idempotency-Key': randomUUID() }, body: new Uint8Array(png) });
  assert.equal(avatar.status, 200, await avatar.clone().text());
  assert.deepEqual(calls, ['info', 'input', 'transform:cover:256x256', 'output:image/webp']);
  const stored = (await setup.query('SELECT image_bytes FROM member_avatars WHERE user_id=$1', [DEMO_USERS[2].user_id])).rows[0].image_bytes as Buffer;
  const meta = await sharp(stored).metadata();
  assert.equal(meta.format, 'webp'); assert.equal(meta.width, 256); assert.equal(meta.height, 256);
  await Promise.all(pending); await Promise.all(pools.map(p => p.end().catch(() => undefined)));
});
test('Worker retains its injected query transport and awaits all after-response tasks before ending the pool',async()=>{
  const {createFixtureQueryTransport}=await import('../../modules/agent-commerce/payments/query-transport.js');
  const transport=createFixtureQueryTransport(async()=>{throw Error('must_not_call');},'local'),pool=fakePool(),pending:Promise<unknown>[]=[];
  let release!:()=>void;const unfinished=new Promise<void>(resolve=>{release=resolve;});
  const handler=createWorkerHandler({createPool:()=>pool as unknown as Pool,commerceQueryTransport:transport,createApp:((_pool,_origin,_environment,runtime)=>{
    const app=new Hono<import('../../apps/platform-api/src/module-context.js').PlatformEnv>();app.get('/background',c=>{
      assert.equal(runtime.commerceQueryTransport,transport);
      runtime.afterResponse!(async()=>{throw Error('private_query_material');});runtime.afterResponse!(async()=>{await unfinished;});return c.text('committed');
    });return app;
  }) as NonNullable<Parameters<typeof createWorkerHandler>[0]>['createApp']});
  const {logged}=await quietly(async()=>{
    const response=await handler.fetch(new Request('http://127.0.0.1:8787/background'),env(),{waitUntil:work=>{pending.push(work);}});
    assert.equal(response.status,200);assert.equal(await response.text(),'committed');await Promise.resolve();assert.equal(pool.state.ended,0);
    release();await Promise.all(pending);assert.equal(pool.state.ended,1);
  });
  assert(logged.includes('commerce_after_response_failed'));assert(!logged.some(line=>line.includes('private_query_material')));
});

test('Worker commerce email requires EMAIL and COMMERCE_JOURNAL before opening a pool and installs sender/journal/outbox only when enabled', async () => {
  const { commerceCheckoutQueryDeps } = await import('../../apps/platform-api/src/routes/hosted-checkout.js');
  const { commerceEmailOutbox } = await import('../../modules/agent-commerce/operations/notifications/outbox.js');
  const { createFixtureQueryTransport } = await import('../../modules/agent-commerce/payments/query-transport.js');
  const transport = createFixtureQueryTransport(async () => { throw new Error('unused'); }, 'local');

  const depsOff = commerceCheckoutQueryDeps({ transport, keyring: null, freedomEnv: 'local', emailEnabled: false });
  assert.equal('email' in depsOff, false);
  const depsDefault = commerceCheckoutQueryDeps({ transport, keyring: null, freedomEnv: 'local' });
  assert.equal('email' in depsDefault, false);
  const depsOn = commerceCheckoutQueryDeps({ transport, keyring: null, freedomEnv: 'local', emailEnabled: true });
  assert.equal(depsOn.email, commerceEmailOutbox);

  const EMAIL = { send: async () => { throw new Error('unexpected I/O'); } };
  const COMMERCE_JOURNAL = { put() { throw new Error('unexpected I/O'); }, get() { throw new Error('unexpected I/O'); } };
  for (const invalid of [
    env({ FREEDOM_COMMERCE_EMAIL_ENABLED: 'true', COMMERCE_JOURNAL } as any),
    env({ FREEDOM_COMMERCE_EMAIL_ENABLED: 'true', EMAIL } as any),
    env({ FREEDOM_COMMERCE_EMAIL_ENABLED: 'invalid', EMAIL, COMMERCE_JOURNAL } as any),
  ]) {
    const h = harness();
    const { result } = await quietly(() => h.fetch('http://127.0.0.1:8787/api/v1/health', invalid));
    assert.equal(result.status, 503);
    assert.equal(h.pools.length, 0);
  }
  const offEnv = env({ FREEDOM_COMMERCE_EMAIL_ENABLED: 'false', EMAIL, COMMERCE_JOURNAL } as any);
  const offRuntime = workerRuntime(offEnv, readWorkerConfig(offEnv));
  assert.equal(offRuntime.commerceEmailSender, undefined);
  assert.equal('email' in (offRuntime.commercePorts ?? {}), false);
  assert.equal(typeof offRuntime.commercePorts?.shipping?.quote, 'function');

  const onEnv = env({ FREEDOM_COMMERCE_EMAIL_ENABLED: 'true', EMAIL, COMMERCE_JOURNAL } as any);
  const onRuntime = workerRuntime(onEnv, readWorkerConfig(onEnv));
  assert.equal(typeof onRuntime.commerceEmailSender?.send, 'function');
  assert.equal(typeof onRuntime.commerceJournal?.append, 'function');
  assert.equal(onRuntime.commercePorts?.email, commerceEmailOutbox);
  assert.equal(typeof onRuntime.commercePorts?.shipping?.quote, 'function');

  // Scheduled passes readWorkerConfig(env).origin to commerceDueWork when valid, and on config error logs commerce_email_not_ready and omits only the email kind while payment kinds and commerceEmailSweep still run
  const { randomBytes } = await import('node:crypto');
  const dueDepsSeen: any[] = [];
  const sweepSeen: any[] = [];
  const schedPool = { query: leaseQuery, end: async () => {} } as unknown as Pool;
  const schedHandler = createWorkerHandler({
    createPool: () => schedPool,
    commerceApplyDeferred: async () => ({ applied: 0, failed: 0, skipped: 0 }),
    commerceSweep: async () => 0,
    commerceDueWork: async (_p, deps) => { dueDepsSeen.push(deps); return { claimed: 0, completed: 0, failed: 0, externalCalls: 0, released: 0, unknown: 0 }; },
    commerceEmailSweep: async (_p, opts) => { sweepSeen.push(opts); return { expired: 0, deleted: 0 }; },
    commerceFlushJournal: async () => ({ written: 0, failed: 0 }),
    syncGitHub: async () => ({ requests: 0, repositories: 0, items_upserted: 0, not_modified: 0, stop_reason: 'completed' }),
    authPrune: async () => ({ sessions: 0, login_attempts: 0, auth_rate_limits: 0, password_reset_tokens: 0 }),
  });
  const validSchedEnv = stagingEnv({
    APP_ORIGIN: 'https://staging-next.freetwai.com',
    FREEDOM_COMMERCE_EMAIL_ENABLED: 'true',
    EMAIL,
    COMMERCE_JOURNAL,
    FREEDOM_COMMERCE_PROVIDER_PROFILES: 'ecpay.aio.credit.v1',
    COMMERCE_CREDENTIAL_KEYS: 'test:' + randomBytes(32).toString('base64'),
  } as any);
  const pendingValid: Promise<unknown>[] = [];
  await schedHandler.scheduled({}, validSchedEnv, { waitUntil: p => { pendingValid.push(p); } });
  await Promise.all(pendingValid);
  assert.equal(dueDepsSeen.length, 1);
  assert.equal(dueDepsSeen[0].origin, 'https://staging-next.freetwai.com');
  assert.equal(dueDepsSeen[0].emailEnabled, true);
  assert.equal(typeof dueDepsSeen[0].emailSender?.send, 'function');
  assert.deepEqual(sweepSeen, [{ limit: 500 }]);

  // Config error in scheduled (invalid APP_ORIGIN): logs commerce_email_not_ready, omits email sender, still runs payment due work
  const badOriginEnv = {
    ...validSchedEnv,
    APP_ORIGIN: 'not a url',
  } as WorkerEnv;
  const pendingBad: Promise<unknown>[] = [];
  const { logged: badLogged } = await quietly(async () => {
    await schedHandler.scheduled({}, badOriginEnv, { waitUntil: p => { pendingBad.push(p); } });
    await Promise.all(pendingBad);
  });
  assert(badLogged.includes('commerce_email_not_ready'));
  assert.equal(dueDepsSeen.length, 2);
  assert.equal(dueDepsSeen[1].origin, undefined);
  assert.equal(dueDepsSeen[1].emailSender, undefined);
  assert.ok(dueDepsSeen[1].keyring);
});

test('variants flag is an exact default-OFF boolean requiring only guild launchpad, independent of media',()=>{
  for(const flag of [undefined,'false']){
    const configuration=env({FREEDOM_STORE_VARIANTS_ENABLED:flag});
    assert.equal(workerRuntime(configuration,readWorkerConfig(configuration)).storeVariantsEnabled,false);
  }
  for(const flag of ['TRUE','1',''])assert.throws(()=>readWorkerConfig(env({FREEDOM_STORE_VARIANTS_ENABLED:flag})),{name:'ReadinessError'});
  assert.throws(()=>readWorkerConfig(env({FREEDOM_STORE_VARIANTS_ENABLED:'true'})),{name:'ReadinessError'});
  const configuration=env({FREEDOM_STORE_VARIANTS_ENABLED:'true',FREEDOM_GUILD_LAUNCHPAD_ENABLED:'true'});
  const runtime=workerRuntime(configuration,readWorkerConfig(configuration));assert.equal(runtime.storeVariantsEnabled,true);
  assert.equal(runtime.storePhotoAssetStore,undefined);assert.equal(runtime.storePhotoUploadsEnabled===true,false);
});

test('order bell installation is default OFF, exact, checkout-dependent and shared by Node and Worker without external bindings',()=>{
  for(const value of [undefined,'false']){
    const raw=env({FREEDOM_COMMERCE_ORDER_NOTIFICATIONS_ENABLED:value});
    assert.equal(readCommerceOrderNotificationsEnabled(raw),false);
    assert.equal(workerRuntime(raw,readWorkerConfig(raw)).commerceOrderNotificationsEnabled,false);
    assert.equal(readNodeCommerceSettings(raw).checkoutEnabled,false);
  }
  for(const value of ['TRUE','1','',true,false]){
    const raw=env({FREEDOM_COMMERCE_ORDER_NOTIFICATIONS_ENABLED:value as string});
    assert.throws(()=>readWorkerConfig(raw),{name:'ReadinessError'});
    assert.throws(()=>readNodeCommerceSettings(raw),{name:'ReadinessError'});
  }
  assert.throws(()=>readWorkerConfig(env({FREEDOM_COMMERCE_ORDER_NOTIFICATIONS_ENABLED:'true'})),{name:'ReadinessError'});
  const raw=env({FREEDOM_COMMERCE_ORDER_NOTIFICATIONS_ENABLED:'true',FREEDOM_COMMERCE_CHECKOUT_ENABLED:'true',FREEDOM_COMMERCE_CONSOLE_ENABLED:'true',FREEDOM_GUILD_LAUNCHPAD_ENABLED:'true'});
  const config=readWorkerConfig(raw),runtime=workerRuntime(raw,config),settings=readNodeCommerceSettings(raw);
  assert.equal(runtime.commerceOrderNotificationsEnabled,true);assert.equal(commerceOrderNotificationsInstalled(runtime),true);
  assert.equal(readCommerceOrderNotificationsEnabled(raw),true);assert.deepEqual(readNodeCommerceSettings(raw),config.commerceSettings);
  assert.equal(runtime.commerceEmailSender,undefined);assert.equal(runtime.commerceJournal,undefined);assert.equal(runtime.storePhotoAssetStore,undefined);
  assert.equal(commerceOrderNotificationsInstalled({...runtime,commerceSettings:{...settings,checkoutEnabled:false}}),false);
  assert.equal(commerceOrderNotificationsInstalled({...runtime,commerceSettings:{...settings,quarantine:true}}),true);
  assert.equal(typeof hostedCheckoutOptions(config.origin,runtime,config.freedomEnv).orderNotifications?.emit,'function');
  assert.equal(hostedCheckoutOptions(config.origin,{...runtime,commerceSettings:{...settings,checkoutEnabled:false}},config.freedomEnv).orderNotifications,undefined);
  assert.equal(hostedCheckoutOptions(config.origin,{...runtime,commerceSettings:{...settings,quarantine:true}},config.freedomEnv).orderNotifications,undefined);
});

test('scheduled offline expiry receives the order-notice port only when both flags are ON and quarantine stops due work',async()=>{
  const seen:unknown[]=[];
  const handler=createWorkerHandler({
    createPool:()=>({query:leaseQuery,end:async()=>{}} as unknown as Pool),
    commerceApplyDeferred:async()=>({applied:0,failed:0,skipped:0}),commerceSweep:async()=>0,
    commerceDueWork:async(_pool,deps)=>{seen.push(deps.orderNotifications);return {claimed:0,completed:0,failed:0,externalCalls:0,released:0,unknown:0};},
    commerceEmailSweep:async()=>({expired:0,deleted:0}),
    syncGitHub:async()=>({requests:0,repositories:0,items_upserted:0,not_modified:0,stop_reason:'completed'}),
    authPrune:async()=>({sessions:0,login_attempts:0,auth_rate_limits:0,password_reset_tokens:0}),
  });
  const run=async(flag:'true'|'false',quarantine=false)=>{
    const raw=stagingEnv({FREEDOM_COMMERCE_ORDER_NOTIFICATIONS_ENABLED:flag,FREEDOM_COMMERCE_CHECKOUT_ENABLED:'true',FREEDOM_COMMERCE_CONSOLE_ENABLED:'true',
      FREEDOM_GUILD_LAUNCHPAD_ENABLED:'true',FREEDOM_COMMERCE_QUARANTINE:quarantine?'true':'false',
      EMAIL:{send:async()=>{assert.fail('order bells must never send email');}}});
    const pending:Promise<unknown>[]=[];await handler.scheduled({},raw,{waitUntil:p=>{pending.push(p);}});await Promise.all(pending);
  };
  await run('false');assert.equal(seen.length,1);assert.equal(seen[0],undefined);
  await run('true');assert.equal(typeof (seen[1] as {emit?:unknown}).emit,'function');
  await run('true',true);assert.equal(seen.length,2);
});

test('categories flag is an exact default-OFF boolean requiring only guild launchpad, independent of media',()=>{
  for(const flag of [undefined,'false']){
    const configuration=env({FREEDOM_STORE_CATEGORIES_ENABLED:flag});
    assert.equal(workerRuntime(configuration,readWorkerConfig(configuration)).storeCategoriesEnabled,false);
  }
  for(const flag of ['TRUE','1',''])assert.throws(()=>readWorkerConfig(env({FREEDOM_STORE_CATEGORIES_ENABLED:flag})),{name:'ReadinessError'});
  assert.throws(()=>readWorkerConfig(env({FREEDOM_STORE_CATEGORIES_ENABLED:'true'})),{name:'ReadinessError'});
  const configuration=env({FREEDOM_STORE_CATEGORIES_ENABLED:'true',FREEDOM_GUILD_LAUNCHPAD_ENABLED:'true'});
  const runtime=workerRuntime(configuration,readWorkerConfig(configuration));assert.equal(runtime.storeCategoriesEnabled,true);
  assert.equal(runtime.storePhotoAssetStore,undefined);assert.equal(runtime.storePhotoUploadsEnabled===true,false);
});

test('scheduled contact retention runs with checkout OFF and during quarantine without dispatching business due work',async()=>{
 let privacy=0,business=0;
 const handler=createWorkerHandler({createPool:()=>({query:leaseQuery,end:async()=>{}} as unknown as Pool),
  commerceRetention:async()=>{privacy++;return {claimed:1,completed:1,failed:0,externalCalls:0,released:0,unknown:0};},
  commerceDueWork:async()=>{business++;throw Error('business work must stay quarantined');},
  syncGitHub:async()=>({requests:0,repositories:0,items_upserted:0,not_modified:0,stop_reason:'completed'}),
  authPrune:async()=>({sessions:0,login_attempts:0,auth_rate_limits:0,password_reset_tokens:0})});
 const pending:Promise<unknown>[]=[];await handler.scheduled({},stagingEnv({FREEDOM_COMMERCE_CONTACT_RETENTION:'all',FREEDOM_COMMERCE_CHECKOUT_ENABLED:'false',FREEDOM_COMMERCE_QUARANTINE:'true'}),{waitUntil:p=>{pending.push(p);}});await Promise.all(pending);
 assert.equal(privacy,1);assert.equal(business,0);
});

test('Worker installs the restricted guild tool transport without a signing key',async()=>{
 const {workerGuildToolFetch}=await import('../../apps/platform-api/src/worker-guild-tool-fetch.js');
 const configuration=env(),runtime=workerRuntime(configuration,readWorkerConfig(configuration));
 assert.equal(runtime.guildToolFetch,workerGuildToolFetch);assert.equal(runtime.guildToolSigner,undefined);
 await assert.rejects(runtime.guildToolFetch!('https://other.example.test/'),/tool_destination_rejected/);
});

test('Worker startup installs the generated optional signer once and hides exchange for absent or malformed secrets',async()=>{
 const generated=execFileSync(process.execPath,['scripts/generate-guild-tool-signing-key.mjs'],{encoding:'utf8'});
 for(const secret of [undefined,generated,'invalid:'+generated]){
  const configuration=env({FREEDOM_GUILD_TOOL_SIGNING_KEY:secret}),signers:unknown[]=[],pending:Promise<unknown>[]=[];
  const handler=createWorkerHandler({createPool:()=>fakePool() as unknown as Pool,createApp:(...args)=>{
   signers.push(args[3]?.guildToolSigner);assert.equal(typeof args[3]?.guildToolFetch,'function');return createPlatformApp(...args);
  }});
  const {result:responses,logged}=await quietly(async()=>{
   const results:Response[]=[];
   for(let i=0;i<2;i++)results.push(await handler.fetch(new Request(configuration.APP_ORIGIN+'/.well-known/guild-tool-jwks.json'),configuration,{waitUntil:p=>pending.push(p)}));
   await Promise.all(pending);return results;
  });
  assert.equal(signers.length,1);
  assert.equal(signers[0],await installWorkerGuildToolSigner(configuration));
  assert.equal(responses[1].status,responses[0].status);
  assert.deepEqual([...responses[1].headers],[...responses[0].headers]);
  assert.equal(await responses[1].clone().text(),await responses[0].clone().text());
  if(secret===generated){
   assert.ok(signers[0]);assert.equal(responses[0].status,200);
   const body=await responses[0].json() as {keys:Record<string,unknown>[]};assert.equal(body.keys.length,1);
   assert.equal(body.keys[0].kid,JSON.parse(generated).kid);assert.equal(body.keys[0].d,undefined);assert.deepEqual(logged,[]);
  }else{
   assert.equal(signers[0],undefined);assert.equal(responses[0].status,503);
   assert.deepEqual(logged,secret===undefined?[]:['guild_tool_signing_key_invalid']);
  }
  for(const response of responses){const body=response.bodyUsed?'':await response.text();assert.ok(!body.includes(JSON.parse(generated).d));}
  assert.ok(!logged.join('\n').includes(JSON.parse(generated).d));
 }
});

test('default site fields match on Node and Worker even with no catalog cache available',async()=>{
  const {TESTER_FLAGS,TESTER_NON_FEATURE_SITE_FIELDS}=await import('../../modules/tester-map/areas.js');
  const {PUBLIC_BOOK_SUMMARY_SQL}=await import('../../modules/shares/repository-cache.js');
  const expected=['brand','community',...TESTER_NON_FEATURE_SITE_FIELDS,...Object.keys(TESTER_FLAGS)].sort();
  const origin='http://127.0.0.1:8787';
  const nodePool=fakePool(),workerPool=fakePool();
  const node=createApp(nodePool as unknown as Pool,origin);
  const worker=createWorkerHandler({createPool:()=>workerPool as unknown as Pool});
  const pending:Promise<unknown>[]=[];
  const url=origin+'/api/v1/site';
  for(const response of [await node.request(url+'?projection=flags'),await worker.fetch(new Request(url+'?projection=flags'),env(),{waitUntil:p=>pending.push(p)})]){
    assert.equal(response.status,200);
    assert.deepEqual(Object.keys(await response.json()).sort(),expected.filter(field=>field!=='community'));
  }
  for(const pool of [nodePool,workerPool])assert.equal(pool.state.queries.length,0);
  for(const response of [await node.request(url),await worker.fetch(new Request(url),env(),{waitUntil:p=>pending.push(p)})]){
    assert.equal(response.status,200);
    const site=await response.json() as Record<string,unknown>;
    assert.deepEqual(Object.keys(site).sort(),expected);
    for(const field of Object.keys(TESTER_FLAGS))assert.equal(typeof site[field],'boolean',field);
  }
  await Promise.all(pending);
  for(const pool of [nodePool,workerPool]){
    assert.equal(pool.state.queries.length,1);
    assert.ok(pool.state.queries[0]===PUBLIC_BOOK_SUMMARY_SQL);
  }
});

test('email code readiness requires exact switch, reset mail binding and canonical TOTP key',()=>{
  const ready={FREEDOM_EMAIL_CODE_LOGIN_ENABLED:'true',FREEDOM_PASSWORD_RESET_EMAIL_ENABLED:'true',
    TOTP_ENCRYPTION_KEY:Buffer.alloc(32).toString('base64'),EMAIL:{send:async()=>({messageId:'test'})}};
  for(const override of [{EMAIL:undefined},{EMAIL:{} as WorkerEnv['EMAIL']},{FREEDOM_PASSWORD_RESET_EMAIL_ENABLED:'false'},
    {TOTP_ENCRYPTION_KEY:undefined},{TOTP_ENCRYPTION_KEY:'invalid'}])
    assert.throws(()=>readWorkerConfig(env({...ready,...override})),{name:'ReadinessError',message:'email_code_login_unavailable'});
  for(const flag of ['TRUE','1',''])assert.throws(()=>readWorkerConfig(env({FREEDOM_EMAIL_CODE_LOGIN_ENABLED:flag})),{name:'ReadinessError'});
  for(const flag of ['true','false',undefined]){
    const bindings=env({...ready,FREEDOM_EMAIL_CODE_LOGIN_ENABLED:flag});
    const config=readWorkerConfig(bindings);
    assert.equal(Boolean(workerRuntime(bindings,config).emailCodeLogin),flag==='true');
    assert.ok(!JSON.stringify(config).includes(ready.TOTP_ENCRYPTION_KEY));
  }
});

test('shelf and detail reads match on Node and Worker with exactly the intended queries',async()=>{
  const {PUBLIC_BOOK_SUMMARY_SQL,PUBLIC_BOOK_CACHE_SQL}=await import('../../modules/shares/repository-cache.js');
  const origin='http://127.0.0.1:8787';
  const nodePool=fakePool({emptyReads:true}),workerPool=fakePool({emptyReads:true});
  const node=createApp(nodePool as unknown as Pool,origin);
  const worker=createWorkerHandler({createPool:()=>workerPool as unknown as Pool});
  for(const [path,status,count] of [['community/cards',200,0],['community/book-sources',200,1],
    ['skills/video-autopilot/detail',200,2],['skills/unknown/detail',404,0]] as const){
    const url=origin+'/api/v1/'+path,pending:Promise<unknown>[]=[];
    const response=await worker.fetch(new Request(url),env(),{waitUntil:p=>pending.push(p)});
    assert.equal(response.status,status);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.has('set-cookie'),false);
    assert.ok(await response.text()===await (await node.request(url)).text(),path);
    await Promise.all(pending);
    for(const pool of [nodePool,workerPool]){
      const queries=pool.state.queries.splice(0);
      assert.equal(queries.length,count,path);
      if(count===1)assert.equal(queries[0],PUBLIC_BOOK_SUMMARY_SQL);
      if(count===2){
        assert.ok(queries.includes(PUBLIC_BOOK_CACHE_SQL));
        assert.ok(queries.some(sql=>sql.includes('FROM skill_book_editorial')));
      }
    }
  }
});
