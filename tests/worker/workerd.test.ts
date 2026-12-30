// Runs the Wrangler dry-run bundle in local workerd (Miniflare) against a throwaway
// PostgreSQL database through the local Hyperdrive binding. Build first:
//   npm run worker:dry-run   (bundle from wrangler.jsonc into .wrangler/dry-run/local)
// FREEDOM_WORKERD_BUNDLE_DIR may point at another dry-run output directory.
import { workerBundle } from './worker-bundle.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { get, type IncomingHttpHeaders } from 'node:http';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { Pool } from 'pg';
import { createPool, LOCAL_DATABASE_URL } from '../../packages/db/index.js';
import { migrate } from '../../scripts/database.js';
import sharp from 'sharp';
import { seedLocal, DEMO_USERS, DEMO_PASSWORD, DEMO_COMMUNITY } from '../../packages/testing/seed.js';
import { tokenHash } from '../../modules/identity-membership/service.js';
import { trackedGitHubRepositories } from '../../modules/community/github-sync.js';
import { catalogMetricTargets } from '../../modules/github-social/service.js';
import { FREEDOM_PLATFORM_EVENTS_FEED } from '../../modules/development/page-github.js';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from '../../apps/platform-api/src/app.js';
import { serveBuildAssets } from '../../apps/platform-api/src/static-assets-node.js';

const bundleDir = resolve(process.env.FREEDOM_WORKERD_BUNDLE_DIR ?? '.wrangler/dry-run/local');
const assetsDir = resolve(`.wrangler/test-assets-${process.pid}`);
const serverUrl = new URL(process.env.TEST_DATABASE_URL ?? LOCAL_DATABASE_URL);
const database = `fp_workerd_${process.pid}_${Date.now()}`;
const databaseUrl = Object.assign(new URL(serverUrl), { pathname: '/' + database }).href;

// Required by Miniflare even when the database uses local trust auth.
const workerDatabase = new URL(databaseUrl);
workerDatabase.password ||= process.env.PGPASSWORD || 'synthetic-workerd-only';
const origin = 'http://127.0.0.1:8787';
const SHELL = '<!doctype html><title>workerd shell</title>';
// Same date as wrangler.jsonc: the newest the pinned workerd 1.20260921.1 supports.
const compatibilityDate = '2026-09-21';

