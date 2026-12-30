import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Client,Pool} from 'pg';
import {MessageUnreadSchema} from '../../packages/shared/message-unread.js';
import {createPool,LOCAL_DATABASE_URL,transaction,type Command} from '../../packages/db/index.js';
import {Problem} from '../../packages/shared/problem.js';
import {migrate} from '../../scripts/database.js';
import {seedLocal,DEMO_USERS,DEMO_PASSWORD,DEMO_COMMUNITY} from '../../packages/testing/seed.js';
import {createApp} from '../../apps/platform-api/src/app.js';
import {login,type Actor} from '../../modules/identity-membership/service.js';
import {notifyMember,type NotifyMemberInput} from '../../modules/member-communications/notifications.js';
import {
  listNotifications,markNotificationRead,readMessageUnread,listConversations,conversationMessages,conversationReceipts,conversationActivity,sendDirectMessage,markConversationRead,
} from '../../modules/member-communications/service.js';

const origin='http://127.0.0.1:4310',databaseUrl=process.env.TEST_DATABASE_URL??LOCAL_DATABASE_URL;
const schema=`fp_member_comms_${process.pid}_${Date.now()}`,database=createPool(databaseUrl);
const pool=new Pool({connectionString:databaseUrl,options:`-c search_path=${schema}`,max:12});
const app=createApp(pool,origin);
type Session={cookie:string;csrf:string;user_id:string};
const [A,B,C]=DEMO_USERS.map(user=>user.user_id);
before(async()=>{await database.query(`CREATE SCHEMA ${schema}`);await migrate(pool);});
after(async()=>{await pool.end();await database.query(`DROP SCHEMA ${schema} CASCADE`);await database.end();});
beforeEach(async()=>{await pool.query('TRUNCATE communities,login_attempts,auth_rate_limits CASCADE');await seedLocal(pool);});

async function request(path:string,session?:Session,body?:unknown,options:{key?:string;csrf?:string;ifMatch?:string}={}){
  const headers:Record<string,string>={Origin:origin,...(session?{Cookie:session.cookie,'X-CSRF-Token':options.csrf??session.csrf}:{})};
  if(body!==undefined){headers['Content-Type']='application/json';if(options.key!=='')headers['Idempotency-Key']=options.key??randomUUID();if(options.ifMatch)headers['If-Match']=options.ifMatch;}
  const response=await app.request(origin+'/api/v1'+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,data:await response.json() as any};
}
async function signIn(email:string):Promise<Session>{
  const response=await app.request(origin+'/api/v1/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email,password:DEMO_PASSWORD})});
  const data=await response.json() as any;assert.equal(response.status,200,JSON.stringify(data));
  return {cookie:response.headers.get('set-cookie')!.split(';')[0],csrf:data.csrf_token,user_id:data.user.user_id};
}
const signInAll=()=>Promise.all(DEMO_USERS.map(user=>signIn(user.email)));
/** Synthetic member sharing the demo password hash; not a real person. */
async function extraMember(label:string,community=DEMO_COMMUNITY,state:{ready?:boolean}={}){
  const id=randomUUID(),email=`${label}-${id.slice(0,8)}@example.invalid`;
  if(community!==DEMO_COMMUNITY)await pool.query('INSERT INTO communities VALUES($1,$2) ON CONFLICT DO NOTHING',[community,'合成的其他社群']);
  await pool.query(`INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,onboarding_required)
    SELECT $1,$2,$3,$4,password_hash,$5,$6 FROM users WHERE user_id=$7`,[id,community,email,`合成會員${label}`,randomUUID(),state.ready===false,A]);
  return {id,email};
}
const notice=(recipient:string,overrides:Partial<NotifyMemberInput>={}):NotifyMemberInput=>({community_id:DEMO_COMMUNITY,recipient_ref:recipient,kind:'friend_request',source_key:`test/${randomUUID()}`,title:'合成通知',body:'合成內容',action:{tab:'members',resource_id:B},...overrides});
const notify=(input:NotifyMemberInput)=>transaction(pool,q=>notifyMember(q,input));
const count=async(sql:string,values:unknown[]=[])=>(await pool.query(`SELECT count(*)::int AS n FROM ${sql}`,values)).rows[0].n as number;
const noPrivate=(data:unknown)=>{const text=JSON.stringify(data);for(const needle of ['@local.test','@example.invalid','password','csrf','token_hash','email'])assert.ok(!text.includes(needle),`leaked ${needle}: ${text}`);};

test('direct-message pages, search and conversation previews retain microsecond chronology',async()=>{
  const a=await signIn(DEMO_USERS[0].email),path=`/me/conversations/${B}/messages`;
  const older='ffffffff-ffff-4fff-8fff-ffffffffffff',newer='00000000-0000-4000-8000-000000000001';
  await pool.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body,created_at)
    VALUES($1,$3,$4,$5,'合成 microsecond earlier','2026-10-04T00:00:00.123001Z'),
      ($2,$3,$4,$5,'合成 microsecond later','2026-10-04T00:00:00.123999Z')`,[older,newer,DEMO_COMMUNITY,B,A]);
  const latest=await request(`${path}?limit=1`,a),previous=await request(`${path}?limit=1&offset=1`,a);
  assert.equal(latest.status,200);assert.equal(previous.status,200);
  assert.deepEqual([latest.data.items[0].message_id,previous.data.items[0].message_id],[newer,older]);
  assert.deepEqual([latest.data.items[0].created_at,previous.data.items[0].created_at],
    ['2026-10-04T00:00:00.123999Z','2026-10-04T00:00:00.123001Z']);
  assert.equal(latest.data.next_offset,1);assert.equal(previous.data.next_offset,null);
  const search=await request(`${path}/search?q=microsecond&limit=1`,a);assert.equal(search.status,200);
  assert.equal(search.data.items[0].message_id,newer);assert.equal(search.data.items[0].created_at,latest.data.items[0].created_at);
  const searchOlder=await request(`${path}/search?q=microsecond&limit=1&cursor=${search.data.next_cursor}`,a);
  assert.equal(searchOlder.status,200);assert.equal(searchOlder.data.items[0].message_id,older);
  assert.equal(searchOlder.data.items[0].created_at,previous.data.items[0].created_at);assert.equal(searchOlder.data.next_cursor,null);
  const conversations=await request('/me/conversations',a);assert.equal(conversations.status,200);
  assert.equal(conversations.data.items[0].last_message.message_id,newer);
  assert.equal(conversations.data.items[0].last_message.created_at,latest.data.items[0].created_at);
  assert.equal(await count('member_direct_messages WHERE read_at IS NOT NULL'),0);assert.equal(await count('command_receipts'),0);
});

test('direct-message send ACK and original-key replay retain the stored microsecond time',async()=>{
  const a=await signIn(DEMO_USERS[0].email),path=`/me/conversations/${B}/messages`,key=randomUUID(),body={body:'合成 microsecond ACK'};
  const sent=await request(path,a,body,{key});assert.equal(sent.status,201);
  const stored=(await pool.query<{created_at:string}>(`SELECT to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
    FROM member_direct_messages WHERE message_id=$1`,[sent.data.message_id])).rows[0];
  assert.equal(sent.data.created_at,stored.created_at);
  await pool.query(`UPDATE member_direct_messages SET created_at='2026-10-04T00:00:00.123456Z' WHERE message_id=$1`,[sent.data.message_id]);
  const replay=await request(path,a,body,{key});assert.equal(replay.status,201);
  assert.equal(replay.data.message_id,sent.data.message_id);assert.equal(replay.data.created_at,'2026-10-04T00:00:00.123456Z');
  assert.equal(await count('member_direct_messages'),1);assert.equal(await count('command_receipts'),1);
});

test('conversation search finds older literal text with stable ties and never marks it read',async()=>{
  const [a]=await signInAll(),ids:string[]=[];
  for(let i=0;i<26;i++){
    const id=randomUUID();ids.push(id);
    await pool.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body,created_at)
      VALUES($1,$2,$3,$4,$5,timestamptz '2026-10-07T00:00:00.123456Z')`,[id,DEMO_COMMUNITY,B,A,`合成 Partner 100%_\\ 訊息 ${i}`]);
  }
  await pool.query('INSERT INTO member_direct_messages(community_id,sender_ref,recipient_ref,body) VALUES($1,$2,$3,$4)',[DEMO_COMMUNITY,C,B,'其他人的 Partner 100%_\\']);
  const path=`/me/conversations/${B}/messages/search`,query=new URLSearchParams({q:'100%_\\',limit:'10'});
  const first=await request(`${path}?${query}`,a);assert.equal(first.status,200,JSON.stringify(first.data));
  const expected=ids.sort().reverse();assert.deepEqual(first.data.items.map((item:any)=>item.message_id),expected.slice(0,10));
  const newer=(await pool.query(`INSERT INTO member_direct_messages(community_id,sender_ref,recipient_ref,body,created_at)
    VALUES($1,$2,$3,$4,timestamptz '2026-10-08T00:00:00Z') RETURNING message_id`,[DEMO_COMMUNITY,B,A,'較新的 Partner 100%_\\'])).rows[0].message_id;
  const all=[...first.data.items];let cursor=first.data.next_cursor;
  while(cursor){query.set('cursor',cursor);const next=await request(`${path}?${query}`,a);assert.equal(next.status,200);all.push(...next.data.items);cursor=next.data.next_cursor;}
  assert.deepEqual(all.map(item=>item.message_id),expected);assert.equal(all.some(item=>item.message_id===newer),false);
  assert.equal((await request(`${path}?q=partner`,a)).data.items.length,20);
  assert.equal((await request(`${path}?q=其他人的`,a)).data.items.length,0);
  assert.equal(await count('member_direct_messages WHERE read_at IS NOT NULL'),0);assert.equal(await count('command_receipts'),0);noPrivate(first.data);
});

