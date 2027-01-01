import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { communityCatalog } from '../../modules/community/catalog.js';
import { createApp } from '../../apps/platform-api/src/app.js';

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

test('unknown and duplicate site projections preserve the full catalog', async () => {
  const { app } = isolatedApp();
  for (const query of ['projection=other', 'projection=flags&projection=flags', 'projection=flags&projection=other']) {
    const response = await app.request(origin + '/api/v1/site?' + query);
    assert.equal(response.status, 200);
    assert.ok((await response.json()).community);
  }
});

test('public site flags omit the catalog and its database read across feature configurations', async () => {
  for (const options of [{}, enabled, { memberBlockingEnabled: true, socialAchievementsEnabled: true }]) {
    const { app, databaseCalls } = isolatedApp(options);
    const flags = await app.request(origin + '/api/v1/site?projection=flags');
    assert.equal(flags.status, 200);
    assert.equal(databaseCalls(), 0);
    assert.equal(flags.headers.get('cache-control'), 'no-store');

    const site = await app.request(origin + '/api/v1/site');
    assert.equal(site.status, 200);
    assert.equal(databaseCalls(), 1);
    assert.deepEqual(Object.fromEntries(flags.headers), Object.fromEntries(site.headers));
    const { community, ...expected } = await site.json();
    assert.ok(community);
    assert.equal(await flags.text(), JSON.stringify(expected));
  }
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

test('the community overview returns only metrics and links for one exact projection', async () => {
  const {app, databaseCalls} = isolatedApp();
  const route = origin + '/api/v1/community';
  const summary = await app.request(route + '?projection=overview');
  assert.equal(summary.status, 200);
  assert.equal(summary.headers.get('cache-control'), 'no-store');
  const body = await summary.text();
  const {metrics, project_links} = communityCatalog;
  assert.deepEqual(JSON.parse(body), {metrics, project_links});
  assert.equal(databaseCalls(), 0);
  const full = await (await app.request(route)).text();
  assert.ok(Buffer.byteLength(body) < Buffer.byteLength(full) / 10);
  for (const query of ['projection=other', 'projection=overview&projection=overview', 'projection=overview&x=1']) {
    assert.equal(await (await app.request(route + '?' + query)).text(), full, query);
  }
});

test('public shelf cards preserve every search input in order without reading the database', async () => {
  const {app, databaseCalls} = isolatedApp();
  const cards = await (await app.request(origin + '/api/v1/community/cards')).json();
  assert.equal(databaseCalls(), 0);
  assert.deepEqual(Object.keys(cards), ['metrics','project_links','skill_books']);
  assert.deepEqual(cards.metrics, communityCatalog.metrics);
  assert.deepEqual(cards.project_links, communityCatalog.project_links);
  assert.equal(cards.skill_books.length, communityCatalog.skill_books.length);
  for (const [i, book] of communityCatalog.skill_books.entries()) {
    const {id,title,description,repository_url,upstream_url,fork_url,license_status,source_commit,
      introduction_url,cover_url,star_url,official_guild_keys,guide} = book;
    assert.ok(guide);
    const {beginner,author_name,credit_role,first_result,reviewed_at,reading_url} = guide;
    const card = {beginner,author_name,credit_role,first_result,reviewed_at,reading_url};
    assert.equal(source_commit, guide.source_commit);
    assert.equal(JSON.stringify(cards.skill_books[i]), JSON.stringify({id,title,description,repository_url,
      upstream_url,fork_url,license_status,source_commit,introduction_url,cover_url,star_url,official_guild_keys,card}));
    const row = cards.skill_books[i];
    assert.deepEqual([row.title,row.description,row.card.author_name,row.upstream_url,...Object.values(row.card.beginner)],
      [title,description,author_name,upstream_url,...Object.values(beginner)]);
  }
  const missing = await app.request(origin + '/api/v1/skills/missing-book/detail');
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), {error:'skill_not_found'});
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  assert.equal(databaseCalls(), 0);

  for (const path of ['community/cards','community/book-sources','skills/video-autopilot/detail']) {
    const rejected = await app.request(origin + '/api/v1/' + path, {
      headers: {Cookie:'freedom_local_session=a; freedom_local_session=b'},
    });
    assert.equal(rejected.status, 403, path);
    assert.equal(rejected.headers.get('cache-control'), 'no-store');
    assert.equal(databaseCalls(), 0);
  }

  const batch = await (await app.request(origin + '/api/v1/community/book-sources')).json();
  assert.equal(databaseCalls(), 1);
  const legacy = await (await app.request(origin + '/api/v1/community')).json();
  assert.equal(databaseCalls(), 2);
  assert.equal(JSON.stringify(batch), JSON.stringify({sources:legacy.skill_books.map(({id,original_cache}:any) => {
    const {url,full_name,description,original_author,stars,ahead_of_pin,latest_release,social_metrics,stale,fetched_at} = original_cache;
    return {book_id:id,url,full_name,description,original_author,stars,ahead_of_pin,
      release_tag:latest_release?.tag_name,social_metrics,stale,fetched_at};
  })}));
});
