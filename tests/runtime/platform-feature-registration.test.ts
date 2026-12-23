import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { communityCatalog } from '../../modules/community/catalog.js';
import { createApp } from '../../apps/platform-api/src/app.js';
import { PortalClient } from '../../apps/portal-web/src/api.js';

const origin = 'http://127.0.0.1:4310';
type Options = NonNullable<Parameters<typeof createApp>[3]>;

function isolatedApp(options: Options = {}) {
  let databaseCalls = 0;
  const unexpectedDatabaseCall = async () => {
    databaseCalls++;
    throw new Error('Request must stop at the shared boundary before database access');
  };
  const pool = { query: unexpectedDatabaseCall, connect: unexpectedDatabaseCall } as unknown as Pool;
  return { app: createApp(pool, origin, 'local', options), databaseCalls: () => databaseCalls };
}

const enabled: Options = {
  communitySearchEnabled: true, communityRelationsEnabled: true,
  personalContentEnabled: true, firstParticipationEnabled: true,
  notificationPreferencesEnabled: true, eventParticipationEnabled: true,
  guildLaunchpadEnabled: true, supplierConsoleEnabled: true,
};

test('feature composition preserves explicit dependency flags instead of enabling sibling features', () => {
  const registered = (options: Options, method: string, path: string) =>
    isolatedApp(options).app.routes.some(route => route.method === method && route.path === path);
  assert.equal(registered({}, 'GET', '/api/v1/community-search/mine'), false);
  assert.equal(registered({ communitySearchEnabled: true }, 'GET', '/api/v1/community-search/mine'), true);
  assert.equal(registered({ communityRelationsEnabled: true }, 'GET', '/api/v1/community-relations/bookmarks'), false);
  assert.equal(registered({ communitySearchEnabled: true }, 'GET', '/api/v1/community-relations/bookmarks'), false);
  assert.equal(registered(enabled, 'GET', '/api/v1/community-relations/bookmarks'), true);
  assert.equal(registered({}, 'GET', '/api/v1/public/events/:id/calendar'), false);
  assert.equal(registered({ eventParticipationEnabled: true }, 'GET', '/api/v1/public/events/:id/calendar'), true);
  assert.equal(registered({}, 'GET', '/api/v1/me/orders'), false);
  assert.equal(registered({ commerceSettings: { checkoutEnabled: true, quarantine: false, providerProfiles: [] } }, 'GET', '/api/v1/me/orders'), true);
});