test('conversation search rejects foreign cursors, unavailable identities and invalid queries',async()=>{
  const [a]=await signInAll(),path=`/me/conversations/${B}/messages/search`;
  const foreign=(await pool.query('INSERT INTO member_direct_messages(community_id,sender_ref,recipient_ref,body) VALUES($1,$2,$3,$4) RETURNING message_id',[DEMO_COMMUNITY,B,C,'合成外部對話'])).rows[0].message_id;
  assert.equal((await request(`${path}?q=合成&cursor=${foreign}`,a)).status,404);
  for(const query of ['q=','q=%20','q='+ 'a'.repeat(101),'q=a&limit=51','q=a&cursor=bad','q=a&extra=1'])assert.equal((await request(`${path}?${query}`,a)).status,422,query);
  assert.equal((await request(`${path}?q=合成`)).status,401);
  const other=await extraMember('search-foreign',randomUUID());
  assert.equal((await request(`/me/conversations/${other.id}/messages/search?q=合成`,a)).status,404);
  await pool.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1',[A]);
  assert.equal((await request(`${path}?q=合成`,a)).status,401);
});

test('one bulk inbox command clears all pages and incoming DMs while preserving history and other members',async()=>{
  const [a,b]=await signInAll();
  for(let n=0;n<27;n++)await notify(notice(A));
  await notify(notice(B));
  await request(`/me/conversations/${A}/messages`,b,{body:'給 A 的未讀訊息'});
  await request(`/me/conversations/${B}/messages`,a,{body:'給 B 的未讀訊息'});
  const first=await request('/me/inbox/read-all',a,{});assert.equal(first.status,200,JSON.stringify(first.data));
  assert.equal(first.data.notifications_updated,27);assert.equal(first.data.direct_messages_updated,1);
  assert.equal((await request('/me/notifications',a)).data.unread_count,0);
  assert.equal((await request('/me/conversations',a)).data.unread_count,0);
  assert.equal((await request('/me/notifications',b)).data.unread_count,1);
  assert.equal((await request('/me/conversations',b)).data.unread_count,1);
  assert.equal(await count('member_notifications'),28);assert.equal(await count('member_direct_messages'),2);noPrivate(first.data);
});

test('notification-only bulk read preserves chats, member isolation and later arrivals on replay',async()=>{
  const [a,b]=await signInAll(),key=randomUUID(),path='/me/inbox/read-all';
  for(let n=0;n<27;n++)await notify(notice(A));await notify(notice(B));
  await request(`/me/conversations/${A}/messages`,b,{body:'通知已讀不應清除這則私訊'});
  await request('/me/channels/world/world/messages',b,{body:'通知已讀不應清除世界聊天'});
  const chatBefore=(await request('/me/channels?kind=world',a)).data.unread_count;
  const first=await request(path,a,{scope:'notifications'},{key});assert.equal(first.status,200);
  assert.deepEqual(first.data,{notifications_updated:27,direct_messages_updated:0,channels_updated:0});
  assert.equal((await request('/me/conversations',a)).data.unread_count,1);
  assert.equal((await request('/me/channels?kind=world',a)).data.unread_count,chatBefore);assert.ok(chatBefore>0);
  assert.equal((await request('/me/notifications',b)).data.unread_count,1);
  await notify(notice(A));assert.deepEqual((await request(path,a,{scope:'notifications'},{key})).data,first.data);
  assert.equal((await request('/me/notifications',a)).data.unread_count,1);
  assert.equal((await request(path,a,{},{key})).status,409);
  assert.equal((await request(path,a,{scope:'everything'})).status,422);
  await pool.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1',[A]);
  assert.equal((await request(path,a,{scope:'notifications'},{key})).status,401);
});

test('bulk inbox replay cannot clear new arrivals and revoked sessions cannot replay it',async()=>{
  const [a,b]=await signInAll(),key=randomUUID();
  await notify(notice(A));
  const first=await request('/me/inbox/read-all',a,{},{key});assert.equal(first.status,200);
  await notify(notice(A));await request(`/me/conversations/${A}/messages`,b,{body:'第一次標記後的新訊息'});
  const replay=await request('/me/inbox/read-all',a,{},{key});assert.deepEqual(replay.data,first.data);
  assert.equal((await request('/me/notifications',a)).data.unread_count,1);
  assert.equal((await request('/me/conversations',a)).data.unread_count,1);
  await pool.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1',[A]);
  assert.equal((await request('/me/inbox/read-all',a,{},{key})).status,401);
});

test('bulk inbox denies missing authentication, CSRF, key, unfinished onboarding and actor overrides',async()=>{
  const [a]=await signInAll();await notify(notice(A));
  assert.equal((await request('/me/inbox/read-all',undefined,{})).status,401);
  assert.equal((await request('/me/inbox/read-all',a,{},{csrf:'wrong'})).status,403);
  assert.equal((await request('/me/inbox/read-all',a,{},{key:''})).status,400);
  assert.equal((await request('/me/inbox/read-all',a,{recipient_ref:B})).status,422);
  const pending=await extraMember('bulk-pending',DEMO_COMMUNITY,{ready:false});
  assert.equal((await request('/me/inbox/read-all',await signIn(pending.email),{})).status,403);
  assert.equal((await request('/me/notifications',a)).data.unread_count,1);
});

test('notification inbox pages newest first with stable ties, counts unread across pages and GET never marks read',async()=>{
  const [a,b]=await signInAll();
  const ids:string[]=[];for(let i=0;i<5;i++)ids.push((await notify(notice(A,{title:`通知 ${i}`})))!.notification_id);
  await notify(notice(B));
  await pool.query("UPDATE member_notifications SET created_at=timestamptz '2026-09-01T00:00:00Z'+make_interval(mins=>$2) WHERE notification_id=ANY($1)",[ids.slice(0,3),0]);
  await pool.query("UPDATE member_notifications SET created_at=timestamptz '2026-09-02T00:00:00Z' WHERE notification_id=ANY($1)",[ids.slice(3)]);
  const first=await request('/me/notifications?limit=2',a),second=await request('/me/notifications?limit=2&offset=2',a),third=await request('/me/notifications?limit=2&offset=4',a);
  for(const page of [first,second,third]){assert.equal(page.status,200,JSON.stringify(page.data));assert.equal(page.data.unread_count,5);assert.deepEqual(Object.keys(page.data).sort(),['items','next_offset','unread_count']);}
  assert.equal(first.data.next_offset,2);assert.equal(second.data.next_offset,4);assert.equal(third.data.next_offset,null);
  const all=[...first.data.items,...second.data.items,...third.data.items],expected=[...[ids[3],ids[4]].sort().reverse(),...ids.slice(0,3).sort().reverse()];
  assert.deepEqual(all.map((n:any)=>n.notification_id),expected);
  const item=all[0];assert.deepEqual(Object.keys(item).sort(),['action','body','created_at','kind','notification_id','read_at','title']);
  assert.equal(item.created_at,'2026-09-02T00:00:00.000Z');assert.equal(item.read_at,null);assert.deepEqual(item.action,{tab:'members',resource_id:B});
  assert.equal(await count("member_notifications WHERE read_at IS NOT NULL"),0);
  assert.equal((await request('/me/notifications',b)).data.items.length,1);noPrivate(first.data);
  for(const query of ['limit=0','limit=51','offset=-1','offset=10001','limit=abc','unknown=1']){const bad=await request(`/me/notifications?${query}`,a);assert.equal(bad.status,422,query);}
  const incomplete=await extraMember('onboarding',DEMO_COMMUNITY,{ready:false}),pending=await signIn(incomplete.email);
  assert.equal((await request('/me/notifications',pending)).data.code,'onboarding_required');
});

test('marking a notification read is own-recipient only, idempotent, replay-safe and needs CSRF plus Idempotency-Key',async()=>{
  const [a,b]=await signInAll();
  const own=(await notify(notice(A)))!.notification_id,other=(await notify(notice(A)))!.notification_id,foreign=(await notify(notice(B)))!.notification_id;
  const key=randomUUID(),path=`/me/notifications/${own}/read`;
  assert.equal((await request(path,a,{},{key:''})).data.code,'idempotency_required');
  assert.equal((await request(path,a,{},{csrf:'x'.repeat(43)})).data.code,'csrf_rejected');
  assert.equal((await request(path,a,{extra:true})).status,422);assert.equal(await count('member_notifications WHERE read_at IS NOT NULL'),0);
  const first=await request(path,a,{},{key});assert.equal(first.status,200,JSON.stringify(first.data));
  assert.deepEqual(Object.keys(first.data).sort(),['notification_id','read_at']);assert.equal(first.data.notification_id,own);assert.match(first.data.read_at,/Z$/);
  assert.deepEqual((await request(path,a,{},{key})).data,first.data);
  assert.equal((await request(path,a,{},{key,ifMatch:'"3"'})).data.code,'idempotency_conflict');
  assert.equal((await request(path,a,{})).data.read_at,first.data.read_at);
  assert.equal((await request(`/me/notifications/${own.toUpperCase()}/read`,a,{})).data.read_at,first.data.read_at);
  // Another member's or an unknown notification is indistinguishable and untouched.
  assert.equal((await request(`/me/notifications/${foreign}/read`,a,{})).status,404);assert.equal((await request(`/me/notifications/${randomUUID()}/read`,a,{})).status,404);
  assert.equal((await request('/me/notifications/not-a-uuid/read',a,{})).status,422);
  assert.equal((await pool.query('SELECT read_at FROM member_notifications WHERE notification_id=$1',[foreign])).rows[0].read_at,null);
  const list=await request('/me/notifications',a);assert.equal(list.data.unread_count,1);assert.equal(list.data.items.find((n:any)=>n.notification_id===other).read_at,null);
  assert.equal((await request('/me/notifications',b)).data.unread_count,1);
});

