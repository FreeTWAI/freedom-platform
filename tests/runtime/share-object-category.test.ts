import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { migrate } from '../../scripts/database.js';
import { seedLocal, DEMO_USERS, DEMO_PASSWORD } from '../../packages/testing/seed.js';
import { createApp } from '../../apps/platform-api/src/app.js';
import { agentOperations } from '../../apps/platform-api/src/agent-allowlist.js';

const url = process.env.TEST_DATABASE_URL;
assert.ok(url, 'Set an isolated TEST_DATABASE_URL');
const schema = `fp_object_category_${randomUUID().replaceAll('-', '')}`;
const admin = new Pool({ connectionString: url });
const pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
const origin = 'http://127.0.0.1:4310';
const app = createApp(pool, origin, 'local', { linkPreviewFetch: async () => { throw Error('Manual shares do not fetch'); } });
type Member = { user_id: string; headers: Record<string, string> };
const members: Member[] = [];
let foreign: Member;
let community: string;
async function signIn(email: string): Promise<Member> {
  const r = await app.request(origin + '/api/v1/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: DEMO_PASSWORD }) });
  assert.equal(r.status, 200);
  const session = await r.json() as { csrf_token: string; user: { user_id: string } };
  return { user_id: session.user.user_id, headers: { Origin: origin, Cookie: r.headers.get('set-cookie')!.split(';')[0], 'X-CSRF-Token': session.csrf_token, 'Content-Type': 'application/json' } };
}
async function req(member: Member, path: string, body?: unknown, key = randomUUID()) {
  const response = await app.request(origin + '/api/v1' + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...member.headers, 'Idempotency-Key': key }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json() as any };
}
async function expectStatus(member: Member, path: string, body: unknown | undefined, status = 200, code?: string) {
  const r = await req(member, path, body);
  assert.equal(r.status, status, `${path}: ${JSON.stringify(r.data)}`);
  if (code) assert.equal(r.data.code, code);
  return r.data;
}
async function object() {
  return (await expectStatus(members[0], '/shares', { kind: 'link', url: `https://example.com/object-${randomUUID()}`, manual_title: '合成分享', guild_key: 'guild_marketing' })).share_id as string;
}
before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`); await migrate(pool); await seedLocal(pool);
  community = (await pool.query('SELECT community_id FROM users WHERE user_id=$1', [DEMO_USERS[0].user_id])).rows[0].community_id;
  const other = randomUUID();
  await pool.query("INSERT INTO communities(community_id,name) VALUES($1,'Synthetic foreign')", [other]);
  for (const i of [0, 1, 2, 3]) {
    await pool.query(`INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,active,onboarding_required,onboarding_completed_at)
      SELECT $1,$2,$3,$4,password_hash,$5,true,false,now() FROM users WHERE user_id=$6`, [randomUUID(), i === 3 ? other : community, `category-${i}@example.com`, `合成會員 ${i}`, randomUUID(), DEMO_USERS[0].user_id]);
    const member = await signIn(`category-${i}@example.com`);
    if (i === 3) foreign = member; else members.push(member);
  }
});
after(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });

const G = 'guild_marketing', H = 'guild_event_space';
const category = (id: string) => `/shares/${id}/category`;
async function appoint(member: Member, guild: string) {
  await pool.query(`INSERT INTO positioning_profession_memberships(membership_id,community_id,user_id,guild_key,state)
    VALUES($1,$2,$3,$4,'active') ON CONFLICT(community_id,user_id,guild_key) DO UPDATE SET state='active'`, [randomUUID(), community, member.user_id, guild]);
  await pool.query(`INSERT INTO positioning_guild_officers(community_id,guild_key,user_id) VALUES($1,$2,$3)
    ON CONFLICT(community_id,guild_key) DO UPDATE SET user_id=$3`, [community, guild, member.user_id]);
}
async function flags(member: Member, id: string, categorize: boolean, uncategorize: boolean) {
  const overview = await expectStatus(member, `/shares/${id}/community`, undefined);
  assert.equal(overview.can_categorize, categorize); assert.equal(overview.can_uncategorize, uncategorize);
}

test('object leader sets, changes, repeats and clears without rewriting recorded credit', async () => {
  const id = await object(), leader = members[0];
  const credit = (await pool.query('SELECT * FROM share_credit_events WHERE share_id=$1 ORDER BY event_id', [id])).rows;
  for (const guild_key of [H, H, G, null, null]) {
    assert.deepEqual(await expectStatus(leader, category(id), {guild_key}), {share_id: id, guild_key});
    assert.equal((await expectStatus(leader, `/shares/${id}`, undefined)).guild_key, guild_key);
    await flags(leader, id, true, true);
  }
  assert.deepEqual((await pool.query('SELECT * FROM share_credit_events WHERE share_id=$1 ORDER BY event_id', [id])).rows, credit);
});

test('an officer can replay a clear only with the same actor, object, key and body', async () => {
  const id = await object(), [leader, officer, member] = members;
  const path = category(id), key = randomUUID(), clear = { guild_key: null };
  await appoint(officer, G);
  const first = await req(officer, path, clear, key);
  assert.equal(first.status, 200);
  assert.deepEqual(first.data, { share_id: id, guild_key: null });
  const replay = await req(officer, path, clear, key);
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.data, first.data);
  const conflict = await req(officer, path, { guild_key: H }, key);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.code, 'idempotency_conflict');
  await expectStatus(officer, path, clear, 403, 'object_leader_required');
  const denied = await req(member, path, clear, key);
  assert.equal(denied.status, 403);
  assert.equal(denied.data.code, 'object_leader_required');

  await expectStatus(leader, path, { guild_key: H });
  assert.deepEqual(await req(officer, path, clear, key), first);
  assert.equal((await expectStatus(leader, `/shares/${id}`, undefined)).guild_key, H);
  const another = await object();
  await expectStatus(leader, category(another), { guild_key: H });
  assert.equal((await req(officer, category(another), clear, key)).status, 403);
  await pool.query("UPDATE shares SET state='hidden' WHERE share_id=$1", [id]);
  assert.equal((await req(officer, path, clear, key)).status, 404);
});

test('only an active officer of the current guild may clear; officers cannot set', async () => {
  const id = await object(), [leader, officer, other] = members;
  await appoint(officer, G); await appoint(other, H);
  await flags(leader, id, true, true); await flags(officer, id, false, true); await flags(other, id, false, false);
  for (const key of [G, H]) await expectStatus(officer, category(id), {guild_key: key}, 403, 'object_leader_required');
  const denied = await expectStatus(other, category(id), {guild_key: null}, 403, 'object_leader_required');
  assert.equal(denied.detail, '只有這個分享的公會長可以調整分類。');
  await expectStatus(officer, category(id), {guild_key: null});
  await flags(officer, id, false, false);
  await expectStatus(officer, category(id), {guild_key: null}, 403, 'object_leader_required');
  await expectStatus(leader, category(id), {guild_key: H});
  await flags(officer, id, false, false); await flags(other, id, false, true);
  await expectStatus(other, category(id), {guild_key: null});
});

test('ordinary member and ended officer membership have no category authority', async () => {
  const id = await object(), [, officer, other] = members;
  await pool.query('DELETE FROM positioning_guild_officers WHERE community_id=$1', [community]);
  await flags(other, id, false, false);
  for (const guild_key of [G, null]) await expectStatus(other, category(id), {guild_key}, 403, 'object_leader_required');
  await appoint(officer, G);
  await pool.query("UPDATE positioning_profession_memberships SET state='left' WHERE community_id=$1 AND user_id=$2 AND guild_key=$3", [community, officer.user_id, G]);
  await flags(officer, id, false, false);
  await expectStatus(officer, category(id), {guild_key: null}, 403, 'object_leader_required');
  await expectStatus(foreign, category(id), {guild_key: null}, 404, 'not_found');
});

test('catalog existence, strict body and shape validation', async () => {
  const id = await object();
  for (const guild_key of ['', 'unknown-guild']) {
    const r = await expectStatus(members[0], category(id), {guild_key}, 422, 'guild_not_found');
    assert.equal(r.detail, '找不到公會。');
  }
  for (const body of [{}, {guild_key: G, extra: true}, {guild_key: 7}, {guild_key: 'x'.repeat(101)}]) await expectStatus(members[0], category(id), body, 422);
});

test('hidden objects and leaderless anchors return 404', async () => {
  const id = await object();
  await pool.query("UPDATE shares SET state='hidden' WHERE share_id=$1", [id]);
  await expectStatus(members[0], category(id), {guild_key: null}, 404, 'not_found');
  await expectStatus(members[0], `/shares/${id}/community`, undefined, 404, 'not_found');
  const anchor = (await pool.query(`INSERT INTO shares(community_id,kind,canonical_key,canonical_url,title) VALUES($1,'link','platform','/','合成錨點') RETURNING share_id`, [community])).rows[0].share_id;
  await expectStatus(members[0], category(anchor), {guild_key: G}, 404, 'not_found');
  await expectStatus(members[0], `/shares/${anchor}/community`, undefined, 404, 'not_found');
});

test('guild filter works alone, with type and paging; unknown guild yields no items', async () => {
  const id = await object();
  const game = (await expectStatus(members[0], '/shares', {kind:'link',url:`https://example.com/game-${randomUUID()}`,manual_title:'分類遊戲',link_type:'game',guild_key:H})).share_id;
  const feed = await expectStatus(members[0], `/shares?guild_key=${G}`, undefined);
  assert.ok(feed.items.some((item: any) => item.share_id === id)); assert.ok(feed.items.every((item: any) => item.guild_key === G));
  assert.deepEqual((await expectStatus(members[0], `/shares?guild_key=${H}&type=game&limit=1&offset=0`, undefined)).items.map((item: any) => item.share_id), [game]);
  assert.equal((await expectStatus(members[0], `/shares?guild_key=${G}&type=game`, undefined)).items.length, 0);
  for (const key of ['unknown-guild', '']) assert.deepEqual((await expectStatus(members[0], '/shares?guild_key='+key, undefined)).items, []);
  await expectStatus(members[0], '/shares?guild_key='+'x'.repeat(101), undefined, 422);
  await expectStatus(members[0], category(game), {guild_key: G});
  assert.equal((await expectStatus(members[0], `/shares?guild_key=${H}&type=game`, undefined)).items.length, 0);
  assert.ok((await expectStatus(members[0], `/shares?guild_key=${G}&type=game`, undefined)).items.some((item: any) => item.share_id === game));
});

test('category is closed to agent operations and authenticated agent credentials', async () => {
  assert.ok(!agentOperations.some(op => op.route === '/api/v1/shares/:share_id/category'));
  const id = await object();
  const issued = await expectStatus(members[0], '/me/agent-tokens', {name:'分類合成 Agent',scopes:['read','share']}, 201);
  const response = await app.request(origin + '/api/v1' + category(id), {method:'POST',headers:{Authorization:'Bearer '+issued.access_token,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify({guild_key:G})});
  assert.equal(response.status,403); assert.equal((await response.json() as any).code,'scope_required');
});
