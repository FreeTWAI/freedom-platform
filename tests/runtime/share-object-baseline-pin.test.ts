// Characterization pin for the share ("object") HTTP contract as members and agents see it today: which guild a
// shared link carries, what the feed and the share page return, and how the feed pages. Later changes may add
// fields, filters and routes; they must not rename, drop or re-type anything pinned here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { migrate } from '../../scripts/database.js';
import { seedLocal, DEMO_USERS, DEMO_PASSWORD } from '../../packages/testing/seed.js';
import { createApp } from '../../apps/platform-api/src/app.js';
import { SHARE_KINDS } from '../../modules/shares/types.js';

const url = process.env.TEST_DATABASE_URL;
assert.ok(url, 'Set an isolated TEST_DATABASE_URL');
const schema = `fp_share_pin_${randomUUID().replaceAll('-', '')}`;
const admin = new Pool({ connectionString: url });
const pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
const origin = 'http://127.0.0.1:4310';
const app = createApp(pool, origin, 'local', { linkPreviewFetch: async () => { throw new Error('A manual share must not fetch the link'); } });
const GUILD = 'guild_marketing', OTHER_GUILD = 'guild_commerce_sales';
type Member = { headers: Record<string, string> };
const members: Member[] = [];

async function signIn(email: string): Promise<Member> {
  const login = await app.request(origin + '/api/v1/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: DEMO_PASSWORD }) });
  assert.equal(login.status, 200);
  const session = await login.json() as { csrf_token: string };
  return { headers: { Origin: origin, Cookie: login.headers.get('set-cookie')!.split(';')[0], 'X-CSRF-Token': session.csrf_token, 'Content-Type': 'application/json' } };
}
const share = (member: Member, body: unknown) => app.request(origin + '/api/v1/shares', { method: 'POST', headers: { ...member.headers, 'Idempotency-Key': randomUUID() }, body: JSON.stringify(body) });
const read = (member: Member, path: string) => app.request(origin + '/api/v1' + path, { headers: member.headers });
const link = (name: string) => `https://example.com/${name}-${randomUUID()}`;

before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`);
  await migrate(pool);
  await seedLocal(pool);
  // Two more members with the demo password, so that one member can repeat another member's share.
  for (const i of [1, 2]) await pool.query(`INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,active,onboarding_required)
    SELECT $1,community_id,$2,$3,password_hash,$4,true,false FROM users WHERE user_id=$5`, [randomUUID(), `share-pin-${i}@example.com`, `Synthetic member ${i}`, randomUUID(), DEMO_USERS[0].user_id]);
  members.push(await signIn('share-pin-1@example.com'), await signIn('share-pin-2@example.com'));
});
after(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });

test('the accepted share kinds exactly match the shares table CHECK constraint', async () => {
  const constraints = (await pool.query<{ definition: string }>("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='shares'::regclass AND contype='c'")).rows;
  const constraint = constraints.find(({ definition }) => /^CHECK \(\(?kind = ANY/.test(definition));
  assert.ok(constraint, 'the shares kind CHECK constraint must exist');
  const kinds = [...constraint.definition.matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(kinds.sort(), [...SHARE_KINDS].sort());
});

test('a shared link keeps the guild its first sharer chose; an unknown guild is refused', async () => {
  const [first, second] = members;
  const address = link('guild');
  const created = await share(first, { kind: 'link', url: address, manual_title: 'Guild link', guild_key: GUILD });
  assert.equal(created.status, 200);
  const result = await created.json() as { share_id: string; created: boolean; url: string };
  assert.deepEqual(result, { share_id: result.share_id, created: true, url: `/#shares/${result.share_id}` });
  assert.equal((await pool.query('SELECT guild_key FROM shares WHERE share_id=$1', [result.share_id])).rows[0].guild_key, GUILD);

  const repeated = await share(second, { kind: 'link', url: address, manual_title: 'Guild link', guild_key: OTHER_GUILD });
  assert.equal(repeated.status, 200);
  assert.deepEqual(await repeated.json(), { share_id: result.share_id, created: false, url: `/#shares/${result.share_id}` });
  const row = (await pool.query('SELECT guild_key,first_sharer_user_id FROM shares WHERE share_id=$1', [result.share_id])).rows[0];
  assert.equal(row.guild_key, GUILD, 'the second sharer must not move the share to another guild');
  const page = await (await read(second, `/shares/${result.share_id}`)).json() as { guild_key: string; first_sharer_user_id: string };
  assert.deepEqual({ guild_key: page.guild_key, first_sharer_user_id: page.first_sharer_user_id }, row);

  const shares = (await pool.query('SELECT count(*)::int AS n FROM shares')).rows[0].n;
  const refused = await share(first, { kind: 'link', url: link('unknown-guild'), manual_title: 'Unknown guild', guild_key: 'guild_that_does_not_exist' });
  assert.equal(refused.status, 422);
  assert.equal((await refused.json() as { code: string }).code, 'guild_not_found');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM shares')).rows[0].n, shares);
});