test('a notification arriving while its read waits for the session is not read before it was created',async()=>{
  const [a]=await signInAll(),id=randomUUID(),blocker=await pool.connect();
  let pending:ReturnType<typeof request>|undefined;
  try{
    const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number;
    await blocker.query('BEGIN');
    await blocker.query('SELECT token_hash FROM sessions WHERE user_id=$1 FOR UPDATE',[A]);
    pending=request(`/me/notifications/${id}/read`,a,{});
    await waitUntilBlocked(pid,1,[pending]);
    // The command transaction already started; this notice arrives afterwards.
    await pool.query(`INSERT INTO member_notifications(notification_id,community_id,recipient_ref,kind,source_key,title,body)
      VALUES($1,$2,$3,'friend_request',$4,'合成通知','session 等待期間才到達')`,[id,DEMO_COMMUNITY,A,`test/${id}`]);
    await blocker.query('COMMIT');
    const response=await pending;
    assert.equal(response.status,200,JSON.stringify(response.data));
    const stored=(await pool.query('SELECT read_at,read_at>=created_at AS chronological FROM member_notifications WHERE notification_id=$1',[id])).rows[0];
    assert.equal(stored.chronological,true,'first read must not predate notification creation');
    assert.equal(response.data.read_at,stored.read_at.toISOString());
    assert.equal((await request('/me/notifications',a)).data.unread_count,0);
  }finally{
    await blocker.query('ROLLBACK').catch(()=>{});blocker.release();
    await pending?.catch(()=>{});
  }
});

test('a first notification read takes its timestamp after waiting for the notification row',async()=>{
  const [a]=await signInAll(),id=(await notify(notice(A)))!.notification_id,blocker=await pool.connect();
  let pending:ReturnType<typeof request>|undefined;
  try{
    const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number;
    await blocker.query('BEGIN');
    await blocker.query('SELECT notification_id FROM member_notifications WHERE notification_id=$1 FOR UPDATE',[id]);
    pending=request(`/me/notifications/${id}/read`,a,{});
    await waitUntilBlocked(pid,1,[pending]);
    const releaseAt=(await blocker.query('SELECT clock_timestamp()::text AS at')).rows[0].at as string;
    await blocker.query('COMMIT');
    const response=await pending;
    assert.equal(response.status,200,JSON.stringify(response.data));
    const stored=(await pool.query('SELECT read_at>=$2::timestamptz AS after_wait FROM member_notifications WHERE notification_id=$1',[id,releaseAt])).rows[0];
    assert.equal(stored.after_wait,true,'first read must use the post-row-wait mutation clock');
  }finally{
    await blocker.query('ROLLBACK').catch(()=>{});blocker.release();
    await pending?.catch(()=>{});
  }
});

test('notifyMember rejects arbitrary actions, extra fields and cross-community recipients, and deduplicates by source key',async()=>{
  const outsider=await extraMember('outside',randomUUID());
  const bad:Partial<NotifyMemberInput>[]=[
    {action:{tab:'members',resource_id:'https://example.invalid/phish'}},
    {action:{tab:'guilds',resource_id:'javascript:alert(1)'}},
    {action:{tab:'external',resource_id:null} as any},
    {action:{tab:'members',resource_id:null,href:'/x'} as any},
    {extra:'field'} as any,
    {kind:'direct_message' as any},{title:'  '},{body:'x'.repeat(2001)},{source_key:''},
  ];
  for(const overrides of bad)await assert.rejects(notify(notice(A,overrides)),/notification_input_invalid/,JSON.stringify(overrides));
  await assert.rejects(notify(notice(outsider.id)),/notification_recipient_outside_community/);
  await assert.rejects(notify(notice(randomUUID())),/notification_recipient_outside_community/);
  assert.equal(await count('member_notifications'),0);
  const source='dedup/one',first=await notify(notice(A,{source_key:source})),again=await notify(notice(A,{source_key:source,title:'不同標題'}));
  assert.ok(first);assert.equal(again,null);assert.equal(await count('member_notifications WHERE source_key=$1',[source]),1);
  assert.ok(await notify(notice(B,{source_key:source})),'same source key for another recipient is separate');
  assert.ok(await notify(notice(A,{action:{tab:'guilds',resource_id:'guild_custom_'+'Ab'.repeat(16)}})));
  assert.ok(await notify(notice(A,{action:null})));
});

test('direct messages: compose with a ready member, trimmed plain text, idempotent 201 and strict validation',async()=>{
  const [a,b]=await signInAll(),path=`/me/conversations/${B}/messages`;
  const empty=await request(path,a);assert.equal(empty.status,200,JSON.stringify(empty.data));
  assert.deepEqual({can_send:empty.data.can_send,items:empty.data.items,next_offset:empty.data.next_offset,unread_count:empty.data.unread_count},{can_send:true,items:[],next_offset:null,unread_count:0});
  assert.equal(empty.data.participant.user_id,B);
  assert.equal(empty.data.participant.display_name,DEMO_USERS[1].display_name);
  assert.equal(empty.data.participant.avatar_url,null);
  assert.equal(empty.data.participant.is_online,true);
  assert.ok(Number.isFinite(Date.parse(empty.data.participant.last_seen_at)));
  const key=randomUUID(),text='  <b>你好</b> [連結](https://example.invalid)\r\n第二行  ';
  const sent=await request(path,a,{body:text},{key});assert.equal(sent.status,201,JSON.stringify(sent.data));
  assert.deepEqual(Object.keys(sent.data).sort(),['body','created_at','message_id','read_at','recipient_ref','retracted_at','sender_ref']);
  assert.equal(sent.data.body,'<b>你好</b> [連結](https://example.invalid)\n第二行');assert.equal(sent.data.sender_ref,A);assert.equal(sent.data.recipient_ref,B);assert.equal(sent.data.read_at,null);
  const replay=await request(path,a,{body:text},{key});assert.equal(replay.status,201);assert.deepEqual(replay.data,sent.data);
  assert.equal((await request(path,a,{body:'不同內容'},{key})).data.code,'idempotency_conflict');
  assert.equal(await count('member_direct_messages'),1);
  // The receipt stores only the id: message text never enters command receipts or journals.
  assert.equal(await count("command_receipts WHERE response::text LIKE '%你好%'"),0);assert.equal(await count("transition_journal WHERE data::text LIKE '%你好%'"),0);
  assert.equal(await count('member_notifications'),0,'direct messages do not create notifications');
  for(const body of [{body:''},{body:'  \n '},{body:'字'.repeat(2001)},{body:'a\u0000b'},{body:42},{},{body:'hi',sender_ref:B},{body:'hi',recipient_ref:C}]){
    const rejected=await request(path,a,body);assert.equal(rejected.status,422,JSON.stringify(body));
  }
  assert.equal((await request(path,a,{body:'字'.repeat(2000)})).status,201);assert.equal((await request(path,a,{body:'😀'.repeat(2000)})).status,201);
  assert.equal((await request(path,a,{body:'no csrf'},{csrf:'y'.repeat(43)})).data.code,'csrf_rejected');
  assert.equal((await request(path,a,{body:'no key'},{key:''})).data.code,'idempotency_required');
  assert.equal((await request(`/me/conversations/${A}/messages`,a,{body:'self'})).data.code,'self_conversation');
  assert.equal((await request(`/me/conversations/${A}/messages`,a)).data.code,'self_conversation');
  assert.equal((await request('/me/conversations/nope/messages',a)).status,422);
  assert.equal((await request(`${path}?limit=51`,a)).status,422);assert.equal((await request(`${path}?before=x`,a)).status,422);
  assert.equal(await count('member_direct_messages'),3);
  const inbox=await request('/me/conversations',b);assert.equal(inbox.data.unread_count,3);noPrivate(inbox.data);
});

test('direct messages reject unauthenticated, cross-community, unready and disabled members without history',async()=>{
  const [a]=await signInAll();
  const outsider=await extraMember('outside',randomUUID()),unready=await extraMember('unready',DEMO_COMMUNITY,{ready:false}),disabled=await extraMember('disabled');
  await pool.query('UPDATE users SET active=false WHERE user_id=$1',[disabled.id]);
  for(const id of [outsider.id,unready.id,disabled.id,randomUUID()]){
    assert.equal((await request(`/me/conversations/${id}/messages`,a)).status,404,id);
    assert.equal((await request(`/me/conversations/${id}/activity`,a)).status,404,id);
    assert.equal((await request(`/me/conversations/${id}/messages`,a,{body:'hello'})).status,404,id);
    assert.equal((await request(`/me/conversations/${id}/read`,a,{})).status,404,id);
  }
  const anonymous=await app.request(origin+`/api/v1/me/conversations/${B}/messages`,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify({body:'hi'})});
  assert.equal(anonymous.status,401);
  const unreadySender=await signIn(unready.email);assert.equal((await request(`/me/conversations/${B}/messages`,unreadySender,{body:'hi'})).data.code,'onboarding_required');
  // A session for a since-disabled sender is rejected before any write.
  const suspended=await extraMember('suspended'),session=await signIn(suspended.email);await pool.query('UPDATE users SET active=false WHERE user_id=$1',[suspended.id]);
  assert.equal((await request(`/me/conversations/${B}/messages`,session,{body:'hi'})).status,401);
  assert.equal(await count('member_direct_messages'),0);
});

