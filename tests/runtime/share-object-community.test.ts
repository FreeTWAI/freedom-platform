import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { migrate } from '../../scripts/database.js';
import { seedLocal, DEMO_USERS, DEMO_PASSWORD } from '../../packages/testing/seed.js';
import { createApp } from '../../apps/platform-api/src/app.js';
import { agentOperations } from '../../apps/platform-api/src/agent-allowlist.js';
import type { NotificationList } from '../../modules/member-communications/types.js';

const url = process.env.TEST_DATABASE_URL;
assert.ok(url, 'Set an isolated TEST_DATABASE_URL');
const schema = `fp_object_community_${randomUUID().replaceAll('-', '')}`;
const admin = new Pool({ connectionString: url });
const pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
const origin = 'http://127.0.0.1:4310';
const enabled = createApp(pool, origin, 'local', { agentObjectCommunityEnabled: true });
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
async function req(member: Member, path: string, body?: unknown, key = randomUUID(), host = app) {
  const response = await host.request(origin + '/api/v1' + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...member.headers, 'Idempotency-Key': key }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json() as any };
}
async function expectStatus(member: Member, path: string, body: unknown | undefined, status = 200, code?: string) {
  const r = await req(member, path, body);
  assert.equal(r.status, status, `${path}: ${JSON.stringify(r.data)}`);
  if (code) assert.equal(r.data.code, code);
  return r.data;
}
async function object(leader = members[0]) {
  return (await expectStatus(leader, '/shares', { kind: 'link', url: `https://example.com/object-${randomUUID()}`, manual_title: '合成分享', guild_key: 'guild_marketing' })).share_id as string;
}
const routes = (id: string, post = randomUUID()) => [
  [`/shares/${id}/community`, undefined], [`/shares/${id}/group/join`, {}], [`/shares/${id}/group/leave`, {}],
  [`/shares/${id}/group/members`, undefined], [`/shares/${id}/forum/topics`, undefined], [`/shares/${id}/forum/topics`, { title: '主題', body: '內容' }],
  [`/shares/${id}/forum/topics/${post}`, undefined], [`/shares/${id}/forum/topics/${post}/replies`, { body: '回覆' }], [`/shares/${id}/forum/posts/${post}/remove`, {}],
] as const;
before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`); await migrate(pool); await seedLocal(pool);
  community = (await pool.query('SELECT community_id FROM users WHERE user_id=$1', [DEMO_USERS[0].user_id])).rows[0].community_id;
  const other = randomUUID();
  await pool.query("INSERT INTO communities(community_id,name) VALUES($1,'Synthetic foreign')", [other]);
  for (const i of [0, 1, 2, 3]) {
    await pool.query(`INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,active,onboarding_required,onboarding_completed_at)
      SELECT $1,$2,$3,$4,password_hash,$5,true,false,now() FROM users WHERE user_id=$6`, [randomUUID(), i === 3 ? other : community, `object-${i}@example.com`, `合成會員 ${i}`, randomUUID(), DEMO_USERS[0].user_id]);
    const member = await signIn(`object-${i}@example.com`);
    if (i === 3) foreign = member; else members.push(member);
  }
});
after(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });

test('leader overview, idempotent membership, leader-first paging and rejoin order', async () => {
  const id = await object(), base = `/shares/${id}`, [leader, second, third] = members;
  const overview = await expectStatus(leader, base + '/community', undefined);
  assert.deepEqual(overview, { share_id: id, object_type: 'link', leader: { user_id: leader.user_id, display_name: '合成會員 0' }, guild_key: 'guild_marketing', can_categorize: true, can_uncategorize: true, group: { member_count: 1, joined: true, is_leader: true }, forum: { topic_count: 0 } });
  assert.deepEqual(await expectStatus(leader, base + '/group/join', {}), { joined: true, member_count: 1 });
  assert.equal((await pool.query('SELECT * FROM share_group_members WHERE share_id=$1', [id])).rowCount, 0);
  for (let i = 0; i < 2; i++) assert.deepEqual(await expectStatus(second, base + '/group/join', {}), { joined: true, member_count: 2 });
  await expectStatus(third, base + '/group/join', {});
  const whole = await expectStatus(second, base + '/group/members', undefined);
  assert.deepEqual(whole.items.map((m: any) => [m.user_id, m.role]), [[leader.user_id, 'leader'], [second.user_id, 'member'], [third.user_id, 'member']]);
  const walked: string[] = [];
  for (let offset: number | null = 0; offset !== null;) {
    const page = await expectStatus(second, base + `/group/members?limit=1&offset=${offset}`, undefined);
    walked.push(...page.items.map((m: any) => m.user_id)); offset = page.next_offset;
  }
  assert.deepEqual(walked, whole.items.map((m: any) => m.user_id));
  for (let i = 0; i < 2; i++) assert.deepEqual(await expectStatus(second, base + '/group/leave', {}), { joined: false, member_count: 2 });
  assert.equal((await expectStatus(second, base + '/community', undefined)).group.joined, false);
  const refused = await expectStatus(leader, base + '/group/leave', {}, 409, 'object_leader_cannot_leave');
  assert.equal(refused.detail, '公會長不能退出。');
  await expectStatus(second, base + '/group/join', {});
  assert.deepEqual((await expectStatus(second, base + '/group/members', undefined)).items.map((m: any) => m.user_id), [leader.user_id, third.user_id, second.user_id]);
});

async function forumNotifications(id: string) {
  return (await pool.query(`SELECT kind,recipient_ref,source_key,title,body,action_tab FROM member_notifications
    WHERE action_resource_id=$1 ORDER BY created_at,notification_id`, [id])).rows;
}

test('topics notify only the first sharer and replies only the topic author, once per write', async () => {
  const id = await object(), topics = `/shares/${id}/forum/topics`, [leader, author, other] = members;
  await expectStatus(leader, topics, { title: '自己的分享', body: '不提醒' }, 201);
  const key = randomUUID(), body = { title: '新話題', body: '主題內容' };
  const topic = await req(author, topics, body, key);
  assert.equal(topic.status, 201);
  assert.equal((await req(author, topics, body, key)).data.post_id, topic.data.post_id);
  const replies = topics + '/' + topic.data.post_id + '/replies';
  await expectStatus(author, replies, { body: '自己的回覆' }, 201);
  const reply = await expectStatus(other, replies, { body: '文'.repeat(201) }, 201);
  assert.deepEqual(await forumNotifications(id), [
    { kind: 'share_forum_topic_created', recipient_ref: leader.user_id, source_key: 'share-topic:' + topic.data.post_id,
      title: '合成會員 1 在你分享的「合成分享」開了新討論', body: '「合成分享」：主題內容', action_tab: 'shares' },
    { kind: 'share_forum_replied', recipient_ref: author.user_id, source_key: 'share-reply:' + reply.post_id,
      title: '合成會員 2 回覆了你的討論「新話題」', body: '「新話題」：' + '文'.repeat(199) + '…', action_tab: 'shares' },
  ]);
});

for (const remover of ['author', 'leader']) test(`${remover} removal clears only the affected forum excerpts in both inboxes`, async () => {
  const [other, leader, author] = members, id = await object(leader), base = `/shares/${id}/forum`;
  const topic = await expectStatus(author, base + '/topics', { title: '主題', body: '原文' }, 201);
  const replies = base + '/topics/' + topic.post_id + '/replies';
  const reply = await expectStatus(other, replies, { body: '單獨移除' }, 201);
  await expectStatus(other, replies, { body: '隨主題移除' }, 201);
  const kept = await expectStatus(other, base + '/topics', { title: '另一主題', body: '保留原文' }, 201);
  await expectStatus(author, base + '/topics/' + kept.post_id + '/replies', { body: '保留回覆' }, 201);

  const inbox = async (member: Member) => {
    const page: NotificationList = await expectStatus(member, '/me/notifications', undefined);
    return page.items.filter(n => n.action?.resource_id === id);
  };
  const read = (await inbox(author)).find(n => n.body === '「主題」：單獨移除');
  assert.ok(read);
  await expectStatus(author, '/me/notifications/' + read.notification_id + '/read', {});
  const recipients = await Promise.all([leader, author, other].map(async member => ({
    member, agent: (await issue(member, ['read'])).agent, before: await inbox(member),
  })));
  assert.deepEqual(recipients.map(r => r.before.map(n => n.body)), [
    ['「合成分享」：保留原文', '「合成分享」：原文'], ['「主題」：隨主題移除', '「主題」：單獨移除'], ['「另一主題」：保留回覆'],
  ]);
  assert.ok(recipients[1].before.find(n => n.notification_id === read.notification_id)?.read_at);
  const removed = new Set<string>();
  for (const [post, owner, excerpts] of [
    [reply, other, [read.body]],
    [topic, author, ['「合成分享」：原文', '「主題」：隨主題移除']],
  ] as const) {
    await expectStatus(remover === 'leader' ? leader : owner, base + '/posts/' + post.post_id + '/remove', {});
    for (const excerpt of excerpts) removed.add(excerpt);
    for (const { member, agent, before } of recipients) {
      const expected = before.map(n => removed.has(n.body) ? { ...n, body: '討論已移除。' } : n);
      for (const reader of [member, agent]) assert.deepEqual(await inbox(reader), expected);
    }
  }
});

test('a failed notification update rolls back forum removal', async () => {
  const [author, leader] = members, id = await object(leader), base = `/shares/${id}/forum`;
  const topic = await expectStatus(author, base + '/topics', { title: '主題', body: '保留' }, 201);
  await pool.query("ALTER TABLE member_notifications ADD CONSTRAINT reject_redaction CHECK (body<>'討論已移除。') NOT VALID");
  try {
    assert.equal((await req(leader, base + '/posts/' + topic.post_id + '/remove', {})).status, 500);
    assert.equal((await expectStatus(leader, base + '/topics/' + topic.post_id, undefined)).body, '保留');
  } finally {
    await pool.query('ALTER TABLE member_notifications DROP CONSTRAINT reject_redaction');
  }
});

test('a failed notification rolls back the new forum topic', async () => {
  const id = await object();
  await pool.query("ALTER TABLE member_notifications ADD CONSTRAINT reject_test_topic CHECK (kind<>'share_forum_topic_created') NOT VALID");
  try {
    await expectStatus(members[1], `/shares/${id}/forum/topics`, { title: '交易', body: '回滾' }, 500, 'internal_error');
    assert.equal((await pool.query('SELECT 1 FROM share_forum_posts WHERE share_id=$1', [id])).rowCount, 0);
  } finally {
    await pool.query('ALTER TABLE member_notifications DROP CONSTRAINT reject_test_topic');
  }
});

test('topics and replies, paging, removal authority, unreachable descendants and counts', async () => {
  const id = await object(), base = `/shares/${id}`, [leader, second, third] = members;
  const topic = await expectStatus(second, base + '/forum/topics', { title: '  主題  ', body: '  純文字 <b>內容</b>  ' }, 201);
  assert.equal(topic.title, '主題'); assert.equal(topic.body, '純文字 <b>內容</b>'); assert.equal(topic.author.user_id, second.user_id);
  const newer = await expectStatus(third, base + '/forum/topics', { title: '較新主題', body: '內容' }, 201);
  const list = await expectStatus(leader, base + '/forum/topics?limit=1', undefined);
  assert.deepEqual(list.items.map((p: any) => p.post_id), [newer.post_id]); assert.equal(list.next_offset, 1);
  assert.equal((await expectStatus(leader, base + '/forum/topics?limit=1&offset=1', undefined)).items[0].post_id, topic.post_id);
  const reply = await expectStatus(leader, base + `/forum/topics/${topic.post_id}/replies`, { body: '回覆一' }, 201);
  const reply2 = await expectStatus(third, base + `/forum/topics/${topic.post_id}/replies`, { body: '回覆二' }, 201);
  await expectStatus(second, base + `/forum/topics/${reply.post_id}/replies`, { body: '不可巢狀' }, 404, 'forum_post_not_found');
  await expectStatus(second, base + `/forum/topics/${reply.post_id}`, undefined, 404, 'forum_post_not_found');
  const detail = await expectStatus(leader, base + `/forum/topics/${topic.post_id}?limit=1`, undefined);
  assert.equal(detail.can_remove, true); assert.equal(detail.replies.next_offset, 1); assert.equal(detail.replies.items[0].post_id, reply.post_id);
  assert.equal((await expectStatus(second, base + `/forum/topics/${topic.post_id}?limit=1&offset=1`, undefined)).replies.items[0].post_id, reply2.post_id);
  assert.equal((await expectStatus(third, base + `/forum/topics/${topic.post_id}`, undefined)).can_remove, false);
  const forbidden = await expectStatus(third, base + `/forum/posts/${reply.post_id}/remove`, {}, 403, 'forum_remove_forbidden');
  assert.equal(forbidden.detail, '只能移除自己的討論或公會長管理的討論。');
  await expectStatus(third, base + `/forum/posts/${reply2.post_id}/remove`, {});
  for (let i = 0; i < 2; i++) assert.deepEqual(await expectStatus(leader, base + `/forum/posts/${reply.post_id}/remove`, {}), { removed: true });
  assert.equal((await expectStatus(second, base + `/forum/topics/${topic.post_id}`, undefined)).replies.items.length, 0);
  assert.equal((await expectStatus(second, base + '/forum/topics', undefined)).items.find((p: any) => p.post_id === topic.post_id).reply_count, 0);
  const child = await expectStatus(third, base + `/forum/topics/${topic.post_id}/replies`, { body: '隱藏的回覆' }, 201);
  await expectStatus(second, base + `/forum/posts/${topic.post_id}/remove`, {});
  await expectStatus(second, base + `/forum/topics/${topic.post_id}`, undefined, 404, 'forum_post_not_found');
  await expectStatus(third, base + `/forum/topics/${topic.post_id}/replies`, { body: '已移除' }, 404, 'forum_post_not_found');
  await expectStatus(third, base + `/forum/posts/${child.post_id}/remove`, {}, 404, 'forum_post_not_found');
  assert.equal((await expectStatus(second, base + '/community', undefined)).forum.topic_count, 1);
  assert.deepEqual((await expectStatus(second, base + '/forum/topics', undefined)).items.map((p: any) => p.post_id), [newer.post_id]);
  // Leader may remove another author's topic; rows remain retained.
  await expectStatus(leader, base + `/forum/posts/${newer.post_id}/remove`, {});
  assert.equal((await pool.query('SELECT * FROM share_forum_posts WHERE share_id=$1', [id])).rowCount, 5);
});

test('missing, hidden, retracted and leaderless objects and foreign members cannot use any community route', async () => {
  const id = await object();
  for (const [path, body] of routes(id)) await expectStatus(foreign, path, body, 404, 'not_found');
  for (const state of ['hidden', 'retracted']) {
    await pool.query('UPDATE shares SET state=$2 WHERE share_id=$1', [id, state]);
    for (const [path, body] of routes(id)) await expectStatus(members[1], path, body, 404, 'not_found');
  }
  const anchor = (await pool.query(`INSERT INTO shares(community_id,kind,canonical_key,canonical_url,title,first_sharer_user_id,state)
    VALUES($1,'link','platform','/','自由工坊',NULL,'published') RETURNING share_id`, [community])).rows[0].share_id;
  for (const target of [anchor, randomUUID()]) for (const [path, body] of routes(target)) await expectStatus(members[1], path, body, 404, 'not_found');
});

test('foreign topics and posts are not accessible through another object', async () => {
  const a = await object(), b = await object();
  const topic = await expectStatus(members[1], `/shares/${a}/forum/topics`, { title: '私有於分享', body: '內容' }, 201);
  for (const [path, body] of routes(b, topic.post_id).slice(6)) await expectStatus(members[1], path, body, 404, 'forum_post_not_found');
});

test('strict bodies, query limits and trimmed text limits', async () => {
  const id = await object();
  const topic = await expectStatus(members[1], `/shares/${id}/forum/topics`, { title: '驗證', body: '內容' }, 201);
  for (const [path, body] of routes(id, topic.post_id)) {
    if (body !== undefined) await expectStatus(members[1], path, { ...body, extra: true }, 422);
    else for (const query of ['?unknown=1', '?limit=0', '?limit=51', '?offset=-1', '?offset=10001']) await expectStatus(members[1], path + query, undefined, 422);
  }
  for (const body of [{ title: ' ', body: '內容' }, { title: 'x'.repeat(121), body: '內容' }, { title: '主題', body: ' ' }, { title: '主題', body: 'x'.repeat(6001) }]) await expectStatus(members[1], `/shares/${id}/forum/topics`, body, 422);
  for (const body of [{ body: ' ' }, { body: 'x'.repeat(6001) }]) await expectStatus(members[1], `/shares/${id}/forum/topics/${topic.post_id}/replies`, body, 422);
});

test('verification accounts are excluded from member and forum lists and counts', async () => {
  const id = await object();
  const testUser = randomUUID();
  await pool.query(`INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,active,onboarding_required)
    SELECT $1,community_id,'object-verification@example.invalid','合成驗證帳號',password_hash,$2,true,false FROM users WHERE user_id=$3`, [testUser, randomUUID(), DEMO_USERS[0].user_id]);
  const demo = await signIn('object-verification@example.invalid');
  await expectStatus(demo, `/shares/${id}/group/join`, {});
  const hidden = await expectStatus(demo, `/shares/${id}/forum/topics`, { title: '測試帳號', body: '內容' }, 201);
  const path = `/shares/${id}/forum/topics/${hidden.post_id}`;
  await expectStatus(members[1], path, undefined, 404, 'forum_post_not_found');
  await expectStatus(members[1], path + '/replies', { body: '回覆' }, 404, 'forum_post_not_found');
  const topic = await expectStatus(members[1], `/shares/${id}/forum/topics`, { title: '會員', body: '內容' }, 201);
  await expectStatus(demo, `/shares/${id}/forum/topics/${topic.post_id}/replies`, { body: '測試回覆' }, 201);
  const overview = await expectStatus(members[1], `/shares/${id}/community`, undefined);
  assert.equal(overview.group.member_count, 1); assert.equal(overview.forum.topic_count, 1);
  assert.equal((await expectStatus(members[1], `/shares/${id}/group/members`, undefined)).items.length, 1);
  assert.equal((await expectStatus(members[1], `/shares/${id}/forum/topics`, undefined)).items.length, 1);
  assert.equal((await expectStatus(members[1], `/shares/${id}/forum/topics/${topic.post_id}`, undefined)).replies.items.length, 0);
});

test('the roster skips inactive members before paging and retains the object page leader', async () => {
  const [leader, inactive, viewer] = members, base = '/shares/' + await object();
  await expectStatus(inactive, base + '/group/join', {});
  await expectStatus(viewer, base + '/group/join', {});
  const { call } = await issue(viewer, ['read', 'react']);
  await pool.query('UPDATE users SET active=false WHERE user_id=ANY($1)', [[inactive.user_id, leader.user_id]]);
  try {
    const overview = await expectStatus(viewer, base + '/community', undefined);
    assert.equal(overview.leader.user_id, leader.user_id);
    const page = await expectStatus(viewer, base + '/group/members?limit=1&offset=1', undefined);
    assert.deepEqual(page.items.map((m: any) => m.user_id), [viewer.user_id]);
    const roster = await expectStatus(viewer, base + '/group/members', undefined);
    assert.deepEqual(roster.items.map((m: any) => m.user_id), [overview.leader.user_id, viewer.user_id]);
    assert.equal(overview.group.member_count, 2);
    assert.equal((await call(base + '/community')).data.group.member_count, 2);
    assert.equal((await call(base + '/group/leave', {})).data.member_count, 1);
    assert.equal((await call(base + '/group/join', {})).data.member_count, 2);
  } finally {
    await pool.query('UPDATE users SET active=true WHERE user_id=ANY($1)', [[inactive.user_id, leader.user_id]]);
  }
});

test('stored blocks filter forum pages and counts both ways without limiting group participation', async () => {
  const [leader, viewer, third] = members, id = await object(), base = `/shares/${id}`, topics = base + '/forum/topics';
  const root = await expectStatus(third, topics, { title: '主題', body: '內容' }, 201);
  const replies = topics + '/' + root.post_id + '/replies';
  const hidden = await expectStatus(leader, topics, { title: '隱藏', body: '內容' }, 201);
  await expectStatus(leader, replies, { body: '隱藏' }, 201);
  await expectStatus(viewer, replies, { body: '保留' }, 201);
  for (const [owner, target] of [[leader, viewer], [viewer, leader]]) {
    await pool.query(`INSERT INTO member_interaction_blocks(community_id,owner_ref,target_ref,state)
      VALUES($1,$2,$3,'active')`, [community, owner.user_id, target.user_id]);
    assert.deepEqual(await expectStatus(viewer, base + '/group/join', {}), { joined: true, member_count: 2 });
    const overview = await expectStatus(viewer, base + '/community', undefined);
    assert.equal(overview.forum.topic_count, 1);
    assert.equal(overview.group.member_count, 2);
    assert.equal(overview.leader.user_id, leader.user_id);
    for (const member of [owner, target]) {
      const roster = await expectStatus(member, base + '/group/members?limit=1', undefined);
      assert.deepEqual(roster.items.map((m: any) => m.user_id), [member.user_id]);
      assert.deepEqual((await expectStatus(member, base + '/group/members?offset=1', undefined)).items, []);
      const { call } = await issue(member, ['read']);
      assert.equal((await call(base + '/community')).data.group.member_count, 2);
      assert.equal((await call(base + '/group/members')).status, 403);
    }
    assert.equal((await expectStatus(third, base + '/group/members', undefined)).items.length, 2);
    const page = await expectStatus(viewer, topics + '?limit=1', undefined);
    assert.equal(page.items[0].post_id, root.post_id);
    assert.equal(page.items[0].reply_count, 1);
    assert.equal(page.next_offset, 1);
    assert.deepEqual((await expectStatus(viewer, topics + '?offset=1', undefined)).items, []);
    const detail = await expectStatus(viewer, topics + '/' + root.post_id + '?limit=1', undefined);
    assert.equal(detail.replies.items[0].body, '保留');
    assert.equal((await expectStatus(third, topics + '/' + root.post_id, undefined)).replies.items.length, 2);
    await expectStatus(viewer, topics + '/' + hidden.post_id, undefined, 404, 'forum_post_not_found');
    await expectStatus(viewer, topics + '/' + hidden.post_id + '/replies', { body: '回覆' }, 404, 'forum_post_not_found');
    const before = await forumNotifications(id);
    const own = await expectStatus(viewer, topics, { title: '我的', body: '內容' }, 201);
    await expectStatus(viewer, topics + '/' + own.post_id + '/replies', { body: '回覆' }, 201);
    assert.deepEqual(await forumNotifications(id), before);
    await expectStatus(leader, topics + '/' + own.post_id, undefined, 404, 'forum_post_not_found');
    await expectStatus(viewer, base + '/forum/posts/' + own.post_id + '/remove', {});
    assert.deepEqual(await forumNotifications(id), before);
    assert.deepEqual(await expectStatus(viewer, base + '/group/leave', {}), { joined: false, member_count: 1 });
    await pool.query("UPDATE member_interaction_blocks SET state='removed' WHERE owner_ref=$1 AND target_ref=$2", [owner.user_id, target.user_id]);
    assert.equal((await expectStatus(viewer, base + '/community', undefined)).forum.topic_count, 2);
  }
});

test('daily cap counts retained removed posts across objects, with Taipei day boundary', async () => {
  const id = await object(), other = await object(), [leader, , member] = members;
  const topic = await expectStatus(leader, `/shares/${other}/forum/topics`, { title: '額度', body: '內容' }, 201);
  await pool.query(`INSERT INTO share_forum_posts(post_id,share_id,community_id,author_user_id,title,body,created_at,removed_at,removed_by_user_id)
    SELECT gen_random_uuid(),$1,$2,$3,'額度','內容',date_trunc('day',now() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei',now(),$3 FROM generate_series(1,100)`, [id, community, member.user_id]);
  for (const [path, body] of [[`/shares/${other}/forum/topics`, { title: '額滿', body: '內容' }], [`/shares/${other}/forum/topics/${topic.post_id}/replies`, { body: '額滿' }]] as const) {
    const r = await expectStatus(member, path, body, 429, 'forum_daily_limit'); assert.equal(r.detail, '今天的討論已達上限。');
  }
  await pool.query(`UPDATE share_forum_posts SET created_at=(date_trunc('day',now() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei')-interval '1 second' WHERE author_user_id=$1`, [member.user_id]);
  await expectStatus(member, `/shares/${id}/forum/topics`, { title: '新一天', body: '內容' }, 201);
});

