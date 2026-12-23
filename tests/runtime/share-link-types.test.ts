// Typed outside links retain their canonical object identity and first-sharer classification.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { migrate } from '../../scripts/database.js';
import { seedLocal, DEMO_USERS, DEMO_PASSWORD } from '../../packages/testing/seed.js';
import { createApp } from '../../apps/platform-api/src/app.js';
import {SHARE_LINK_TYPES} from '../../modules/shares/types.js';

const url = process.env.TEST_DATABASE_URL;
assert.ok(url, 'Set an isolated TEST_DATABASE_URL');
const schema = `fp_link_types_${randomUUID().replaceAll('-', '')}`;
const admin = new Pool({ connectionString: url });
const pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
const origin = 'http://127.0.0.1:4310';
const app = createApp(pool, origin, 'local', { linkPreviewFetch: async () => { return new Response('<title>Synthetic outside link</title>', {headers:{'Content-Type':'text/html'}}); } });
const GUILD = 'guild_marketing';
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

async function json(response: Response, status = 200) {
  const body = await response.json() as any;
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}
const post = (member: Member, path: string, body: unknown) => app.request(origin + '/api/v1' + path, {method:'POST',headers:{...member.headers,'Idempotency-Key':randomUUID()},body:JSON.stringify(body)});

test('outside types and an untyped link appear on page, feed and community', async () => {
  for (const type of [...SHARE_LINK_TYPES,undefined]) {
    const body = {kind:'link',url:link('typed'),...(type?{link_type:type}:{}),guild_key:GUILD};
    await json(await post(members[0], '/shares/preview', body));
    const created = await json(await share(members[0], body));
    const page = await json(await read(members[0], `/shares/${created.share_id}`));
    assert.equal(page.link_type, type??null);
    assert.equal(page.object_type, type??'link');
    const community = await json(await read(members[0], `/shares/${created.share_id}/community`));
    assert.equal(community.object_type, type??'link');
    const feed = await json(await read(members[0], '/shares?limit=50'));
    const item = feed.items.find((item:any) => item.share_id===created.share_id);
    assert.equal(item.object_type, type??'link'); assert.equal(item.guild_key,GUILD);
  }
});

test('repository resolution and platform events refuse link_type on creation and preview', async () => {
  const event = await json(await post(members[0], '/events', {title:'Synthetic event',description:'交流',starts_at:new Date(Date.now()+86400000).toISOString(),ends_at:new Date(Date.now()+90000000).toISOString(),mode:'online',location:'線上',capacity:30,visibility:'open'}),201);
  for (const body of [{url:'https://github.com/example/synthetic',link_type:'game'}, {kind:'event',ref_id:event.event_id,link_type:'game'}, {kind:'event',event:{title:'Synthetic inline event'},link_type:'game'}]) {
    for (const path of ['/shares','/shares/preview']) {
      const refused = await json(await post(members[0],path,body),422);
      assert.equal(refused.code,'link_type_not_allowed');
      assert.equal(refused.detail,'只有外部連結可以標示類型。');
    }
  }
});

test('a co-sharer keeps the first type, including an originally untyped link', async () => {
  for (const type of ['game',undefined]) {
    const body = {kind:'link',url:link('repeat'),manual_title:'Synthetic link',...(type?{link_type:type}:{})};
    const first = await json(await share(members[0],body));
    const second = await json(await share(members[1],{...body,link_type:'product'}));
    assert.equal(second.share_id,first.share_id); assert.equal(second.created,false);
    const page = await json(await read(members[1],`/shares/${first.share_id}`));
    assert.equal(page.link_type,type??null); assert.equal(page.sharers.length,2);
  }
});

test('SQL CHECK rejects non-link and unknown types; retained identity refuses updates', async () => {
  const community = (await pool.query('SELECT community_id FROM users WHERE user_id=$1',[DEMO_USERS[0].user_id])).rows[0].community_id;
  for (const [kind,type] of [['event','game'],['link','nope']]) await assert.rejects(pool.query(`INSERT INTO shares(community_id,kind,canonical_key,canonical_url,title,link_type,ref_table,ref_id) VALUES($1,$2,$3,$4,'Synthetic',$5,$6,$7)`,[community,kind,randomUUID(),link('sql'),type,kind==='event'?'community_events':null,kind==='event'?randomUUID():null]),{code:'23514',constraint:'shares_link_type'});
  const created = await json(await share(members[0],{kind:'link',url:link('immutable'),manual_title:'Immutable',link_type:'game'}));
  await assert.rejects(pool.query("UPDATE shares SET link_type='product' WHERE share_id=$1",[created.share_id]),/share identity is immutable/);
  assert.equal((await pool.query('SELECT link_type FROM shares WHERE share_id=$1',[created.share_id])).rows[0].link_type,'game');
});

test('type filter returns only games and refuses unknown values', async () => {
  const created = await json(await share(members[0],{kind:'link',url:link('filter'),manual_title:'Game',link_type:'game'}));
  const feed = await json(await read(members[0],'/shares?type=game'));
  assert.ok(feed.items.some((item:any)=>item.share_id===created.share_id));
  assert.ok(feed.items.every((item:any)=>item.object_type==='game'));
  await json(await read(members[0],'/shares?type=nope'),422);
});

test('an agent credential creates a typed link through the existing share operation', async () => {
  const issued = await json(await post(members[0],'/me/agent-tokens',{name:'Synthetic typed link agent',scopes:['read','share']}),201);
  const body={kind:'link',url:link('agent'),link_type:'game'},key=randomUUID();
  const send=()=>app.request(origin+'/api/v1/shares',{method:'POST',headers:{Authorization:'Bearer '+issued.access_token,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});
  assert.equal((await json(await send(),202)).code,'pending_member');
  const listed=await json(await read(members[0],'/me/agent-tokens'));
  const proposal=listed.items.find((item:any)=>item.connection_id===issued.connection_id).pending_publication;
  await json(await post(members[0],`/me/agent-tokens/${issued.connection_id}/confirm`,{request_sha256:proposal.request_sha256}));
  const created = await json(await send());
  assert.equal((await json(await read(members[0],`/shares/${created.share_id}`))).object_type,'game');
});