test('body-free private activity detects new messages and read changes without exposing text or writing state',async()=>{
  const [a,b]=await signInAll(),path=`/me/conversations/${B}/activity`;
  assert.deepEqual((await request(path,a)).data,{last_message_id:null,unread_count:0,can_send:true,last_outgoing:null,retraction_count:'0'});
  const sent=await request(`/me/conversations/${A}/messages`,b,{body:'私密正文不傳入更新檢查'});assert.equal(sent.status,201);
  const state=async()=>(await pool.query('SELECT (SELECT count(*) FROM command_receipts)::int AS receipts,(SELECT count(*) FROM member_direct_messages WHERE read_at IS NOT NULL)::int AS read')).rows[0];
  const before=await state(),activity=await request(path,a);assert.equal(activity.status,200);assert.deepEqual(activity.data,{last_message_id:sent.data.message_id,unread_count:1,can_send:true,last_outgoing:null,retraction_count:'0'});noPrivate(activity.data);assert.deepEqual(await state(),before);
  await request(`/me/conversations/${B}/read`,a,{});assert.equal((await request(path,a)).data.unread_count,0);
  const outgoing=await request(`/me/conversations/${B}/messages`,a,{body:'回覆正文也不進入檢查'});
  assert.deepEqual((await request(path,a)).data.last_outgoing,{message_id:outgoing.data.message_id,read_at:null});
  await request(`/me/conversations/${A}/read`,b,{});
  const readActivity=(await request(path,a)).data;
  assert.equal(readActivity.last_message_id,outgoing.data.message_id);assert.equal(readActivity.last_outgoing.message_id,outgoing.data.message_id);
  assert.ok(readActivity.last_outgoing.read_at);assert.equal(JSON.stringify(readActivity).includes('正文'),false);noPrivate(readActivity);
  await pool.query('UPDATE users SET active=false WHERE user_id=$1',[B]);assert.equal((await request(path,a)).data.can_send,false);
  assert.equal((await request(path)).status,401);assert.equal((await request(path+'?extra=1',a)).status,422);
  assert.equal((await request(path+'?after_sequence=-1',a)).status,422);assert.equal((await request(path+'?after_sequence=9223372036854775808',a)).status,422);
  assert.equal((await request(`/me/conversations/${A}/activity`,a)).status,422);
});

test('conversations show only own pairs sorted by latest message, with per-pair and total unread counts and read marking',async()=>{
  const [a,b,c]=await signInAll();
  const send=(from:Session,to:string,body:string)=>request(`/me/conversations/${to}/messages`,from,{body}).then(r=>{assert.equal(r.status,201,JSON.stringify(r.data));return r.data;});
  await send(a,B,'A1');await send(a,B,'A2');await send(c,B,'C1');await send(b,A,'B1');
  const ofB=await request('/me/conversations',b);assert.equal(ofB.data.unread_count,3);
  assert.deepEqual(ofB.data.items.map((i:any)=>[i.participant.user_id,i.last_message.body,i.unread_count,i.can_send]),[[A,'B1',2,true],[C,'C1',1,true]]);
  assert.deepEqual(Object.keys(ofB.data.items[0]).sort(),['can_send','last_message','participant','unread_count']);
  const ofA=await request('/me/conversations',a);assert.equal(ofA.data.unread_count,1);assert.deepEqual(ofA.data.items.map((i:any)=>i.participant.user_id),[B]);
  assert.ok(!JSON.stringify(ofA.data).includes('C1'));noPrivate(ofA.data);
  // A has no history with C: the thread is empty, never another pair's messages.
  const aWithC=await request(`/me/conversations/${C}/messages`,a);assert.deepEqual(aWithC.data.items,[]);assert.equal(aWithC.data.unread_count,0);
  const thread=await request(`/me/conversations/${A}/messages`,b);assert.deepEqual(thread.data.items.map((m:any)=>m.body),['B1','A2','A1']);assert.equal(thread.data.unread_count,2);
  assert.equal((await request('/me/conversations',b)).data.unread_count,3,'GET does not mark read');
  const key=randomUUID(),read=await request(`/me/conversations/${A}/read`,b,{},{key});assert.equal(read.status,200,JSON.stringify(read.data));
  assert.deepEqual(Object.keys(read.data).sort(),['read_at','updated_count','user_id']);assert.equal(read.data.user_id,A);assert.equal(read.data.updated_count,2);
  assert.deepEqual((await request(`/me/conversations/${A}/read`,b,{},{key})).data,read.data);
  assert.equal((await request(`/me/conversations/${A}/read`,b,{})).data.updated_count,0);
  assert.equal((await request(`/me/conversations/${A}/read`,b,{nope:1})).status,422);
  const after=await request('/me/conversations',b);assert.equal(after.data.unread_count,1);assert.deepEqual(after.data.items.map((i:any)=>i.unread_count),[0,1]);
  // Marking is directional: B's message to A stays unread for A; A sees its own sent messages as read by B.
  const aThread=await request(`/me/conversations/${B}/messages`,a);assert.equal(aThread.data.unread_count,1);
  assert.deepEqual(aThread.data.items.map((m:any)=>[m.body,m.read_at===null]),[['B1',true],['A2',false],['A1',false]]);
  assert.equal((await request(`/me/conversations/${C}/read`,a,{})).data.updated_count,0);
  assert.equal((await pool.query("SELECT read_at FROM member_direct_messages WHERE body='C1'")).rows[0].read_at,null);
});

for(const bounded of [false,true]){
 test(`DM read clock follows a session wait for ${bounded?'displayed boundary':'legacy empty body'}`,async()=>{
  const [a]=await signInAll(),id=randomUUID(),blocker=await pool.connect();
  let pending:ReturnType<typeof request>|undefined;
  try{
    const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number;
    await blocker.query('BEGIN');
    await blocker.query('SELECT token_hash FROM sessions WHERE user_id=$1 FOR UPDATE',[A]);
    pending=request(`/me/conversations/${B}/read`,a,bounded?{through_message_id:id}:{});
    await waitUntilBlocked(pid,1,[pending]);
    await pool.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body,created_at)
      VALUES($1,$2,$3,$4,'session 等待期間才到達',clock_timestamp())`,[id,DEMO_COMMUNITY,B,A]);
    await blocker.query('COMMIT');
    const response=await pending;assert.equal(response.status,200,JSON.stringify(response.data));assert.equal(response.data.updated_count,1);
    const stored=(await pool.query('SELECT read_at,read_at>=created_at AS chronological FROM member_direct_messages WHERE message_id=$1',[id])).rows[0];
    assert.equal(stored.chronological,true,'read time must not precede a message that arrived while the command waited');
    assert.equal(response.data.read_at,stored.read_at.toISOString());
  }finally{
    await blocker.query('ROLLBACK');blocker.release();await pending?.catch(()=>{});
  }
 });
}

test('DM read clock is one stamp after all eligible row locks, without consuming later arrivals on replay',async()=>{
  const [a]=await signInAll(),ids=[randomUUID(),randomUUID()].sort(),later=randomUUID(),key=randomUUID(),blocker=await pool.connect();
  const path=`/me/conversations/${B}/read`,body={through_message_id:ids[1]};
  let pending:ReturnType<typeof request>|undefined;
  try{
    await pool.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body,created_at)
      SELECT message_id,$2,$3,$4,'共用已讀時間的合成訊息',now() FROM unnest($1::uuid[]) AS message_id`,[ids,DEMO_COMMUNITY,B,A]);
    const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number;
    await blocker.query('BEGIN');
    await blocker.query('SELECT message_id FROM member_direct_messages WHERE message_id=$1 FOR UPDATE',[ids[1]]);
    pending=request(path,a,body,{key});await waitUntilBlocked(pid,1,[pending]);
    await pool.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body,created_at)
      VALUES($1,$2,$3,$4,'顯示邊界之後的新訊息',clock_timestamp())`,[later,DEMO_COMMUNITY,B,A]);
    const releaseAt=(await blocker.query('SELECT clock_timestamp()::text AS at')).rows[0].at as string;
    await blocker.query('COMMIT');
    const response=await pending;assert.equal(response.status,200,JSON.stringify(response.data));assert.equal(response.data.updated_count,2);
    const stored=(await pool.query(`SELECT count(DISTINCT read_at)::int AS stamps,bool_and(read_at>=$2::timestamptz) AS after_wait,
      min(read_at) AS read_at FROM member_direct_messages WHERE message_id=ANY($1::uuid[])`,[ids,releaseAt])).rows[0];
    assert.equal(stored.after_wait,true,'every changed row uses a clock sampled after the last eligible lock');
    assert.equal(stored.stamps,1);assert.equal(response.data.read_at,stored.read_at.toISOString());
    assert.deepEqual((await request(path,a,body,{key})).data,response.data);
    assert.equal((await request(path,a,body)).data.updated_count,0,'an already read boundary still returns a zero-row receipt');
    assert.equal((await pool.query('SELECT read_at FROM member_direct_messages WHERE message_id=$1',[later])).rows[0].read_at,null);
    assert.equal((await request(`/me/conversations/${B}/messages`,a)).data.unread_count,1);
  }finally{
    await blocker.query('ROLLBACK');blocker.release();await pending?.catch(()=>{});
  }
});

test('DM read clock and bulk inbox read complete without opposing row-lock deadlocks',async()=>{
  const [a]=await signInAll(),ids=['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'];
  const first=await pool.connect(),second=await pool.connect(),pending:ReturnType<typeof request>[]=[];
  async function waitForGraph(condition:()=>Promise<boolean>){
    const deadline=performance.now()+10000;
    while(performance.now()<deadline){
      if(await condition())return;
      await new Promise<void>(resolve=>setImmediate(resolve));
    }
    assert.fail('concurrent inbox requests did not reach the controlled row-lock graph');
  }
  try{
    // Heap insertion order opposes the thread's message-id lock order.
    for(const id of [...ids].reverse())await pool.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body,created_at)
      VALUES($1,$2,$3,$4,'並行已讀的合成訊息',clock_timestamp())`,[id,DEMO_COMMUNITY,B,A]);
    const firstPid=(await first.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number;
    const secondPid=(await second.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number;
    await first.query('BEGIN');await first.query('SELECT message_id FROM member_direct_messages WHERE message_id=$1 FOR UPDATE',[ids[1]]);
    await second.query('BEGIN');await second.query('SELECT message_id FROM member_direct_messages WHERE message_id=$1 FOR UPDATE',[ids[0]]);
    const bulk=request('/me/inbox/read-all',a,{});pending.push(bulk);await waitUntilBlocked(firstPid,1,pending);
    const bulkPid=(await pool.query('SELECT pid FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[firstPid])).rows[0].pid as number;
    const thread=request(`/me/conversations/${B}/read`,a,{through_message_id:ids[0]});pending.push(thread);
    await waitForGraph(async()=>(await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE $1=ANY(pg_blocking_pids(pid)) OR $2=ANY(pg_blocking_pids(pid)) OR $3=ANY(pg_blocking_pids(pid))`,[firstPid,secondPid,bulkPid])).rows[0].n>=2);
    await second.query('COMMIT');
    await waitForGraph(async()=>(await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE pid<>$1 AND ($1=ANY(pg_blocking_pids(pid)) OR $2=ANY(pg_blocking_pids(pid)))`,[bulkPid,firstPid])).rows[0].n>=1);
    await first.query('COMMIT');
    const [allRead,threadRead]=await Promise.all(pending);
    assert.equal(allRead.status,200,JSON.stringify(allRead.data));assert.equal(threadRead.status,200,JSON.stringify(threadRead.data));
    assert.equal(allRead.data.direct_messages_updated,2);assert.equal(threadRead.data.updated_count,0);
    assert.equal(await count('member_direct_messages WHERE message_id=ANY($1::uuid[]) AND read_at IS NULL',[ids]),0);
  }finally{
    await first.query('ROLLBACK');await second.query('ROLLBACK');first.release();second.release();await Promise.allSettled(pending);
  }
});