test('the share page returns exactly the pinned fields', async () => {
  const [first] = members;
  const address = link('page');
  const created = await (await share(first, { kind: 'link', url: address, manual_title: 'Pinned page', text: 'Why this is worth a look' })).json() as { share_id: string };
  const response = await read(first, `/shares/${created.share_id}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const page = await response.json() as Record<string, unknown>;
  assert.deepEqual(Object.keys(page).sort(), ['canonical_key', 'canonical_url', 'community_id', 'created_at', 'first_sharer_user_id', 'guild_key', 'kind',
    'legacy_ref', 'link_type', 'object_type', 'ref_id', 'ref_table', 'repo_id', 'reports_confirmed_at', 'repository', 'share_id', 'sharers', 'state', 'title']);
  assert.deepEqual({ kind: page.kind, canonical_url: page.canonical_url, title: page.title, state: page.state, guild_key: page.guild_key, repo_id: page.repo_id,
    ref_table: page.ref_table, ref_id: page.ref_id, repository: page.repository, sharers: page.sharers },
  { kind: 'link', canonical_url: address, title: 'Pinned page', state: 'published', guild_key: null, repo_id: null,
    ref_table: null, ref_id: null, repository: null, sharers: [{ display_name: 'Synthetic member 1', role: 'sharer' }] });
});

test('the feed lists newest first, pages by offset and refuses unknown query fields', async () => {
  const [first, second] = members;
  const titles = ['Feed one', 'Feed two', 'Feed three'];
  const ids: string[] = [];
  for (const title of titles) ids.push((await (await share(first, { kind: 'link', url: link('feed'), manual_title: title })).json() as { share_id: string }).share_id);
  const page = async (query: string) => { const response = await read(second, `/shares${query}`); assert.equal(response.status, 200, query); return await response.json() as { items: Record<string, unknown>[]; next_offset: number | null }; };

  const whole = await page('?limit=50');
  assert.deepEqual(Object.keys(whole).sort(), ['items', 'next_offset']);
  assert.equal(whole.next_offset, null);
  for (const item of whole.items) assert.deepEqual(Object.keys(item).sort(), ['guild_key', 'kind', 'object_type', 'share_id', 'title', 'url']);
  const mine = whole.items.filter(item => ids.includes(item.share_id as string));
  assert.deepEqual(mine.map(item => item.title), [...titles].reverse());
  assert.deepEqual(mine[0], { share_id: ids[2], kind: 'link', object_type: 'link', guild_key: null, title: 'Feed three', url: `/#shares/${ids[2]}` });

  // Walking one item at a time returns every item once, in the same order as the whole page.
  const walked: unknown[] = [];
  for (let offset: number | null = 0; offset !== null;) { const step = await page(`?limit=1&offset=${offset}`); walked.push(...step.items.map(item => item.share_id)); offset = step.next_offset; }
  assert.deepEqual(walked, whole.items.map(item => item.share_id));
  assert.equal((await page('?limit=1')).next_offset, 1);

  for (const query of ['?unknown=1', '?limit=0', '?limit=51', '?offset=-1', '?offset=10001']) {
    const refused = await read(second, `/shares${query}`);
    assert.equal(refused.status, 422, query);
  }
});