const grants = [
  ['community', 'GET', 'community', 'read', false],
  ['forum.topics', 'GET', 'forum/topics', 'read', false],
  ['forum.read', 'GET', 'forum/topics/:topic_id', 'read', false],
  ['group.join', 'POST', 'group/join', 'react', false],
  ['group.leave', 'POST', 'group/leave', 'react', false],
  ['forum.create', 'POST', 'forum/topics', 'share', true],
  ['forum.reply', 'POST', 'forum/topics/:topic_id/replies', 'share', true],
] as const;

async function issue(member: Member, scopes = ['read', 'share', 'react', 'rsvp']) {
  const { access_token, connection_id } = await expectStatus(member, '/me/agent-tokens', { name: '合成 Agent', scopes }, 201);
  const agent = { user_id: member.user_id, headers: { Authorization: 'Bearer ' + access_token, 'Content-Type': 'application/json' } };
  return { connection_id, agent, call: (path: string, body?: unknown, key = randomUUID()) => req(agent, path, body, key, enabled) };
}

test('exact seven grants are disabled before scope, key and domain checks, with three browser-only controls', async () => {
  const member = members[0], id = await object(), base = '/shares/' + id;
  const flagged = agentOperations.filter(op => op.featureFlag === 'FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED');
  assert.equal(flagged.length, grants.length);
  for (const [name, method, path, scope, publishes] of grants) {
    const op = flagged.find(op => op.id === 'shares.' + name);
    assert.ok(op && op.granted !== false);
    assert.deepEqual([op.method, op.route, op.screen, op.scope, !!op.publicItem], [method, '/api/v1/shares/:share_id/' + path, 'shares', scope, publishes]);
  }
  const disabled = createApp(pool, origin, 'local', { agentObjectCommunityEnabled: false });
  for (const host of [app, disabled, enabled]) {
    const { connection_id, agent } = await issue(member, host === enabled ? undefined : ['read', 'share']);
    for (const [path, body] of [...routes(id), [base + '/category', { guild_key: null }]] as const) {
      const method = body === undefined ? 'GET' : 'POST';
      const onlyBrowser = /members$|remove$|category$/.test(path);
      if (onlyBrowser) assert.equal(agentOperations.some(op => op.method === method && new RegExp('^' + op.route.replace(/:[a-z_]+/g, '[^/]+') + '$').test('/api/v1' + path)), false);
      if (!onlyBrowser && host === enabled) continue;
      const response = await host.request(origin + '/api/v1' + path, { method, headers: agent.headers, body: JSON.stringify(body) });
      assert.equal(response.status, onlyBrowser ? 403 : 404);
      assert.equal((await response.json() as any).code, onlyBrowser ? 'scope_required' : 'not_found');
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
    for (const table of ['agent_daily_usage', 'agent_publications', 'agent_pending_publications']) {
      assert.equal((await pool.query(`SELECT 1 FROM ${table} WHERE connection_id=$1`, [connection_id])).rowCount, 0);
    }
    assert.equal((await pool.query("SELECT 1 FROM command_receipts WHERE operation LIKE $1", ['%' + connection_id + '%'])).rowCount, 0);
    assert.equal((await host.request(origin + '/api/v1' + base + '/community')).status, 401);
    assert.equal((await req(member, base + '/community', undefined, randomUUID(), host)).status, 200);
    for (const [header, value] of [['Origin', 'https://example.com'], ['X-CSRF-Token', 'wrong']]) {
      const bad = { ...member, headers: { ...member.headers, [header]: value } };
      assert.equal((await req(bad, base + '/group/join', {}, randomUUID(), host)).status, 403);
    }
  }
  for (const table of ['share_forum_posts', 'share_group_members']) {
    assert.equal((await pool.query(`SELECT 1 FROM ${table} WHERE share_id=$1`, [id])).rowCount, 0);
  }
});

test('approved Agent forum writes notify through the same service as browser writes', async () => {
  const id = await object(), topics = `/shares/${id}/forum/topics`, [leader, author, other] = members;
  const root = await expectStatus(author, topics, { title: '討論', body: '原文' }, 201);
  const agent = await issue(other, ['share']);
  await pool.query('UPDATE agent_token_connections SET public_confirmed_at=now() WHERE connection_id=$1', [agent.connection_id]);
  const topic = await agent.call(topics, { title: 'Agent 主題', body: '新文' });
  const reply = await agent.call(topics + '/' + root.post_id + '/replies', { body: 'Agent 回覆' });
  assert.deepEqual([topic.status, reply.status], [201, 201]);
  assert.deepEqual((await forumNotifications(id)).map(n => [n.source_key, n.recipient_ref]), [
    ['share-topic:' + root.post_id, leader.user_id],
    ['share-topic:' + topic.data.post_id, leader.user_id],
    ['share-reply:' + reply.data.post_id, author.user_id],
  ]);
});

test('a known visible object has the member audience without expanding Agent discovery or endorsing it', async () => {
  const [leader, member, third] = members, id = await object(), base = '/shares/' + id, topics = base + '/forum/topics';
  const { call } = await issue(member), owner = await issue(leader);
  const root = await expectStatus(third, topics, { title: '討論', body: '內容' }, 201);
  const detail = topics + '/' + root.post_id;
  for (const author of [leader, third]) await expectStatus(author, detail + '/replies', { body: author.user_id }, 201);
  for (const path of [base + '/community', topics + '?limit=1', detail + '?limit=1&offset=1']) {
    assert.deepEqual(await call(path), await req(member, path));
  }
  assert.deepEqual(await owner.call(base + '/community'), await req(leader, base + '/community'));
  assert.equal((await owner.call(base + '/group/leave', {})).data.code, 'object_leader_cannot_leave');
  for (const action of ['join', 'join', 'leave', 'join']) {
    const joined = action === 'join';
    assert.deepEqual((await call(base + '/group/' + action, {})).data, { joined, member_count: joined ? 2 : 1 });
  }
  assert.equal((await call(base)).status, 404);
  assert.equal((await call(base + '/links', {})).status, 404);
  assert.equal((await call('/shares')).data.items.some((i: any) => i.share_id === id), false);
  assert.equal((await call(base + '/community?audience=default')).status, 422);
  assert.equal((await call(topics + '?limit=51')).status, 422);
  assert.equal((await call(detail + '?offset=10001')).status, 422);
  assert.equal((await (await issue(foreign)).call(base + '/community')).status, 404);
  const url = (await pool.query('SELECT canonical_url FROM shares WHERE share_id=$1', [id])).rows[0].canonical_url;
  assert.equal((await expectStatus(member, '/shares', { kind: 'link', url, manual_title: '共同分享' })).share_id, id);
  assert.equal((await expectStatus(member, base + '/retract', {})).state, 'published');
  assert.equal((await call('/shares')).data.items.some((i: any) => i.share_id === id), false);
  assert.equal((await call(base + '/community')).status, 200);
  await pool.query("INSERT INTO member_interaction_blocks(community_id,owner_ref,target_ref,state) VALUES($1,$2,$3,'active')", [community, third.user_id, member.user_id]);
  for (const path of [base + '/community', topics, detail]) assert.deepEqual(await call(path), await req(member, path));
  assert.equal((await call(detail)).data.code, 'forum_post_not_found');
});

test('two connections race the last Taipei slot across objects and only the winner spends UTC quota', async () => {
  const [leader, , member] = members, id = await object(), other = await object();
  const topics = `/shares/${id}/forum/topics`, root = await expectStatus(leader, topics, { title: '討論', body: '內容' }, 201);
  const body = { title: '發文', body: '測試' }, replies = topics + '/' + root.post_id + '/replies';
  const a = await issue(member, ['share']), b = await issue(member, ['share']);
  const ids = [a.connection_id, b.connection_id];
  await pool.query('UPDATE agent_token_connections SET public_confirmed_at=now() WHERE connection_id=ANY($1)', [ids]);
  await expectStatus(member, replies, { body: '本人' }, 201);
  await pool.query(`INSERT INTO share_forum_posts(post_id,share_id,community_id,author_user_id,title,body,removed_at,removed_by_user_id)
    SELECT gen_random_uuid(),$1,$2,$3,'移除','仍計入',now(),$3 FROM generate_series(1,99-(
      SELECT count(*)::int FROM share_forum_posts WHERE author_user_id=$3 AND created_at>=date_trunc('day',now() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei'))`,
    [other, community, member.user_id]);
  const race = await Promise.all([a.call(`/shares/${other}/forum/topics`, body), b.call(replies, { body: '回覆' })]);
  assert.deepEqual(race.map(r => r.status).sort(), [201, 429]);
  assert.equal(race.find(r => r.status === 429)!.data.code, 'forum_daily_limit');
  assert.equal((await pool.query('SELECT sum(public_items)::int n FROM agent_daily_usage WHERE connection_id=ANY($1)', [ids])).rows[0].n, 1);
  assert.equal((await pool.query('SELECT 1 FROM agent_publications WHERE connection_id=ANY($1)', [ids])).rowCount, 1);
  await pool.query(`UPDATE share_forum_posts SET created_at=(date_trunc('day',now() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei')-interval '1 second' WHERE author_user_id=$1`, [member.user_id]);
  assert.equal((await a.call(topics, body)).status, 201);
  assert.equal((await pool.query('SELECT sum(public_items)::int n FROM agent_daily_usage WHERE connection_id=ANY($1)', [ids])).rows[0].n, 2);
});