test('snapshot-bounded private reads preserve later arrivals, other peers and stable timestamp ties',async()=>{
  const [a,b,c]=await signInAll(),path=`/me/conversations/${A}/read`;
  const sent=[];
  for(let i=0;i<3;i++)sent.push((await request(`/me/conversations/${B}/messages`,a,{body:`boundary ${i}`})).data);
  const ids=sent.map(item=>item.message_id).sort();
  await pool.query("UPDATE member_direct_messages SET created_at=timestamptz '2026-09-24T09:00:00Z' WHERE message_id=ANY($1)",[ids]);
  const foreign=(await request(`/me/conversations/${B}/messages`,c,{body:'another peer'})).data;
  const outsidePair=(await request(`/me/conversations/${C}/messages`,a,{body:'another pair'})).data;
  const key=randomUUID(),body={through_message_id:ids[1]};
  assert.equal((await request(path,b,body,{key:''})).data.code,'idempotency_required');
  assert.equal((await request(path,b,body,{csrf:'x'.repeat(43)})).data.code,'csrf_rejected');
  for(const invalid of [{through_message_id:'invalid'},{through_message_id:1},{...body,read_at:'now'}])assert.equal((await request(path,b,invalid)).status,422);
  for(const unavailable of [foreign.message_id,outsidePair.message_id,randomUUID()])assert.equal((await request(path,b,{through_message_id:unavailable})).status,404);
  assert.equal(await count('member_direct_messages WHERE read_at IS NOT NULL'),0);
  const first=await request(path,b,body,{key});assert.equal(first.status,200,JSON.stringify(first.data));assert.equal(first.data.updated_count,2);
  assert.deepEqual((await request(path,b,body,{key})).data,first.data);
  assert.equal((await request(path,b,{through_message_id:ids[2]},{key})).data.code,'idempotency_conflict');
  const rows=(await pool.query('SELECT message_id,read_at FROM member_direct_messages WHERE message_id=ANY($1) ORDER BY message_id',[ids])).rows;
  assert.deepEqual(rows.map(row=>row.read_at!==null),[true,true,false]);
  assert.equal((await request(`/me/conversations/${A}/messages`,b)).data.unread_count,1);
  assert.equal((await request('/me/conversations',b)).data.unread_count,2);
  assert.equal((await request(path,b,{through_message_id:ids[0]})).data.updated_count,0,'older boundary never consumes the newer message');
  const later=(await request(`/me/conversations/${B}/messages`,a,{body:'arrived after snapshot'})).data;
  assert.equal((await request(path,b,body)).data.updated_count,0,'a new command still uses the displayed boundary');
  assert.equal((await pool.query('SELECT read_at FROM member_direct_messages WHERE message_id=$1',[later.message_id])).rows[0].read_at,null);
  // An own outgoing bubble is also a valid displayed pair boundary.
  const outgoing=(await request(`/me/conversations/${A}/messages`,b,{body:'viewer reply'})).data;
  assert.equal((await request(path,b,{through_message_id:outgoing.message_id})).data.updated_count,2);
  assert.equal((await pool.query('SELECT read_at FROM member_direct_messages WHERE message_id=$1',[foreign.message_id])).rows[0].read_at,null);
  assert.equal((await request(path,b,{})).data.updated_count,0,'legacy empty-body command is still supported');
});

test('message and conversation pages are stable and counts stay constant across pages',async()=>{
  const [a,b,c]=await signInAll();const extra=await extraMember('peer'),d=await signIn(extra.email);
  for(let i=0;i<5;i++)assert.equal((await request(`/me/conversations/${B}/messages`,a,{body:`m${i}`})).status,201);
  await request(`/me/conversations/${B}/messages`,c,{body:'from c'});await request(`/me/conversations/${B}/messages`,d,{body:'from d'});
  const pages=[];for(let offset=0;offset!==null;){const page=await request(`/me/conversations/${A}/messages?limit=2&offset=${offset}`,b);assert.equal(page.data.unread_count,5);pages.push(page.data);offset=page.data.next_offset;}
  assert.equal(pages.length,3);assert.deepEqual(pages.flatMap(p=>p.items.map((m:any)=>m.body)),['m4','m3','m2','m1','m0']);
  const first=await request('/me/conversations?limit=2',b),second=await request('/me/conversations?limit=2&offset=2',b);
  assert.equal(first.data.next_offset,2);assert.equal(second.data.next_offset,null);assert.equal(first.data.unread_count,7);assert.equal(second.data.unread_count,7);
  assert.deepEqual([...first.data.items,...second.data.items].map((i:any)=>i.participant.user_id),[extra.id,C,A]);
  assert.equal((await request('/me/conversations?offset=10001',b)).status,422);
});

test('history with a now disabled or unready peer stays readable but cannot send',async()=>{
  const [a,b]=await signInAll();
  await request(`/me/conversations/${B}/messages`,a,{body:'before'});await request(`/me/conversations/${A}/messages`,b,{body:'reply'});
  await pool.query('INSERT INTO member_avatars(user_id,community_id,image_bytes) VALUES($1,$2,$3)',[B,DEMO_COMMUNITY,Buffer.from('synthetic')]);
  assert.match((await request('/me/conversations',a)).data.items[0].participant.avatar_url,new RegExp(`^/api/v1/members/${B}/avatar\\?v=`));
  for(const change of ['UPDATE users SET active=false WHERE user_id=$1','UPDATE users SET active=true,onboarding_required=true,onboarding_completed_at=NULL WHERE user_id=$1']){
    await pool.query(change,[B]);
    const list=await request('/me/conversations',a);assert.equal(list.data.items[0].can_send,false);assert.equal(list.data.items[0].participant.avatar_url,null);
    const thread=await request(`/me/conversations/${B}/messages`,a);assert.equal(thread.status,200);assert.equal(thread.data.can_send,false);assert.equal(thread.data.items.length,2);
    assert.equal((await request(`/me/conversations/${B}/messages`,a,{body:'after'})).data.code,'recipient_unavailable');
    const read=await request(`/me/conversations/${B}/read`,a,{});assert.equal(read.status,200);
  }
  assert.equal(await count('member_direct_messages'),2);
});

for(const historyCount of [0,250]){
 test(`direct sender budget admits message 20 and rejects 21 with ${historyCount} old rows and unrelated activity`,async()=>{
  const a=await signIn(DEMO_USERS[0].email),otherCommunity=randomUUID(),path=`/me/conversations/${B}/messages`;
  await pool.query('INSERT INTO communities VALUES($1,$2)',[otherCommunity,'合成的其他社群']);
  const seedMessages=(community:string,sender:string,recipient:string,n:number,age:number)=>pool.query(`
    INSERT INTO member_direct_messages(community_id,sender_ref,recipient_ref,body,created_at)
    SELECT $1,$2,$3,'合成限流歷史',clock_timestamp()-make_interval(secs=>$5) FROM generate_series(1,$4::int)`,
    [community,sender,recipient,n,age]);
  await seedMessages(DEMO_COMMUNITY,A,B,historyCount,120);
  await seedMessages(DEMO_COMMUNITY,B,A,25,-60);
  // Synthetic historical rows for this same sender in another community must
  // not spend the current community's budget, even when their timestamps lead.
  await seedMessages(otherCommunity,A,B,25,-60);
  await seedMessages(DEMO_COMMUNITY,A,C,19,0);
  const sent=await request(path,a,{body:'第二十則'});assert.equal(sent.status,201,JSON.stringify(sent.data));
  const limited=await request(`/me/conversations/${C}/messages`,a,{body:'第二十一則'});
  assert.equal(limited.status,429,JSON.stringify(limited.data));assert.equal(limited.data.code,'message_rate_limited');
  assert.equal(await count('member_direct_messages WHERE community_id=$1 AND sender_ref=$2',[DEMO_COMMUNITY,A]),historyCount+20);
  assert.equal(await count('command_receipts'),1,'a rejected send must not leave a receipt');
 });
}