const server = createPool(serverUrl.href);
let mf: Miniflare, db: Pool;
const closedClients: Promise<void>[] = [];
before(async () => {
  await mkdir(resolve(assetsDir, 'assets'), { recursive: true });
  await writeFile(resolve(assetsDir, 'index.html'), SHELL);
  await writeFile(resolve(assetsDir, 'assets/app.js'), 'console.log("asset")');
  for (const [path, body] of Object.entries({
    'assets/app-AbCdEf12.js': 'console.log("hashed")', 'assets/style-AbCd_f-2.css': 'body{color:red}',
    'assets/icon-AbCdEf12.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>', 'assets/font-AbCdEf12.woff2': 'synthetic font',
    'assets/skill-social.js': 'console.log("fixed")', 'outside-AbCdEf12.js': 'console.log("outside")',
    'assets/short-AbCd.js': 'console.log("short")', 'assets/page-AbCdEf12.html': SHELL,
  })) await writeFile(resolve(assetsDir, path), body);
  await server.query(`CREATE DATABASE ${database}`);
  db = new Pool({ connectionString: databaseUrl, max: 2 });
  // Pool.end() resolves after removing clients, before their sockets necessarily close.
  // Wait for actual client end events before DROP FORCE, so teardown cannot kill an idle closing client.
  db.on('connect', client => closedClients.push(new Promise<void>(resolve => client.once('end', resolve))));
  await migrate(db); await seedLocal(db);
  mf = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: 'freedom-platform-workerd-test', ...workerBundle(bundleDir),
    compatibilityDate, compatibilityFlags: ['nodejs_compat'],
    unsafeDirectSockets: [{ host: '127.0.0.1', port: 0 }],
    bindings: { FREEDOM_ENV: 'local', APP_ORIGIN: origin },
    hyperdrives: { HYPERDRIVE: workerDatabase.href },
    assets: { directory: assetsDir, binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true }, assetConfig: { html_handling: 'auto-trailing-slash', not_found_handling: 'none' } },
  }] }));
  await mf.ready;
});
after(async () => {
  // Each step runs even if workerd failed to start or an earlier step threw.
  await mf?.dispose().catch(() => undefined); await db?.end().catch(() => undefined); await Promise.all(closedClients);
  try { await server.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`); }
  finally { await server.end(); await rm(assetsDir, { recursive: true, force: true }); }
});
const call = (path: string, init?: RequestInit) => mf.dispatchFetch(origin + path, init as any) as unknown as Promise<Response>;

test('workerd runs the exact compatibility date and sharp alias from wrangler.jsonc', async () => {
  const config = await readFile('wrangler.jsonc', 'utf8');
  assert.match(config, new RegExp(`"compatibility_date": "${compatibilityDate}"`));
  assert.match(config, /"sharp": "\.\/packages\/shared\/sharp-unavailable\.ts"/);
  const bundle = await readFile(resolve(bundleDir, 'worker.js'), 'utf8');
  assert.ok(bundle.includes('// packages/shared/sharp-unavailable.ts'));
  assert.ok(!/node_modules\/sharp\/|@img\/sharp-/.test(bundle), 'native sharp must not be bundled');
});

test('bundle starts in workerd and answers health with runtime metadata only', async () => {
  const response = await call('/api/v1/health');
  assert.equal(response.status, 200);
  const data: any = await response.json();
  assert.equal(data.runtime, 'cloudflare-workers'); assert.equal(data.mode, 'local'); assert.equal(data.release_sha, null);
  assert.ok(!JSON.stringify(data).includes(database));
});

test('workerd: strict host, JSON 404 for machine paths, assets with security headers', async () => {
  const other = await mf.dispatchFetch('http://localhost:8787/api/v1/health');
  assert.equal(other.status, 403);
  for (const path of ['/api/unknown', '/api', '/client-api/other', '/agent-api/x', '/development-agent/x', '/admin/api/unknown', '/admin/api']) {
    const response = await call(path);
    assert.match(response.headers.get('content-type') ?? '', /application\/json/, path);
    assert.ok(!(await response.text()).includes(SHELL), path);
  }
  const asset = await call('/assets/app.js');
  assert.equal(asset.status, 200); assert.equal(await asset.text(), 'console.log("asset")');
  assert.equal(asset.headers.get('cache-control'), 'no-store');
  assert.match(asset.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  for (const path of ['/', '/guilds']) {
    const shell = await call(path);
    assert.equal(shell.status, 200, path); assert.equal(await shell.text(), SHELL);
    assert.equal(shell.headers.get('x-robots-tag'), null, path);
  }
  const highlights = await call('/highlights');
  assert.equal(highlights.status, 200);
  const highlightsHtml = await highlights.text();
  assert.equal(highlightsHtml.includes(SHELL), false);
  assert.match(highlightsHtml, /活動集錦/);
  assert.match(highlights.headers.get('content-type') ?? '', /text\/html/);
  const missing = await call('/highlights/not-a-uuid');
  assert.equal(missing.status, 404);
  assert.equal((await missing.text()).includes(SHELL), false);
  const unknown = await call('/highlights/00000000-0000-4000-8000-000000000099');
  assert.equal(unknown.status, 404);
  assert.match(await unknown.text(), /找不到這場活動/);
  const css = await call('/highlights.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') ?? '', /text\/css/);
  assert.match(await css.text(), /\.hl-grid/);
  assert.equal(asset.headers.get('x-robots-tag'), null);
});

// Miniflare's outer proxy can itself negotiate compression. Read the Worker's
// socket directly and decode the actual HTTP payload, bypassing fetch decoding.
test('workerd encodes both the HTML shell and rendered pages with no-transform', async () => {
  const socket = await mf.unsafeGetDirectURL('freedom-platform-workerd-test');
  function read(path: string, encoding: string, method = 'GET', tag?: string) {
    return new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      const headers = { Host: new URL(origin).host, 'Accept-Encoding': encoding, ...(tag && { 'If-None-Match': tag }) };
      get(new URL(path, socket), { method, headers }, res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
      }).on('error', reject);
    });
  }
  for (const path of ['/', '/guilds', '/development', '/services']) {
    const plain = await read(path, 'identity');
    assert.equal(plain.status, 200);
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(plain.headers.vary, 'Accept-Encoding');
    assert.equal(plain.headers['cache-control'], path === '/services' ? 'public, max-age=60, no-transform' : 'no-store, no-transform');
    if (path === '/' || path === '/guilds') {
      assert.equal(plain.body.toString(), SHELL);
      assert.match(plain.headers.etag!, /^W\/"[^"]+"$/);
    }
    for (const coding of ['br', 'gzip']) {
      const { headers, body } = await read(path, coding);
      assert.equal(headers['content-encoding'], coding);
      assert.equal(headers.vary, 'Accept-Encoding');
      assert.equal(headers.etag, plain.headers.etag);
      assert.equal(headers['cache-control'], plain.headers['cache-control']);
      assert.equal(headers['content-security-policy'], plain.headers['content-security-policy']);
      assert.ok((coding === 'br' ? brotliDecompressSync(body) : gunzipSync(body)).equals(plain.body));
      if (path === '/development') assert.ok(body.length < plain.body.length);
    }
    if (path !== '/' && path !== '/services') continue;
    // /services is rendered without an ETag. A stale condition must still return its public HTML.
    const tag = plain.headers.etag ?? '"stale"';
    for (const method of ['GET', 'HEAD']) {
      const response = await read(path, 'gzip', method, tag);
      assert.equal(response.status, path === '/' ? 304 : 200);
      assert.equal(response.headers.vary, 'Accept-Encoding');
      assert.equal(response.headers.etag, plain.headers.etag);
      assert.equal(response.headers['cache-control'], plain.headers['cache-control']);
      if (method === 'HEAD' || response.status === 304) assert.equal(response.body.length, 0);
      else assert.ok(gunzipSync(response.body).equals(plain.body));
    }
    const head = await read(path, 'br', 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.headers.vary, 'Accept-Encoding');
    assert.equal(head.headers.etag, plain.headers.etag);
    assert.equal(head.headers['content-encoding'], undefined);
    assert.equal(head.body.length, 0);
  }
});

test('workerd revalidates fixed ASSETS entries and bundled public files with bodyless 304s', async () => {
  for (const path of ['/assets/skill-social.js', '/development.css', '/development-share.js',
    '/highlights.css', '/share-page.css', '/public-revalidation.js']) {
    const file = await call(path);
    assert.equal(file.status, 200, path);
    assert.equal(file.headers.get('cache-control'), 'public, no-cache', path);
    const tag = file.headers.get('etag');
    assert.ok(tag, path);
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!path.startsWith('/assets/')) assert.equal(tag, `W/"${createHash('sha256').update(bytes).digest('hex')}"`, path);
    for (const method of ['GET', 'HEAD']) {
      const cached = await call(path, { method, headers: { 'If-None-Match': tag } });
      assert.equal(cached.status, 304, method + ' ' + path);
      assert.equal(cached.headers.get('cache-control'), 'public, no-cache', path);
      assert.equal(cached.headers.get('etag'), tag, path);
      assert.equal(await cached.text(), '', path);
    }
    const head = await call(path, { method: 'HEAD' });
    assert.equal(head.status, 200, path);
    assert.equal(head.headers.get('etag'), tag, path);
    assert.equal(head.headers.get('cache-control'), 'public, no-cache', path);
    assert.equal(await head.text(), '', path);
    const stale = await call(path, { headers: { 'If-None-Match': '"old"' } });
    assert.equal(stale.status, 200, path);
    assert.ok(Buffer.from(await stale.arrayBuffer()).equals(bytes), path);
  }
});

async function assertBuildAssetHeaders(fetch: (path: string, init?: RequestInit) => Promise<Response>, host: 'worker' | 'node') {
  const security = await fetch('/guilds');
  const homeSecurity = await fetch('/');
  const baseCsp = security.headers.get('content-security-policy') ?? '';
  assert.doesNotMatch(baseCsp, /(?:^|;)\s*frame-src(?:\s|;|$)/);
  assert.equal(homeSecurity.headers.get('content-security-policy'),
    baseCsp.replace("; base-uri", "; frame-src 'self' https://aisns.evitina.tw https://freetwai.github.io; base-uri"));
  const securityHeaders = ['content-security-policy', 'x-content-type-options', 'referrer-policy'];
  assert.equal(security.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(security.headers.get('referrer-policy'), 'no-referrer');
  assert.match(security.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  for (const method of ['GET', 'HEAD']) {
    for (const path of ['/assets/app-AbCdEf12.js', '/assets/style-AbCd_f-2.css', '/assets/icon-AbCdEf12.svg', '/assets/font-AbCdEf12.woff2']) {
      const response = await fetch(path, { method });
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable', path);
      for (const name of securityHeaders) assert.equal(response.headers.get(name), security.headers.get(name), `${path}: ${name}`);
      if (method === 'HEAD') assert.equal(await response.text(), '');
    }
    for (const path of ['/', '/guilds', '/rules', '/privacy', '/assets/skill-social.js', '/outside-AbCdEf12.js', '/assets/short-AbCd.js', '/assets/page-AbCdEf12.html', '/assets/x-AbCdEf12.js', '/api/unknown', '/api/v1/health']) {
      const response = await fetch(path, { method });
      if ((path === '/rules' || path === '/privacy') && method === 'GET') assert.match(await response.text(), /<time datetime=/);
      const html = ['/', '/guilds', '/rules', '/privacy', '/assets/page-AbCdEf12.html', '/assets/x-AbCdEf12.js'].includes(path);
      const fixed = path === '/assets/skill-social.js' || path === '/outside-AbCdEf12.js';
      const workerPolicy = html ? 'no-store, no-transform' : fixed ? 'public, no-cache' : 'no-store';
      assert.equal(response.headers.get('cache-control'), host === 'worker' ? workerPolicy : 'no-store', path);
      for (const name of securityHeaders) assert.equal(response.headers.get(name),
        (path === '/' ? homeSecurity : security).headers.get(name), `${path}: ${name}`);
      if (path === '/assets/x-AbCdEf12.js' && method === 'GET') assert.equal(await response.text(), SHELL, 'missing ASSETS 404 must fall through to the uncached shell');
    }
  }
}

test('workerd caches successful files and keeps missing files and the shell uncached', async () => {
  await assertBuildAssetHeaders(call, 'worker');
  const services = await call('/services');
  assert.equal(services.status, 200);
  assert.match(services.headers.get('content-type') ?? '', /^text\/html/);
  assert.equal(services.headers.get('cache-control'), 'public, max-age=60, no-transform');
  await services.arrayBuffer();
});

test('Node static assets have the same immutable policy and preserve platform security headers', async () => {
  const app = createApp(db, origin, 'local');
  app.use('/*', serveBuildAssets(assetsDir));
  app.get('*', serveStatic({ path: resolve(assetsDir, 'index.html') }));
  await assertBuildAssetHeaders(async (path, init) => app.request(origin + path, init), 'node');
});

test('Node and workerd serve identical journal previews before the asset shell', async () => {
  const node = createApp(db, origin, 'local');
  const snapshot = {
    journals: [{ date: '2026-10-22', title: 'A & B', excerpt: 'word '.repeat(40), blocks: [] }],
    people: [{ slug: 'demo', display_name: '測試夥伴' }],
  };
  await db.query(`WITH published AS (
    INSERT INTO community_journal_submissions(submission_id,community_id,owner_ref,idempotency_key,source_revision,payload_sha256,payload,status)
    SELECT gen_random_uuid(),community_id,user_id,'preview','test','test',$1,'published' FROM users WHERE email=$2
    RETURNING community_id,owner_ref,submission_id)
    INSERT INTO community_journal_publisher(community_id,owner_ref,published_submission_id)
    SELECT community_id,owner_ref,submission_id FROM published`, [snapshot, DEMO_USERS[0].email]);
  for (const path of ['/journal', '/journal/entries/2026-10-22', '/journal/people', '/journal/people/demo',
    '/journal/claude', '/journal/codex', '/journal/entries/2099-04-01', '/journal/people/unknown']) {
    for (const method of ['GET', 'HEAD']) {
      const local = await node.request(origin + path, { method });
      const worker = await call(path, { method });
      assert.equal(local.status, 200, path);
      assert.equal(worker.status, local.status, path);
      assert.equal(local.headers.get('cache-control'), 'no-store');
      assert.equal(worker.headers.get('cache-control'), 'no-store, no-transform');
      for (const name of ['content-security-policy', 'x-robots-tag']) assert.equal(worker.headers.get(name), local.headers.get(name));
      const html = await worker.text();
      assert.equal(html, await local.text(), path);
      if (method === 'HEAD') assert.equal(html, '');
      else {
        assert.ok(html.includes(`<meta property="og:url" content="${origin}${path}">`));
        if (path.endsWith('2026-10-22')) assert.match(html, /<title>A &amp; B<\/title>/);
        if (path.endsWith('/demo')) assert.match(html, /<title>測試夥伴/);
      }
    }
  }
});

test('workerd marks only the member-card page noindex', async () => {
  const token = 'a'.repeat(43);
  for (const path of [`/member-cards/${token}`, `/member-cards/${token}/`]) {
    const page = await call(path);
    assert.equal(page.status, 200, path);
    assert.equal(await page.text(), SHELL, path);
    assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow', path);
  }
  assert.equal((await call('/member-cards/short')).headers.get('x-robots-tag'), null);
  assert.equal((await call(`/member-cards/${token}/extra`)).headers.get('x-robots-tag'), null);
});

test('workerd: embedded Markdown and CSS match their canonical sources', async () => {
  // Authored upload guidance is served with this Worker's origin instead of the live site.
  const live = (text: string) => text.replaceAll('https://freetwai.com', origin);
  assert.equal(await (await call('/development/skill-upload/SKILL.md')).text(), live(await readFile('packages/skill-upload-client/SKILL.md', 'utf8')));
  assert.equal(await (await call('/development/skill-upload/protocol.md')).text(), live(await readFile('packages/skill-upload-client/protocol.md', 'utf8')));
  const page = await (await call('/development/skills/video-autopilot')).text();
  assert.ok(page.includes(`<link rel="canonical" href="${origin}/development/skills/video-autopilot">`) && page.includes(`data-share-base="${origin}/`));
  assert.ok(!/https:\/\/freetwai\.com(?!\/development\/skills\/[a-z0-9-]+#collaboration-title)/.test(page));
  assert.ok((await (await call('/development.css')).text()).endsWith(await readFile('apps/portal-web/src/modules/GitHubSocial.css', 'utf8')));
});

test('workerd: pg over local Hyperdrive reads data and spoofed client headers share one rate-limit key', async () => {
  const published = await call('/api/v1/skill-submissions/published');
  assert.equal(published.status, 200); assert.deepEqual(((await published.json()) as any).items, []);
  const login = await call('/api/v1/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.77', 'X-Forwarded-For': '198.51.100.77' }, body: JSON.stringify({ email: DEMO_USERS[0].email, password: 'wrong-password-' + randomUUID() }) });
  assert.equal(login.status, 401);
  const buckets = (await db.query('SELECT bucket FROM auth_rate_limits')).rows.map(row => row.bucket);
  assert.ok(buckets.includes(tokenHash('login-network/shared-server')));
  assert.ok(!buckets.includes(tokenHash('login-network/192.0.2.77')) && !buckets.includes(tokenHash('login-network/198.51.100.77')));
});

// #1218: exercise the real bundle/Hyperdrive fixture above, rather than a second
// Miniflare instance without a database. Health and asset dispatch are covered above.
async function assertAgentProblem(response: Response, status: number, code: string) {
  assert.equal(response.status, status, await response.clone().text());
  assert.match(response.headers.get('content-type') ?? '', /application\/json/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const problem = await response.json() as { type: string; status: number; code: string };
  assert.equal(problem.type, 'about:blank');
  assert.equal(problem.status, status);
  assert.equal(problem.code, code);
}

test('workerd: agent routes reject missing, malformed and unknown bearer credentials', async () => {
  const before = (await db.query('SELECT count(*)::int AS n FROM skill_submissions')).rows[0].n;
  for (const [path, prefix, code] of [
    ['/agent-api/v1/skill-submissions', 'fpk_', 'upload_key_invalid'],
    [`/agent-api/v1/skill-submissions/${randomUUID()}`, 'fpg_', 'upload_grant_invalid'],
  ]) {
    // The correctly shaped unknown credential reaches the PostgreSQL lookup;
    // a random UUID bearer alone only exercises the syntax guard.
    for (const authorization of [undefined, 'Bearer malformed', `Bearer ${prefix}${'A'.repeat(43)}`]) {
      const response = await call(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
        body: '{}',
      });
      await assertAgentProblem(response, 401, code);
    }
    await assertAgentProblem(await call(path), 405, 'agent_method_not_allowed');
  }
  assert.equal((await db.query('SELECT count(*)::int AS n FROM skill_submissions')).rows[0].n, before);
});

test('signed-in members see the same policy documents as guests on both hosts', async () => {
  const login = await call('/api/v1/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: DEMO_USERS[0].email, password: DEMO_PASSWORD }) });
  assert.equal(login.status, 200);
  const headers = { Cookie: login.headers.get('set-cookie')!.split(';')[0] };
  const node = createApp(db, origin, 'local');
  for (const path of ['/rules', '/privacy']) {
    const guest = await (await call(path)).text();
    for (const response of [await call(path, {headers}), await node.request(origin + path, {headers})]) {
      assert.equal(response.status, 200);
      assert.equal(response.headers.has('set-cookie'), false);
      assert.ok(await response.text() === guest);
    }
  }
});

test('workerd: a member-issued bearer key creates a private draft without a cookie', async () => {
  const login = await call('/api/v1/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: DEMO_USERS[0].email, password: DEMO_PASSWORD }) });
  assert.equal(login.status, 200, await login.clone().text());
  const session = await login.json() as { csrf_token: string };
  const memberHeaders = { Origin: origin, Cookie: login.headers.get('set-cookie')!.split(';')[0],
    'Content-Type': 'application/json', 'X-CSRF-Token': session.csrf_token, 'Idempotency-Key': randomUUID() };
  const issued = await call('/api/v1/me/skill-upload-keys', { method: 'POST', headers: memberHeaders, body: JSON.stringify({ label: 'workerd routing fixture' }) });
  assert.equal(issued.status, 201, await issued.clone().text());
  const key = await issued.json() as { token: string; key: { key_id: string } };
  assert.match(key.token, /^fpk_[A-Za-z0-9_-]{43}$/);
  const create = () => call('/agent-api/v1/skill-submissions', { method: 'POST',
    headers: { Authorization: `Bearer ${key.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, body: '{}' });
  const created = await create();
  assert.equal(created.status, 201, await created.clone().text());
  assert.equal(created.headers.get('cache-control'), 'no-store');
  const draft = await created.json() as { submission: { submission_id: string; status: string }; upload_grant: { token: string; submit_url: string } };
  assert.equal(draft.submission.status, 'awaiting_upload');
  assert.match(draft.upload_grant.token, /^fpg_[A-Za-z0-9_-]{43}$/);
  assert.equal(draft.upload_grant.submit_url, `${origin}/agent-api/v1/skill-submissions/${draft.submission.submission_id}`);
  assert.deepEqual((await db.query('SELECT owner_ref, status, grant_hash FROM skill_submissions WHERE submission_id=$1', [draft.submission.submission_id])).rows,
    [{ owner_ref: DEMO_USERS[0].user_id, status: 'awaiting_upload', grant_hash: tokenHash(draft.upload_grant.token) }]);
  const revoked = await call(`/api/v1/me/skill-upload-keys/${key.key.key_id}/revoke`, { method: 'POST',
    headers: { ...memberHeaders, 'Idempotency-Key': randomUUID() }, body: '{}' });
  assert.equal(revoked.status, 200, await revoked.clone().text());
  const count = (await db.query('SELECT count(*)::int AS n FROM skill_submissions')).rows[0].n;
  await assertAgentProblem(await create(), 401, 'upload_key_invalid');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM skill_submissions')).rows[0].n, count);
});

test('workerd: agent network limit rejects request 121 before credential and body validation', async () => {
  const bucket = tokenHash('skill-agent-network/shared-server');
  // Reset only this suite-owned database's bucket at the case boundary. Requests
  // below consume the real production quota; no pre-seeded exhausted counter.
  await db.query('DELETE FROM auth_rate_limits WHERE bucket=$1', [bucket]);
  const path = `/agent-api/v1/skill-submissions/${randomUUID()}`;
  const before = (await db.query('SELECT count(*)::int AS n FROM skill_submissions')).rows[0].n;
  const send = (attempt: number) => call(path, { method: 'POST', headers: {
    Authorization: 'Bearer malformed', 'Content-Type': 'application/json',
    'CF-Connecting-IP': `192.0.2.${attempt}`, 'X-Forwarded-For': `198.51.100.${attempt}`,
  }, body: '{' });
  try {
    for (let attempt = 1; attempt <= 120; attempt++) {
      await assertAgentProblem(await send(attempt), 401, 'upload_grant_invalid');
    }
    assert.deepEqual((await db.query('SELECT attempts FROM auth_rate_limits WHERE bucket=$1', [bucket])).rows, [{ attempts: 120 }]);
    await assertAgentProblem(await send(121), 429, 'auth_rate_limited');
    await assertAgentProblem(await send(122), 429, 'auth_rate_limited');
    assert.deepEqual((await db.query('SELECT attempts FROM auth_rate_limits WHERE bucket=$1', [bucket])).rows, [{ attempts: 120 }]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM skill_submissions')).rows[0].n, before);
  } finally {
    await db.query('DELETE FROM auth_rate_limits WHERE bucket=$1', [bucket]);
  }
});

test('workerd: Node-seeded scrypt login, session, CSRF, image 503, logout and immediate revocation', async () => {
  const login = await call('/api/v1/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: DEMO_USERS[1].email, password: DEMO_PASSWORD }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')!.split(';')[0], body: any = await login.json();
  assert.equal(body.user.email, DEMO_USERS[1].email);
  const session = await call('/api/v1/session', { headers: { Cookie: cookie } });
  assert.equal(session.status, 200); assert.equal(((await session.json()) as any).user.email, DEMO_USERS[1].email);
  const noCsrf = await call('/api/v1/auth/logout', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(noCsrf.status, 403); assert.equal(((await noCsrf.json()) as any).code, 'csrf_rejected');
  const crossSite = await call('/api/v1/auth/logout', { method: 'POST', headers: { Origin: 'https://evil.example', Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': body.csrf_token }, body: '{}' });
  assert.equal(crossSite.status, 403); assert.equal(((await crossSite.json()) as any).code, 'origin_rejected');
  // No Worker decoder is wired: the upload is refused, nothing is stored, the session survives.
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#3044ff' } }).png().toBuffer();
  const avatar = await call('/api/v1/me/avatar', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'X-CSRF-Token': body.csrf_token, 'Content-Type': 'image/png', 'If-Match': '"1"', 'Idempotency-Key': randomUUID() }, body: new Uint8Array(png) });
  assert.equal(avatar.status, 503); assert.equal(((await avatar.json()) as any).code, 'image_processing_unavailable');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM member_avatars WHERE image_bytes IS NOT NULL')).rows[0].n, 0);
  assert.equal((await call('/api/v1/session', { headers: { Cookie: cookie } })).status, 200);
  const logout = await call('/api/v1/auth/logout', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': body.csrf_token }, body: '{}' });
  assert.equal(logout.status, 200);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM sessions WHERE token_hash=$1 AND revoked_at IS NOT NULL', [tokenHash(decodeURIComponent(cookie.split('=')[1]))])).rows[0].n, 1);
  const after = await call('/api/v1/session', { headers: { Cookie: cookie } });
  assert.equal(after.status, 401);
  const replay = await call('/api/v1/auth/logout', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': body.csrf_token }, body: '{}' });
  assert.equal(replay.status, 401);
});

test('workerd: with a local IMAGES binding the default scope stores a re-encoded avatar (low-fidelity mock)', async () => {
  // Wrangler/Miniflare's local Images binding renders with sharp in Node. This proves the
  // bundle's default scope uses env.IMAGES inside workerd; it is not Cloudflare Images evidence.
  const withImages = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: 'freedom-platform-workerd-images', ...workerBundle(bundleDir),
    compatibilityDate, compatibilityFlags: ['nodejs_compat'],
    bindings: { FREEDOM_ENV: 'local', APP_ORIGIN: origin },
    hyperdrives: { HYPERDRIVE: workerDatabase.href }, images: { binding: 'IMAGES' },
    assets: { directory: assetsDir, binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true }, assetConfig: { html_handling: 'auto-trailing-slash', not_found_handling: 'none' } },
  }] } as any));
  try {
    const send = (path: string, init?: RequestInit) => withImages.dispatchFetch(origin + path, init as any) as unknown as Promise<Response>;
    const login = await send('/api/v1/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: DEMO_USERS[2].email, password: DEMO_PASSWORD }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0], csrf = ((await login.json()) as any).csrf_token;
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#c4ff20' } }).png().toBuffer();
    const avatar = await send('/api/v1/me/avatar', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'X-CSRF-Token': csrf, 'Content-Type': 'image/png', 'If-Match': '"1"', 'Idempotency-Key': randomUUID() }, body: new Uint8Array(png) });
    assert.equal(avatar.status, 200, await avatar.clone().text());
    const stored = (await db.query('SELECT image_bytes FROM member_avatars WHERE user_id=$1', [DEMO_USERS[2].user_id])).rows[0].image_bytes as Buffer;
    const meta = await sharp(stored).metadata();
    assert.equal(meta.format, 'webp'); assert.equal(meta.width, 256); assert.equal(meta.height, 256);
    assert.ok(!stored.equals(png));
  } finally { await withImages.dispose(); }
});

test('workerd: skill-book metrics are read from PostgreSQL and do not call GitHub', async () => {
  // Page views no longer fetch. The cron owns refresh; provider unit tests still
  // cover an unbound fetch so workerd does not hit "Illegal invocation".
  await db.query(`INSERT INTO github_repository_metrics(repository_key, snapshot, checked_at, retry_after, last_error)
    VALUES ('hao0321/video-autopilot-kit', $1::jsonb, now(), now() + interval '1 hour', NULL)
    ON CONFLICT (repository_key) DO UPDATE SET snapshot = EXCLUDED.snapshot, checked_at = now(), retry_after = now() + interval '1 hour', last_error = NULL`,
  [JSON.stringify({ stargazers_count: 42, forks_count: 7, open_issues_count: 3, subscribers_count: 5, pushed_at: '2026-09-20T12:00:00Z', language: 'TypeScript', archived: false })]);
  const calls: string[] = [];
  const withGitHub = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: 'freedom-platform-workerd-github', ...workerBundle(bundleDir),
    compatibilityDate, compatibilityFlags: ['nodejs_compat'],
    bindings: { FREEDOM_ENV: 'local', APP_ORIGIN: origin, GITHUB_METRICS_TOKEN: 'github_pat_workerd_synthetic' },
    hyperdrives: { HYPERDRIVE: workerDatabase.href },
    assets: { directory: assetsDir, binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true }, assetConfig: { html_handling: 'auto-trailing-slash', not_found_handling: 'none' } },
    outboundService: async (request: Request) => {
      const url = new URL(request.url);
      calls.push(`${request.method} ${url.host}${url.pathname}`);
      return new Response(null, { status: 404 });
    },
  }] } as any));
  try {
    const response = await withGitHub.dispatchFetch(origin + '/api/v1/github/books/video-autopilot/metrics') as unknown as Response;
    assert.equal(response.status, 200);
    const data: any = await response.json();
    assert.equal(data.error, null); assert.equal(data.stale, false); assert.ok(data.checked_at);
    assert.equal(data.stargazers_count, 42); assert.equal(data.forks_count, 7);
    assert.deepEqual(calls, []);
    const row = (await db.query(`SELECT last_error, snapshot->>'stargazers_count' AS stars FROM github_repository_metrics WHERE repository_key='hao0321/video-autopilot-kit'`)).rows[0];
    assert.equal(row.last_error, null); assert.equal(row.stars, '42');
  } finally { await withGitHub.dispose(); }
});

test('workerd scheduled sync refreshes book metrics through native fetch', async () => {
  // github-sync-scheduled.test.ts replaces syncGitHub, so it never calls fetch.
  // This harness already runs the dry-run bundle in workerd and can stub outbound fetch.
  const targets = catalogMetricTargets();
  assert.ok(targets.length >= 5);
  const due = targets.slice(0, 5);
  const tracked = await trackedGitHubRepositories(db);
  const far = new Date('2099-01-01T00:00:00Z');
  await db.query(`INSERT INTO github_feed_state(feed_name, next_sync_at, last_error) VALUES ($1, $2, NULL)
    ON CONFLICT (feed_name) DO UPDATE SET next_sync_at = EXCLUDED.next_sync_at, last_error = NULL`, [FREEDOM_PLATFORM_EVENTS_FEED, far]);
  await db.query(`INSERT INTO github_sync_repositories(repository_key, repository, next_sync_at)
    SELECT key, name, $1 FROM unnest($2::text[], $3::text[]) AS t(key, name)
    ON CONFLICT (repository_key) DO UPDATE SET next_sync_at = EXCLUDED.next_sync_at`,
  [far, tracked.map(item => item.key), tracked.map(item => item.name)]);
  await db.query('DELETE FROM github_sync_backoff');
  await db.query('DELETE FROM github_repository_metrics');
  const calls: {method: string; url: string; authorization: string | null; agent: string | null}[] = [];
  const body = {stargazers_count: 17, forks_count: 1, open_issues_count: 2, subscribers_count: 3, pushed_at: '2026-09-23T00:00:00Z', language: 'TypeScript', archived: false, private: false};
  const withSync = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: 'freedom-platform-workerd-sync-metrics', ...workerBundle(bundleDir),
    compatibilityDate, compatibilityFlags: ['nodejs_compat'],
    bindings: { FREEDOM_ENV: 'local', APP_ORIGIN: origin, GITHUB_METRICS_TOKEN: 'synthetic-metrics-token' },
    hyperdrives: { HYPERDRIVE: workerDatabase.href },
    assets: { directory: assetsDir, binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true }, assetConfig: { html_handling: 'auto-trailing-slash', not_found_handling: 'none' } },
    outboundService: async (request: Request) => {
      const url = new URL(request.url);
      calls.push({method: request.method, url: `${url.host}${url.pathname}`, authorization: request.headers.get('authorization'), agent: request.headers.get('user-agent')});
      if (request.method === 'GET' && url.host === 'api.github.com' && /^\/repos\/[^/]+\/[^/]+$/.test(url.pathname)) return Response.json(body);
      return new Response(null, {status: 500});
    },
  }] } as any));
  try {
    const worker = await withSync.getWorker() as { scheduled(options?: {scheduledTime?: Date; cron?: string}): Promise<{outcome: string}> };
    assert.equal((await worker.scheduled({cron: '*/10 * * * *', scheduledTime: new Date('2026-10-01T00:00:00Z')})).outcome, 'ok');
    assert.deepEqual(calls.map(call => call.url.replace(/^api\.github\.com\/repos\//, '').toLowerCase()).sort(), due.map(target => target.key).sort());
    for (const call of calls) {
      assert.equal(call.method, 'GET');
      assert.equal(call.authorization, 'Bearer synthetic-metrics-token');
      assert.equal(call.agent, 'Freedom-Workshop-GitHub-Social');
    }
    const rows = (await db.query<{repository_key: string; checked_at: Date | null; last_error: string | null; stars: string | null}>(
      `SELECT repository_key, checked_at, last_error, snapshot->>'stargazers_count' AS stars
       FROM github_repository_metrics WHERE repository_key = ANY($1::text[])`, [due.map(target => target.key)])).rows;
    assert.equal(rows.length, due.length);
    for (const row of rows) {
      assert.ok(row.checked_at, row.repository_key);
      assert.equal(row.last_error, null, row.repository_key);
      assert.equal(row.stars, '17', row.repository_key);
    }
  } finally { await withSync.dispose(); }
});

test('workerd: the maintainer webhook is 503 without a secret and 401 for a bad signature', async () => {
  const delivery = randomUUID();
  const headers = { 'Content-Type': 'application/json', 'X-GitHub-Event': 'ping', 'X-GitHub-Delivery': delivery, 'X-Hub-Signature-256': 'sha256=' + 'ab'.repeat(32) };
  const missing = await call('/api/v1/maintainer/github/webhook', { method: 'POST', headers, body: '{}' });
  assert.equal(missing.status, 503);
  assert.equal(((await missing.json()) as any).code, 'maintainer_webhook_unavailable');
  const secret = 'workerd-maintainer-webhook-secret-32';
  const withSecret = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: 'freedom-platform-workerd-maintainer-webhook', ...workerBundle(bundleDir),
    compatibilityDate, compatibilityFlags: ['nodejs_compat'],
    bindings: { FREEDOM_ENV: 'local', APP_ORIGIN: origin, GITHUB_MAINTAINER_WEBHOOK_SECRET: secret },
    hyperdrives: { HYPERDRIVE: workerDatabase.href },
    assets: { directory: assetsDir, binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true }, assetConfig: { html_handling: 'auto-trailing-slash', not_found_handling: 'none' } },
  }] } as any));
  try {
    const rejected = await withSecret.dispatchFetch(origin + '/api/v1/maintainer/github/webhook', { method: 'POST', headers, body: '{}' }) as unknown as Response;
    assert.equal(rejected.status, 401, await rejected.clone().text());
    assert.equal(((await rejected.json()) as any).code, 'webhook_signature_invalid');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM maintainer_webhook_deliveries')).rows[0].n, 0);
  } finally { await withSecret.dispose(); }
});

test('workerd registers a hosted tool, proves its origin and exchanges identity with an operator-generated key', async () => {
  const {execFileSync}=await import('node:child_process');
  const {BRIDGE_VERSION}=await import('../../modules/guild-tools/contract.js');
  const {verifyToolToken}=await import('../../modules/guild-tools/tokens.js');
  const generated=execFileSync(process.execPath,['scripts/generate-guild-tool-signing-key.mjs'],{encoding:'utf8'});
  let proof='';const requests:{url:string;method:string;cookie:string|null;authorization:string|null}[]=[];
  const hosted=new Miniflare(convertV4MiniflareOptions({workers:[{
    name:'guild-tool-hosting-test',...workerBundle(bundleDir),
    compatibilityDate,compatibilityFlags:['nodejs_compat'],
    bindings:{FREEDOM_ENV:'local',APP_ORIGIN:origin,FREEDOM_GUILD_TOOL_SIGNING_KEY:generated},
    hyperdrives:{HYPERDRIVE:workerDatabase.href},
    assets:{directory:assetsDir,binding:'ASSETS',routerConfig:{has_user_worker:true,invoke_user_worker_ahead_of_assets:true},assetConfig:{html_handling:'auto-trailing-slash',not_found_handling:'none'}},
    outboundService:async(request:Request)=>{
      requests.push({url:request.url,method:request.method,cookie:request.headers.get('cookie'),authorization:request.headers.get('authorization')});
      assert.equal(new URL(request.url).hostname,'tool.pages.dev');
      return request.url.endsWith('/.well-known/freedom-guild-tool.txt')?new Response(proof,{headers:{'content-type':'text/plain'}})
        :new Response('<html></html>',{headers:{'content-type':'text/html'}});
    },
  }]} as any));
  const send=(path:string,init?:RequestInit)=>hosted.dispatchFetch(origin+path,init as any) as unknown as Promise<Response>;
  try{
    const login=await send('/api/v1/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:DEMO_USERS[0].email,password:DEMO_PASSWORD})});
    assert.equal(login.status,200);const session=await login.json() as any,cookie=login.headers.get('set-cookie')!.split(';')[0];
    await db.query("INSERT INTO positioning_profession_memberships(membership_id,community_id,user_id,guild_key,state,member_tier) VALUES($1,$2,$3,'guild_games','active','full') ON CONFLICT(community_id,user_id,guild_key) DO UPDATE SET state='active'",[randomUUID(),DEMO_COMMUNITY,session.user.user_id]);
    await db.query("INSERT INTO positioning_guild_officers(community_id,guild_key,user_id) VALUES($1,'guild_games',$2) ON CONFLICT(community_id,guild_key) DO UPDATE SET user_id=$2",[DEMO_COMMUNITY,session.user.user_id]);
    const post=(path:string,body:unknown)=>send(path,{method:'POST',headers:{Origin:origin,Cookie:cookie,'X-CSRF-Token':session.csrf_token,'Content-Type':'application/json','Idempotency-Key':randomUUID(),'If-Match':'"1"'},body:JSON.stringify(body)});
    const base='/api/v1/guilds/guild_games/tools';
    const access=await send(base+'/access',{headers:{Cookie:cookie}});assert.equal(access.status,200);
    const capabilities=await access.json() as any;assert.equal(capabilities.registration_available,true);assert.equal(capabilities.token_exchange_available,true);
    const absent=await call(base+'/access',{headers:{Cookie:cookie}});const noKey=await absent.json() as any;
    assert.equal(noKey.registration_available,true);assert.equal(noKey.token_exchange_available,false);
    const body={tool_id:'hosted',title:'工具',entry_url:'https://tool.pages.dev/',bridge_version:BRIDGE_VERSION,profile:'origin',scopes:['context:read','session:exchange'],permissions:[]};
    for(const entry_url of ['https://Tool.pages.dev/','https://tool.pages.dev:443/','https://private.example.test/']){
      assert.equal((await post(base,{...body,entry_url})).status,422);assert.equal(requests.length,0);
    }
    const challenge=await post(base+'/origin-challenges',{entry_url:body.entry_url});assert.equal(challenge.status,201);
    const challengeBody=await challenge.json() as any;proof=challengeBody.contents;
    const registration=await post(base,{...body,origin_challenge_id:challengeBody.challenge_id});assert.equal(registration.status,201);
    const registered=await registration.json() as any;assert.equal((await post(base+'/hosted/accept',{})).status,200);
    assert.equal(requests.length,2);for(const request of requests){assert.equal(request.method,'GET');assert.equal(request.cookie,null);assert.equal(request.authorization,null);}
    const exchange=await post(base+'/hosted/token',{});assert.equal(exchange.status,200);
    const token=await exchange.json() as any,jwks=await (await send('/.well-known/guild-tool-jwks.json')).json() as any;
    assert.equal(jwks.keys.length,1);assert.equal(jwks.keys[0].d,undefined);
    assert.equal((await verifyToolToken(token.access_token,jwks.keys[0],origin,registered.id)).tool_origin,'https://tool.pages.dev');
    assert.deepEqual(await (await post('/api/v1/public/guild-tool-token/status',{token:token.access_token,audience:registered.id})).json(),{active:true});
    // A tool's backend makes the documented call with no Origin, Cookie or CSRF header.
    assert.deepEqual(await (await send('/api/v1/public/guild-tool-token/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:token.access_token,audience:registered.id})})).json(),{active:true});
  }finally{await hosted.dispose();}
});

test('workerd nodejs_compat derives the email proof key and issues a code with the Worker binding',async()=>{
  // A local wrapper supplies only the mail binding. No external send or test mailbox endpoint.
  const email='workerd@example.test';
  const instance=new Miniflare(convertV4MiniflareOptions({workers:[{
    name:'email-code-workerd',compatibilityDate,compatibilityFlags:['nodejs_compat'],
    ...workerBundle(bundleDir, `import worker from './worker.js';
        export default {fetch(request,env,ctx){
          return worker.fetch(request,{...env,EMAIL:{async send(){return {messageId:'local'}}}},ctx);
        }};`),
    bindings:{FREEDOM_ENV:'local',APP_ORIGIN:origin,FREEDOM_EMAIL_CODE_LOGIN_ENABLED:'true',
      FREEDOM_PASSWORD_RESET_EMAIL_ENABLED:'true',TOTP_ENCRYPTION_KEY:Buffer.alloc(32).toString('base64')},
    hyperdrives:{HYPERDRIVE:workerDatabase.href},
    assets:{directory:assetsDir,binding:'ASSETS',routerConfig:{has_user_worker:true,invoke_user_worker_ahead_of_assets:true},assetConfig:{html_handling:'auto-trailing-slash',not_found_handling:'none'}}
  }]}));
  try{
    const r=await instance.dispatchFetch(origin+'/api/v1/auth/email-code',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email})});
    assert.equal(r.status,202);
    const {createHmac,hkdfSync}=await import('node:crypto');
    const key=Buffer.from(hkdfSync('sha256',Buffer.alloc(32),'','freedom.email-code.v1',32));
    const expected=createHmac('sha256',key).update(JSON.stringify(['freedom.email-code.v1',origin,'email',email])).digest('hex');
    assert.equal((await db.query('SELECT 1 FROM email_login_codes WHERE email_hash=$1',[expected])).rowCount,1);
  }finally{await instance.dispose();}
});

test('workerd retries a failed build and isolates overlapping queries and waitUntil queues on one app', { timeout: 30_000 }, async () => {
  // Hold A in a subrequest while B finishes, including its background work.
  // The barriers live in the host so the Worker never shares pending I/O.
  let pause!: () => void, resume!: () => void;
  const paused = new Promise<void>(resolve => { pause = resolve; });
  const released = new Promise<void>(resolve => { resume = resolve; });
  const ended = Array.from({ length: 5 }, () => {
    let finish!: () => void;
    const done = new Promise<void>(resolve => { finish = resolve; });
    return { finish, done };
  });
  const events: string[] = [];
  const instance = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: 'worker-request-scope', compatibilityDate, compatibilityFlags: ['nodejs_compat'],
    bindings: { FREEDOM_ENV: 'local', APP_ORIGIN: origin, HYPERDRIVE: { connectionString: 'unused' } },
    serviceBindings: { ASSETS: async () => new Response(null, { status: 404 }) },
    ...workerBundle(bundleDir, `
        import { createWorkerHandler, workerRuntime } from './worker.js';
        const pools = [];
        let builds = 0, runtimes = 0;
        const notify = event => fetch('https://fixture.test/' + event);
        export default createWorkerHandler({
          createPool() {
            const id = pools.length + 1;
            const pool = {
              id,
              query: label => notify(id + '/' + label),
              async connect() { return id; },
              end: () => notify(id + '/end'),
            };
            pools.push(pool);
            return pool;
          },
          createRuntime(...args) { runtimes++; return workerRuntime(...args); },
          createApp(pool, origin, mode, runtime, options) {
            if (++builds === 1) throw new Error('build details');
            return { use() {}, get() {}, async fetch(request) {
              const name = await request.text();
              await pool.query(name + '/start');
              runtime.afterResponse(async () => {
                await crypto.subtle.digest('SHA-256', new Uint8Array(1));
                await pool.query(name + '/job');
              });
              if (name === 'A') await notify('pause');
              if (name === 'fail') throw new Error('request details');
              const id = await pool.connect();
              const social = options.requestPool();
              if (social === pool || social !== pools[id - 1] || social.id !== id)
                return Response.json({ error: 'requestPool must return the original request pool' }, { status: 500 });
              await social.query(name + '/social');
              return Response.json({ id, builds, runtimes });
            }};
          },
        });`),
    outboundService: async (request: Request) => {
      const path = new URL(request.url).pathname.slice(1);
      if (path === 'pause') { pause(); await released; }
      else {
        events.push(path);
        if (path.endsWith('/end')) ended[Number(path.split('/')[0]) - 1]?.finish();
      }
      return new Response(null);
    },
  }] } as any));
  const send = (body: string) => instance.dispatchFetch(origin + '/api/test', { method: 'POST', body });
  let a: ReturnType<typeof send> | undefined;
  try {
    const failed = await send('build');
    assert.equal(failed.status, 500);
    assert.doesNotMatch(await failed.text(), /build details/);
    await ended[0].done;
    a = send('A');
    await paused;
    assert.deepEqual(await (await send('B')).json(), { id: 3, builds: 2, runtimes: 2 });
    await ended[2].done;
    assert.deepEqual(events, ['1/end', '2/A/start', '3/B/start', '3/B/social', '3/B/job', '3/end']);
    resume();
    assert.deepEqual(await (await a).json(), { id: 2, builds: 2, runtimes: 2 });
    await ended[1].done;
    assert.deepEqual(events.slice(6), ['2/A/social', '2/A/job', '2/end']);
    assert.equal((await send('fail')).status, 500);
    await ended[3].done;
    assert.deepEqual(events.slice(9), ['4/fail/start', '4/fail/job', '4/end']);
    assert.deepEqual(await (await send('clean')).json(), { id: 5, builds: 2, runtimes: 2 });
    await ended[4].done;
    assert.deepEqual(events.slice(12), ['5/clean/start', '5/clean/social', '5/clean/job', '5/end']);
  } finally { resume(); await a; await instance.dispose(); }
});

test('workerd serves the public shelf and single-book detail with no session or browser caching', async () => {
  const read = async (path: string, status = 200) => {
    const response = await call('/api/v1/' + path);
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.has('set-cookie'), false);
    return await response.json() as any;
  };
  const {skill_books} = await read('community/cards');
  const {sources} = await read('community/book-sources');
  assert.deepEqual(sources.map((item:any) => item.book_id), skill_books.map((book:any) => book.id));
  const book = skill_books[0];
  assert.equal('guide' in book, false);
  assert.equal('readme_html' in sources[0], false);
  const detail = await read('skills/' + book.id + '/detail');
  assert.equal(detail.book_id, book.id);
  assert.deepEqual(detail.guide.beginner, book.card.beginner);
  assert.deepEqual(await read('skills/unknown/detail', 404), {error:'skill_not_found'});
});