test('anonymous member requests cannot reach extracted services, with features enabled or disabled', async () => {
  for (const options of [{}, enabled]) {
    const { app, databaseCalls } = isolatedApp(options);
    for (const path of ['/api/v1/session', '/api/v1/me/totp', '/api/v1/community-search/mine',
      '/api/v1/community-relations/bookmarks', '/api/v1/work-items', '/api/v1/showcases']) {
      const response = await app.request(origin + path);
      const disabled = options !== enabled && (path.startsWith('/api/v1/community-search/') || path.startsWith('/api/v1/community-relations/'));
      assert.equal(response.status, disabled ? 404 : 401, path);
      assert.equal((await response.json()).code, disabled ? 'not_found' : 'login_required', path);
    }
    const logout = await app.request(origin + '/api/v1/auth/logout', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(logout.status, 401);
    assert.equal(databaseCalls(), 0);
  }
});

test('public service availability responses still run without requiring a member session', async () => {
  const { app, databaseCalls } = isolatedApp(enabled);
  for (const [path, code] of [
    ['/api/v1/auth/reset/request', 'password_recovery_unavailable'],
    ['/api/v1/auth/email-change/confirm', 'email_change_unavailable'],
    ['/api/v1/public/events/00000000-0000-4000-8000-000000000000/register', 'event_email_unavailable'],
  ]) {
    const response = await app.request(origin + path, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(response.status, 503, path);
    assert.equal((await response.json()).code, code, path);
  }
  assert.equal(databaseCalls(), 0);
});

test('shared origin and JSON guards precede both public and member feature handlers', async () => {
  const { app, databaseCalls } = isolatedApp(enabled);
  for (const path of ['/api/v1/auth/login', '/api/v1/work-items']) {
    const crossOrigin = await app.request(origin + path, {
      method: 'POST', headers: { Origin: 'https://untrusted.example', 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(crossOrigin.status, 403, path);
    const malformed = await app.request(origin + path, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{',
    });
    assert.equal(malformed.status, 400, path);
    assert.equal((await malformed.json()).code, 'invalid_json', path);
    const oversized = await app.request(origin + path, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: ' '.repeat(32769),
    });
    assert.equal(oversized.status, 413, path);
  }
  assert.equal(databaseCalls(), 0);
});

test('unknown machine endpoints keep JSON errors and security headers after feature registration', async () => {
  const { app, databaseCalls } = isolatedApp(enabled);
  for (const prefix of ['/api', '/client-api', '/agent-api', '/development-agent', '/shop-api']) {
    const response = await app.request(origin + prefix + '/unregistered-feature');
    assert.equal(response.status, 404, prefix);
    assert.match(response.headers.get('Content-Type') ?? '', /application\/json/);
    assert.equal((await response.json()).code, 'not_found', prefix);
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.match(response.headers.get('Content-Security-Policy') ?? '', /default-src 'self'/);
  }
  assert.equal(databaseCalls(), 0);
});

test('anonymous resource preview preserves the first three complete public books and legacy catalog', async () => {
  const { app, databaseCalls } = isolatedApp();
  const withoutCache = (books: any[]) => books.map(({original_cache, ...book}) => {
    assert.ok(original_cache, 'fallback original metadata is present');
    assert.equal(original_cache.repository_id, null);
    assert.equal(original_cache.stale, true);
    assert.equal(Object.hasOwn(original_cache, 'readme_html'), false);
    return book;
  });
  const full = await app.request(origin + '/api/v1/community');
  const fullText = await full.text();
  assert.equal(full.status, 200);
  const fullData = JSON.parse(fullText);
  assert.equal(JSON.stringify({...fullData, skill_books: withoutCache(fullData.skill_books)}), JSON.stringify(communityCatalog));
  const preview = await app.request(origin + '/api/v1/community/preview');
  const previewText = await preview.text();
  assert.equal(preview.status, 200);
  const previewData = JSON.parse(previewText);
  assert.equal(JSON.stringify({...previewData, skill_books: withoutCache(previewData.skill_books)}), JSON.stringify({skill_books: communityCatalog.skill_books.slice(0, 3)}));
  assert.equal(previewData.skill_books.length, 3);
  assert.ok(Buffer.byteLength(previewText) < Buffer.byteLength(fullText) / 10);
  for (const header of ['content-type', 'cache-control', 'content-security-policy', 'referrer-policy', 'x-content-type-options']) {
    assert.equal(preview.headers.get(header), full.headers.get(header), header);
  }
  assert.equal(preview.headers.get('cache-control'), 'no-store');
  const site = await app.request(origin + '/api/v1/site');
  assert.equal(site.status, 200);
  const community = (await site.json()).community;
  assert.equal(JSON.stringify({...community, skill_books: withoutCache(community.skill_books)}), JSON.stringify(communityCatalog));
  assert.equal(databaseCalls(), 3, 'each public projection attempts one cache lookup');
});

const flagsAccept = 'application/json; profile="urn:freetwai:site-flags:v1"';

test('site flags preserve the public configuration without reading the catalog cache', async t => {
  const lineEnabled: Options = {...enabled,lineEnabled:true,line:{channelId:'synthetic-channel',liffId:'synthetic-liff'}};
  for (const options of [{}, enabled, lineEnabled]) {
    const {app, databaseCalls} = isolatedApp(options);
    const compact = await app.request(origin + '/api/v1/site', {headers: {Accept: flagsAccept}});
    const compactBody = await compact.text();
    assert.equal(compact.status, 200);
    assert.equal(databaseCalls(), 0, 'site-flag requests must not touch the catalog database');
    const full = await app.request(origin + '/api/v1/site');
    const fullBody = await full.text();
    const {community, ...flags} = JSON.parse(fullBody);
    assert.ok(community.skill_books.length > 0);
    assert.deepEqual(JSON.parse(compactBody), flags);
    if(options===lineEnabled)assert.equal(JSON.parse(compactBody).line_enabled,true);
    assert.equal(databaseCalls(), 1);
    for (const accept of ['application/json', '*/*', flagsAccept.replace(':v1', ':v2')]) {
      const fallback = await app.request(origin + '/api/v1/site', {headers: {Accept: accept}});
      assert.equal(fallback.status, 200);
      assert.equal(await fallback.text(), fullBody, accept);
      assert.equal(fallback.headers.get('vary'), full.headers.get('vary'));
    }
    for (const response of [compact, full]) {
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.ok(response.headers.get('vary')?.split(',').some(key => key.trim().toLowerCase() === 'accept'));
      assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/);
    }
    assert.equal(compact.headers.get('content-security-policy'), full.headers.get('content-security-policy'));
    const gzip = (text: string) => gzipSync(text).length;
    assert.ok(gzip(compactBody) < gzip(fullBody) / 10);
    t.diagnostic(`catalog fixture: ${community.skill_books.length} books; gzip bytes ${gzip(fullBody)} → ${gzip(compactBody)}`);
  }
});

test('portal site bootstrap uses one compatible request across new and older servers', async t => {
  const {app, databaseCalls} = isolatedApp(enabled);
  const requests: {path: string; method: string; accept: string | null; credentials?: RequestCredentials}[] = [];
  let legacyServer = false;
  t.mock.method(globalThis, 'fetch', (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input);
    const headers = new Headers(init.headers);
    requests.push({path, method: init.method ?? 'GET', accept: headers.get('accept'), credentials: init.credentials});
    // Older servers ignore the opt-in and return the unmodified full projection.
    if (legacyServer) headers.set('accept', 'application/json');
    return app.request(new URL(path, origin), {...init, headers});
  });
  const client = new PortalClient();
  const compact = await client.getSiteFlags();
  assert.equal(databaseCalls(), 0);
  assert.equal(compact.community_search_enabled, true);
  assert.equal(Object.hasOwn(compact, 'community'), false);
  legacyServer = true;
  const {community, ...legacyFlags} = await client.getSiteFlags() as typeof compact & {community: {skill_books: unknown[]}};
  assert.ok(community.skill_books.length > 0);
  assert.deepEqual(legacyFlags, compact);
  assert.equal(databaseCalls(), 1);
  const oldClient = await client.get<{community: {skill_books: unknown[]}}>('/site');
  assert.deepEqual(oldClient.community, community);
  assert.deepEqual(requests, [flagsAccept, flagsAccept, 'application/json'].map(accept => ({
    path: '/api/v1/site', method: 'GET', credentials: 'same-origin', accept,
  })));
});