test('direct sender budget uses the decision clock after an observed advisory wait crosses the 60-second window',async()=>{
  const a=await signIn(DEMO_USERS[0].email),path=`/me/conversations/${B}/messages`,blocker=await pool.connect();
  let pending:ReturnType<typeof request>|undefined,settled=false;
  try{
    const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number;
    await blocker.query('BEGIN');
    await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`direct-message-sender/${DEMO_COMMUNITY}/${A}`]);
    pending=request(path,a,{body:'等待窗口過後的私訊'});pending.then(()=>{settled=true;},()=>{settled=true;});
    await waitUntilBlocked(pid,1,[pending]);
    const waiter=(await pool.query(`SELECT xact_start::text AS started FROM pg_stat_activity
      WHERE $1=ANY(pg_blocking_pids(pid)) AND wait_event_type='Lock' AND wait_event='advisory'`,[pid])).rows[0];
    assert.ok(waiter,'the real send must wait on the exact sender advisory lock');
    // Seed only after observing the wait. The DB supplies all timestamps, so
    // slow request setup cannot miss the boundary and no JS clock is involved.
    const seeded=(await pool.query(`WITH stamp AS MATERIALIZED (SELECT clock_timestamp() AS at), inserted AS (
      INSERT INTO member_direct_messages(community_id,sender_ref,recipient_ref,body,created_at)
      SELECT $1,$2,$3,'等待期間到期的合成訊息',at-interval '59 seconds' FROM stamp CROSS JOIN generate_series(1,20)
      RETURNING created_at)
      SELECT min(created_at)::text AS created_at,count(*)::int AS n,
        bool_and(created_at>$4::timestamptz-interval '60 seconds') AS inside_transaction_window FROM inserted`,
      [DEMO_COMMUNITY,A,B,waiter.started])).rows[0];
    assert.equal(seeded.n,20);assert.equal(seeded.inside_transaction_window,true,'now() would still count all 20');
    await pool.query("SELECT pg_sleep_until($1::timestamptz+interval '60 seconds')",[seeded.created_at]);
    assert.equal(await count("member_direct_messages WHERE community_id=$1 AND sender_ref=$2 AND created_at>clock_timestamp()-interval '60 seconds'",[DEMO_COMMUNITY,A]),0);
    assert.equal(settled,false,'the sender lock must remain held while the rows age out');
    await blocker.query('COMMIT');
    const sent=await pending;assert.equal(sent.status,201,JSON.stringify(sent.data));
    assert.equal(await count('member_direct_messages WHERE community_id=$1 AND sender_ref=$2',[DEMO_COMMUNITY,A]),21);
    assert.equal(await count('command_receipts'),1);
  }finally{
    await blocker.query('ROLLBACK').catch(()=>{});blocker.release();await pending?.catch(()=>{});
  }
});

test('per-sender rate limit holds under concurrency and replays are neither counted nor blocked',async()=>{
  const [a,b]=await signInAll(),path=`/me/conversations/${B}/messages`,firstKey=randomUUID();
  const first=await request(path,a,{body:'first'},{key:firstKey});assert.equal(first.status,201);
  const results=await Promise.all(Array.from({length:24},(_,i)=>request(path,a,{body:`burst ${i}`})));
  assert.equal(results.filter(r=>r.status===201).length,19);assert.equal(results.filter(r=>r.status===429).length,5);
  assert.ok(results.filter(r=>r.status===429).every(r=>r.data.code==='message_rate_limited'));
  assert.equal(await count('member_direct_messages WHERE sender_ref=$1',[A]),20);
  const replay=await request(path,a,{body:'first'},{key:firstKey});assert.equal(replay.status,201);assert.deepEqual(replay.data,first.data);
  assert.equal((await request(path,a,{body:'over'})).status,429);
  // Budgets are per sender, and reciprocal concurrent sends do not deadlock.
  const both=await Promise.all([request(`/me/conversations/${A}/messages`,b,{body:'reply'}),request(path,a,{body:'still limited'})]);
  assert.deepEqual(both.map(r=>r.status),[201,429]);
  await pool.query("UPDATE member_direct_messages SET created_at=created_at-interval '61 seconds' WHERE sender_ref=$1",[A]);
  assert.equal((await request(path,a,{body:'window passed'})).status,201);
});

test('reciprocal concurrent sends between two members all succeed',async()=>{
  const [a,b]=await signInAll();
  const results=await Promise.all(Array.from({length:10},(_,i)=>i%2?request(`/me/conversations/${A}/messages`,b,{body:`b${i}`}):request(`/me/conversations/${B}/messages`,a,{body:`a${i}`})));
  assert.ok(results.every(r=>r.status===201),JSON.stringify(results.map(r=>r.data)));
  assert.equal((await request(`/me/conversations/${B}/messages?limit=50`,a)).data.items.length,10);
});

// ---------- service-layer authority: a captured Actor is never trusted ----------
const actorOf=async(email:string)=>(await login(pool,email,DEMO_PASSWORD)).actor;
const cmd=(actor:Actor,operation:string,body:unknown={},key:string=randomUUID()):Command=>({actor,operation,key,body});
const privateReads=(actor:Actor)=>({
  listNotifications:()=>listNotifications(pool,actor,{}),
  listConversations:()=>listConversations(pool,actor,{}),
  rawMessageUnread:()=>readMessageUnread(pool,actor,null),
  filteredMessageUnread:()=>readMessageUnread(pool,actor,new Date()),
  conversationMessages:()=>conversationMessages(pool,actor,B,{}),
  conversationActivity:()=>conversationActivity(pool,actor,B,{}),
  conversationReceipts:()=>conversationReceipts(pool,actor,B,{message_ids:"00000000-0000-4000-8000-000000000099"}),
});
async function rejectsWith(run:()=>Promise<unknown>,status:number,code:string,label:string){
  let resolved=false;
  try{await run();resolved=true;}
  catch(error){assert.ok(error instanceof Problem,`${label}: expected Problem, got ${(error as any)?.code??error}`);assert.deepEqual([error.status,error.code],[status,code],label);}
  assert.ok(!resolved,`${label}: resolved (disclosed data) instead of ${status} ${code}`);
}
const setReady=(id:string,ready:boolean)=>pool.query('UPDATE users SET onboarding_required=$2,onboarding_completed_at=CASE WHEN $2 THEN NULL ELSE onboarding_completed_at END WHERE user_id=$1',[id,!ready]);

test('message-unread matches the badge sources with raw, muted and quiet channel counts',async()=>{
  const viewer=await signIn(DEMO_USERS[0].email),verification=await extraMember('verification');
  const filtered=createApp(pool,origin,'local',{notificationPreferencesEnabled:true,now:()=>new Date('2026-10-08T16:00:00Z')});
  const get=async(host:typeof app,path:string)=>{
    const response=await host.request(origin+'/api/v1/me/'+path,{headers:{Origin:origin,Cookie:viewer.cookie}});
    assert.equal(response.status,200,path);
    return response.json();
  };
  await pool.query(`INSERT INTO member_direct_messages(community_id,sender_ref,recipient_ref,body,read_at,retracted_at) VALUES
    ($1,$3,$2,'unread',NULL,NULL),($1,$3,$2,'read',now(),NULL),($1,$3,$2,'withdrawn',NULL,now()),
    ($1,$4,$2,'blocked history',NULL,NULL),($1,$2,$3,'outgoing',NULL,NULL)`,[DEMO_COMMUNITY,A,B,C]);
  await pool.query("INSERT INTO member_interaction_blocks(community_id,owner_ref,target_ref,state) VALUES($1,$2,$3,'active')",[DEMO_COMMUNITY,A,C]);
  await pool.query(`INSERT INTO positioning_profession_memberships(membership_id,community_id,user_id,guild_key,state)
    VALUES(gen_random_uuid(),$1,$2,'guild_ai_vibe','active')`,[DEMO_COMMUNITY,A]);
  await pool.query(`INSERT INTO member_chat_channels(community_id,kind,channel_key,last_sequence)
    VALUES($1,'guild','guild_ai_vibe',1),($1,'world','world',2)`,[DEMO_COMMUNITY]);
  await pool.query(`INSERT INTO member_channel_messages(community_id,kind,channel_key,sequence,sender_ref,body)
    VALUES($1,'guild','guild_ai_vibe',1,$2,'muted'),($1,'world','world',1,$3,'verification only')`,[DEMO_COMMUNITY,B,verification.id]);
  await pool.query(`INSERT INTO member_notification_preferences(community_id,owner_user_id,muted_channel_ids)
    VALUES($1,$2,'{guild:guild_ai_vibe}')`,[DEMO_COMMUNITY,A]);

  async function parity(world:number,quiet:boolean){
    const unread=async(path:string)=>(await get(app,path+'limit=1&offset=0') as {unread_count:number}).unread_count;
    const direct=await unread('conversations?');
    const raw={direct,guild:await unread('channels?kind=guild&'),squad:await unread('channels?kind=squad&'),world:await unread('channels?kind=world&')};
    assert.deepEqual(raw,{direct:2,guild:1,squad:0,world});
    assert.deepEqual(MessageUnreadSchema.parse(await get(app,'message-unread')),raw);
    const reminders=await get(filtered,'notification-preferences/channel-reminders');
    assert.deepEqual(reminders,{guild:0,squad:0,world:quiet?0:world});
    assert.deepEqual(MessageUnreadSchema.parse(await get(filtered,'message-unread')),{direct,...reminders});
  }
  await parity(0,false);
  await pool.query(`INSERT INTO member_channel_messages(community_id,kind,channel_key,sequence,sender_ref,body)
    VALUES($1,'world','world',2,$2,'visible')`,[DEMO_COMMUNITY,B]);
  await parity(1,false);
  await pool.query('UPDATE member_notification_preferences SET quiet_enabled=true WHERE owner_user_id=$1',[A]);
  await parity(1,true);
  // Everyone eligible has a world room. A revoked viewer loses both reads.
  await pool.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1',[A]);
  for(const path of ['/me/channels?kind=world','/me/message-unread'])assert.equal((await request(path,viewer)).status,401);
});

test('message-unread uses one authenticated snapshot and checks the clock after the counts',async t=>{
  const actor=await actorOf(DEMO_USERS[0].email);
  const queries=t.mock.method(Client.prototype,'query');
  for(const time of [null,new Date()]){
    queries.mock.resetCalls();
    assert.deepEqual(await readMessageUnread(pool,actor,time),{direct:0,guild:0,squad:0,world:0});
    const statements=queries.mock.calls.map(call=>String(call.arguments[0]));
    assert.equal(statements.length,time?12:13);
    assert.equal(statements[0],'BEGIN ISOLATION LEVEL REPEATABLE READ');
    assert.match(statements.at(-2)!,/expires_at>clock_timestamp\(\)/);
    assert.equal(statements.at(-1),'COMMIT');
    assert.equal(statements.filter(sql=>sql.includes('member_direct_messages')).length,1);
    assert.equal(statements.filter(sql=>sql.includes('member_channel_messages')).length,time?1:3);
  }
});

test('direct service reads and read marks recheck live account, session, community and onboarding instead of a captured Actor',async()=>{
  const email=DEMO_USERS[0].email,b=await actorOf(DEMO_USERS[1].email),outsideCommunity=randomUUID();
  await pool.query('INSERT INTO communities VALUES($1,$2)',[outsideCommunity,'合成的其他社群']);
  const noticeId=(await notify(notice(A)))!.notification_id;
  let a=await actorOf(email);
  await sendDirectMessage(pool,cmd(a,'send',{body:'合成私訊'}),B);await sendDirectMessage(pool,cmd(b,'send',{body:'合成回覆'}),A);
  // A valid captured actor still reads everything.
  const live=privateReads(a);
  assert.equal((await live.listNotifications()).items.length,1);assert.equal((await live.listConversations()).items.length,1);assert.equal((await live.conversationMessages()).items.length,2);
  // Successful receipts that later replays must not return once the viewer is no longer eligible.
  const noticeKey=randomUUID(),threadKey=randomUUID();
  const noticeRead=await markNotificationRead(pool,cmd(a,'notice-read',{},noticeKey),noticeId),threadRead=await markConversationRead(pool,cmd(a,'thread-read',{},threadKey),B);
  assert.equal(threadRead.updated_count,1);
  const state=async()=>(await pool.query(`SELECT (SELECT count(*) FROM command_receipts)::int AS receipts,(SELECT count(*) FROM member_direct_messages WHERE read_at IS NULL)::int AS unread_dm,
    (SELECT count(*) FROM member_notifications WHERE read_at IS NULL)::int AS unread_notices`)).rows[0];
  const scenarios:{label:string;revoke:(actor:Actor)=>Promise<Actor>;status:number;code:string}[]=[
    {label:'revoked session',status:401,code:'session_expired',revoke:async actor=>{await pool.query('UPDATE sessions SET revoked_at=now() WHERE token_hash=$1',[actor.session_hash]);return actor;}},
    {label:'expired session',status:401,code:'session_expired',revoke:async actor=>{await pool.query("UPDATE sessions SET expires_at=now()-interval '1 minute' WHERE token_hash=$1",[actor.session_hash]);return actor;}},
    {label:'disabled viewer',status:401,code:'session_expired',revoke:async actor=>{await pool.query('UPDATE users SET active=false WHERE user_id=$1',[A]);return actor;}},
    {label:'foreign community actor',status:401,code:'session_expired',revoke:async actor=>({...actor,community_id:outsideCommunity})},
    {label:'onboarding reset',status:403,code:'onboarding_required',revoke:async actor=>{await setReady(A,false);return actor;}},
  ];
  for(const scenario of scenarios){
    a=await actorOf(email);const stale=await scenario.revoke(a),before=await state();
    for(const [name,run] of Object.entries(privateReads(stale)))await rejectsWith(run,scenario.status,scenario.code,`${scenario.label} ${name}`);
    await rejectsWith(()=>markNotificationRead(pool,cmd(stale,'notice-read'),noticeId),scenario.status,scenario.code,`${scenario.label} markNotificationRead`);
    await rejectsWith(()=>markConversationRead(pool,cmd(stale,'thread-read'),B),scenario.status,scenario.code,`${scenario.label} markConversationRead`);
    // Receipt replay rechecks current eligibility before returning the stored response.
    await rejectsWith(()=>markNotificationRead(pool,cmd(stale,'notice-read',{},noticeKey),noticeId),scenario.status,scenario.code,`${scenario.label} markNotificationRead replay`);
    await rejectsWith(()=>markConversationRead(pool,cmd(stale,'thread-read',{},threadKey),B),scenario.status,scenario.code,`${scenario.label} markConversationRead replay`);
    assert.deepEqual(await state(),before,`${scenario.label} wrote nothing`);
    await pool.query('UPDATE users SET active=true WHERE user_id=$1',[A]);await setReady(A,true);
  }
  // Restored eligibility replays the original receipts unchanged.
  a=await actorOf(email);
  assert.deepEqual(await markNotificationRead(pool,cmd(a,'notice-read',{},noticeKey),noticeId),noticeRead);
  assert.deepEqual(await markConversationRead(pool,cmd(a,'thread-read',{},threadKey),B),threadRead);
});

test('send receipt replay rechecks live sender and recipient eligibility',async()=>{
  const email=DEMO_USERS[0].email,key=randomUUID(),outsideCommunity=randomUUID();
  await pool.query('INSERT INTO communities VALUES($1,$2)',[outsideCommunity,'合成的其他社群']);
  let a=await actorOf(email);const send=(actor:Actor)=>sendDirectMessage(pool,cmd(actor,'send',{body:'合成重送'},key),B);
  const sent=await send(a);
  await setReady(A,false);await rejectsWith(()=>send(a),403,'onboarding_required','sender onboarding reset');await setReady(A,true);
  await setReady(B,false);await rejectsWith(()=>send(a),409,'recipient_unavailable','recipient onboarding reset');await setReady(B,true);
  await pool.query('UPDATE users SET active=false WHERE user_id=$1',[B]);await rejectsWith(()=>send(a),409,'recipient_unavailable','recipient disabled');await pool.query('UPDATE users SET active=true WHERE user_id=$1',[B]);
  await rejectsWith(()=>send({...a,community_id:outsideCommunity}),401,'session_expired','foreign community sender');
  await pool.query('UPDATE sessions SET revoked_at=now() WHERE token_hash=$1',[a.session_hash]);await rejectsWith(()=>send(a),401,'session_expired','revoked sender session');
  a=await actorOf(email);assert.deepEqual(await send(a),sent);assert.equal(await count('member_direct_messages'),1);
});

/** Resolves once `count` backends are waiting on the blocker's locks; fails if a read finishes without waiting. */
async function waitUntilBlocked(blockerPid:number,count:number,pending:Promise<unknown>[]){
  let settled=0;for(const p of pending)p.then(()=>settled++,()=>settled++);
  for(let i=0;i<1000;i++){
    const waiting=(await pool.query('SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[blockerPid])).rows[0].n;
    if(waiting>=count)return;
    assert.equal(settled,0,'a private read finished without waiting for the concurrent revocation');
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.fail('private reads never waited for the concurrent revocation');
}

test('private reads that wait behind a committing revocation retry on a fresh snapshot and disclose nothing',async()=>{
  await notify(notice(A));const b=await actorOf(DEMO_USERS[1].email);await sendDirectMessage(pool,cmd(b,'send',{body:'合成私訊'}),A);
  // Administration locks users before sessions; logout revokes the session row alone.
  const revocations:{label:string;steps:string[]}[]=[
    {label:'member disabled',steps:['UPDATE users SET active=false WHERE user_id=$1']},
    {label:'session revoked after locking the member',steps:['SELECT 1 FROM users WHERE user_id=$1 FOR UPDATE','UPDATE sessions SET revoked_at=now() WHERE user_id=$1']},
    {label:'session revoked alone',steps:['UPDATE sessions SET revoked_at=now() WHERE user_id=$1']},
    {label:'onboarding reset',steps:['UPDATE users SET onboarding_required=true,onboarding_completed_at=NULL WHERE user_id=$1']},
  ];
  for(const revocation of revocations){
    const a=await actorOf(DEMO_USERS[0].email),blocker=await pool.connect();let pending:Promise<unknown>[]=[];
    try{
      const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number;
      await blocker.query('BEGIN');for(const step of revocation.steps)await blocker.query(step,[A]);
      pending=Object.values(privateReads(a)).map(run=>run());
      await waitUntilBlocked(pid,pending.length,pending);
      await blocker.query('COMMIT');
      const results=await Promise.allSettled(pending);
      const [status,code]=revocation.label==='onboarding reset'?[403,'onboarding_required']:[401,'session_expired'];
      for(const result of results){
        assert.equal(result.status,'rejected',`${revocation.label}: a stale read returned data`);
        const error=(result as PromiseRejectedResult).reason;
        assert.ok(error instanceof Problem,`${revocation.label}: raw ${error?.code} escaped`);assert.deepEqual([error.status,error.code],[status,code],revocation.label);
      }
    }finally{
      await blocker.query('ROLLBACK').catch(()=>{});blocker.release();await Promise.allSettled(pending);
      await pool.query('UPDATE users SET active=true WHERE user_id=$1',[A]);await setReady(A,true);
    }
  }
  const a=await actorOf(DEMO_USERS[0].email);assert.equal((await listConversations(pool,a,{})).items.length,1,'a fresh valid session reads again');
});

// Bounded, body-free receipt reads are GETs, not mark-read commands.
const receiptPath=(peer:string,ids:string[])=>`/me/conversations/${peer}/receipts?${new URLSearchParams({message_ids:ids.join(',')})}`;
test('bounded receipt HTTP lookup returns exact outgoing timestamps without bodies or writes',async()=>{
  const a=await signIn(DEMO_USERS[0].email),ids=Array.from({length:50},()=>randomUUID());
  await pool.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body,read_at)
    SELECT id,$2,$3,$4,'synthetic receipt private body',CASE WHEN ordinal=1 THEN NULL ELSE timestamptz '2026-10-04T06:00:00Z' END
    FROM unnest($1::uuid[]) WITH ORDINALITY AS fixture(id,ordinal)`,[ids,DEMO_COMMUNITY,A,B]);
  const before={messages:await count('member_direct_messages'),read:await count('member_direct_messages WHERE read_at IS NOT NULL'),commands:await count('command_receipts')};
  const result=await request(receiptPath(B.toUpperCase(),ids.map(id=>id.toUpperCase())),a);
  assert.equal(result.status,200,JSON.stringify(result.data));
  assert.deepEqual(result.data,{items:ids.map((message_id,i)=>({message_id,read_at:i===0?null:'2026-10-04T06:00:00.000Z'}))});
  assert.ok(!JSON.stringify(result.data).includes('private body'));noPrivate(result.data);
  assert.deepEqual({messages:await count('member_direct_messages'),read:await count('member_direct_messages WHERE read_at IS NOT NULL'),commands:await count('command_receipts')},before);
  const latest=await request(`/me/conversations/${B}/messages?limit=1`,a);assert.equal(latest.data.receipt_lookup,'ids-v1');
  const response=await app.request(origin+'/api/v1'+receiptPath(B,[ids[0]]),{headers:{Origin:origin,Cookie:a.cookie}});
  assert.equal(response.headers.get('Cache-Control'),'private, no-store');
});

test('bounded receipt lookup rejects malformed and oversized queries before disclosure',async()=>{
  const a=await signIn(DEMO_USERS[0].email),id=randomUUID(),root=`/me/conversations/${B}/receipts`;
  for(const query of ['', '?message_ids=', '?message_ids=not-a-uuid',`?message_ids=${id},${id.toUpperCase()}`,
    `?message_ids=${Array.from({length:51},()=>randomUUID()).join(',')}`,`?message_ids=${id}&actor=${C}`,`?message_ids=${id},`,`?message_ids=${id}&message_ids=${randomUUID()}`]){
    const result=await request(root+query,a);assert.equal(result.status,422,query);assert.ok(!('items' in result.data));
  }
  assert.equal((await request(receiptPath(A,[id]),a)).status,422);
  assert.equal((await request(receiptPath('invalid-peer',[id]),a)).status,422);
  assert.equal((await request(receiptPath(B,[id]))).status,401);
});

test('bounded receipt lookup never discloses incoming, foreign-pair, unknown or cross-community IDs',async()=>{
  const a=await signIn(DEMO_USERS[0].email),own=randomUUID(),incoming=randomUUID(),other=randomUUID();
  await pool.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body)
    VALUES($1,$4,$5,$6,'own'),($2,$4,$6,$5,'incoming'),($3,$4,$5,$7,'other pair')`,[own,incoming,other,DEMO_COMMUNITY,A,B,C]);
  const outsider=await extraMember('receipt-outsider',randomUUID());
  for(const [peer,ids] of [[B,[own,incoming]],[B,[own,other]],[B,[own,randomUUID()]],[C,[own]],[outsider.id,[own]],[randomUUID(),[own]]] as [string,string[]][]){
    const result=await request(receiptPath(peer,ids),a);assert.equal(result.status,404);assert.ok(!('items' in result.data));assert.ok(!JSON.stringify(result.data).includes(own));
  }
  assert.equal((await request(receiptPath(B,[own]),a)).status,200);
});

test('bounded receipts preserve historical access for blocked or unavailable peers and include no withdrawn content',async()=>{
  const a=await signIn(DEMO_USERS[0].email),id=randomUUID();
  await pool.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body,retracted_at)
    VALUES($1,$2,$3,$4,'withdrawn private body',clock_timestamp())`,[id,DEMO_COMMUNITY,A,B]);
  for(const [owner,target] of [[A,B],[B,A]]){
    await pool.query("INSERT INTO member_interaction_blocks(community_id,owner_ref,target_ref,state) VALUES($1,$2,$3,'active')",[DEMO_COMMUNITY,owner,target]);
    const result=await request(receiptPath(B,[id]),a);assert.equal(result.status,200);assert.deepEqual(result.data,{items:[{message_id:id,read_at:null}]});
  }
  await pool.query('UPDATE users SET active=false WHERE user_id=$1',[B]);
  assert.equal((await request(receiptPath(B,[id]),a)).status,200);
  await pool.query('UPDATE users SET active=true,onboarding_required=true,onboarding_completed_at=NULL WHERE user_id=$1',[B]);
  assert.equal((await request(receiptPath(B,[id]),a)).status,200);
});

test('bounded receipts never infer a late-committing older message was read with the newer sentinel',async()=>{
  const [a,b]=await signInAll(),older=randomUUID(),newer=randomUUID(),late=await pool.connect();
  try{
    await late.query('BEGIN');
    await late.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body,created_at)
      VALUES($1,$2,$3,$4,'late older','2026-10-04T00:00:00Z')`,[older,DEMO_COMMUNITY,A,B]);
    await pool.query(`INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body,created_at)
      VALUES($1,$2,$3,$4,'newer','2026-10-04T00:01:00Z')`,[newer,DEMO_COMMUNITY,A,B]);
    const read=await request(`/me/conversations/${A}/read`,b,{through_message_id:newer});assert.equal(read.status,200);assert.equal(read.data.updated_count,1);
    await late.query('COMMIT');
    const result=await request(receiptPath(B,[older,newer]),a);assert.equal(result.status,200);
    assert.deepEqual(result.data,{items:[{message_id:older,read_at:null},{message_id:newer,read_at:read.data.read_at}]});
    await late.query('BEGIN');await late.query('UPDATE member_direct_messages SET read_at=clock_timestamp() WHERE message_id=$1',[older]);
    assert.equal((await request(receiptPath(B,[older]),a)).data.items[0].read_at,null,'uncommitted receipts stay invisible');
    await late.query('COMMIT');
    const stored=(await pool.query('SELECT read_at FROM member_direct_messages WHERE message_id=$1',[older])).rows[0].read_at.toISOString();
    assert.equal((await request(receiptPath(B,[older]),a)).data.items[0].read_at,stored);
  }finally{await late.query('ROLLBACK');late.release();}
});

test('bounded receipt service rejects natural session expiry after a real domain-query wait',async()=>{
  const actor=await actorOf(DEMO_USERS[0].email),id=randomUUID(),blocker=await pool.connect();let pending:Promise<unknown>|undefined;
  await pool.query('INSERT INTO member_direct_messages(message_id,community_id,sender_ref,recipient_ref,body) VALUES($1,$2,$3,$4,$5)',[id,DEMO_COMMUNITY,A,B,'synthetic expiry']);
  try{
    await pool.query("UPDATE sessions SET expires_at=clock_timestamp()+interval '3 seconds' WHERE token_hash=$1",[actor.session_hash]);
    await blocker.query('BEGIN');await blocker.query('LOCK TABLE member_direct_messages IN ACCESS EXCLUSIVE MODE');
    const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    pending=conversationReceipts(pool,actor,B,{message_ids:id});pending.catch(()=>{});
    await waitUntilBlocked(pid,1,[pending]);
    assert.equal((await pool.query('SELECT expires_at>clock_timestamp() AS active FROM sessions WHERE token_hash=$1',[actor.session_hash])).rows[0].active,true);
    await pool.query('SELECT pg_sleep(greatest(0,extract(epoch FROM expires_at-clock_timestamp())::double precision)+0.04) FROM sessions WHERE token_hash=$1',[actor.session_hash]);
    assert.equal((await pool.query('SELECT expires_at<=clock_timestamp() AS expired FROM sessions WHERE token_hash=$1',[actor.session_hash])).rows[0].expired,true);
    await blocker.query('COMMIT');
    await rejectsWith(()=>pending!,401,'session_expired','receipt lookup after SQL wait');
  }finally{await blocker.query('ROLLBACK');blocker.release();if(pending)await pending.catch(()=>{});}
});
