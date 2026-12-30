import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {migrate} from '../../scripts/database.js';
import {seedLocal,DEMO_COMMUNITY,DEMO_USERS,DEMO_PASSWORD} from '../../packages/testing/seed.js';
import {createApp} from '../../apps/platform-api/src/app.js';
import {publicObjectWallSchema} from '../../packages/shared/community-discovery.js';
import {tokenHash} from '../../modules/identity-membership/service.js';

const connectionString=process.env.TEST_DATABASE_URL;
assert.ok(connectionString&&/^\/fp_[a-z0-9_]+$/.test(new URL(connectionString).pathname));
const schema='fp_deferred_'+process.pid,admin=new Pool({connectionString});
const pool=new Pool({connectionString,options:`-c search_path=${schema}`});
const origin='http://127.0.0.1:18641';
const options={emailCodeLoginEnabled:true,totpEncryptionKey:randomBytes(32).toString('base64'),
  emailCodeSender:async()=>{},eventEmailSender:async()=>{},eventParticipationEnabled:true};
const app=createApp(pool,origin,'local',options),off=createApp(pool,origin,'local',{...options,emailCodeLoginEnabled:false});
const noEvents=createApp(pool,origin,'local',{...options,eventParticipationEnabled:false});
type Headers=Record<string,string>;
let member:Headers,leader:Headers,share:string;
const id=randomUUID(),event='/events/'+id;
async function call(path:string,body?:unknown,host=app,auth?:Headers,method=body===undefined?'GET':'POST'){
  const response=await host.request(origin+'/api/v1'+path,{method,headers:{Origin:origin,'Content-Type':'application/json',
    'Idempotency-Key':randomUUID(),...(auth??member)},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,data:await response.json() as any,headers:response.headers};
}
async function signIn(index:number){
  const r=await call('/auth/login',{email:DEMO_USERS[index].email,password:DEMO_PASSWORD},app,{});
  assert.equal(r.status,200);
  return {Cookie:r.headers.get('Set-Cookie')!.split(';')[0],'X-CSRF-Token':r.data.csrf_token};
}
before(async()=>{
  await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);await seedLocal(pool);
  leader=await signIn(0);member=await signIn(1);
  await pool.query('UPDATE users SET onboarding_required=true,onboarding_completed_at=NULL WHERE user_id=$1',[DEMO_USERS[1].user_id]);
  const result=await call('/shares',{kind:'link',url:'https://example.com/deferred',manual_title:'測試分享'},app,leader);
  assert.equal(result.status,200);share='/shares/'+result.data.share_id;
  await pool.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,capacity,state,visibility)
    VALUES($1,$2,$3,'合成活動','合成測試','2099-03-14T06:30Z','2099-03-14T08:30Z','online','線上',2,'published','open')`,[id,DEMO_COMMUNITY,DEMO_USERS[0].user_id]);
});
after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});

test('incomplete password member can read, join, discuss and leave just one object',async()=>{
  for(const suffix of ['','/community','/group/members','/forum/topics'])assert.equal((await call(share+suffix)).status,200,suffix);
  assert.equal((await call(share+'/group/join',{},app,{Cookie:member.Cookie})).data.code,'csrf_rejected');
  assert.equal((await call(share+'/group/join',{})).data.joined,true);
  const topics=share+'/forum/topics',topic=await call(topics,{title:'我的主題',body:'我的內容'});
  assert.equal(topic.status,201);
  const detail=topics+'/'+topic.data.post_id;
  assert.equal((await call(detail)).status,200);assert.equal((await call(detail+'/replies',{body:'我的回覆'})).status,201);
  assert.equal((await call(share+'/group/leave',{})).data.joined,false);
  const remove=(postId:string)=>share+'/forum/posts/'+postId+'/remove';
  const other=await call(topics,{title:'另一個主題',body:'其他人的內容'},app,leader);
  assert.equal(other.status,201);
  const refused=await call(remove(other.data.post_id),{});
  assert.equal(refused.status,403);assert.equal(refused.data.code,'forum_remove_forbidden');
  const own=remove(topic.data.post_id);
  assert.equal((await call(own,{},off)).data.code,'onboarding_required');
  const removed=await call(own,{});
  assert.equal(removed.status,200);assert.equal(removed.data.removed,true);
  assert.equal((await call(detail)).status,404);
  assert.equal((await call(topics+'/'+other.data.post_id)).status,200);
});

test('before guild selection a group member counts for members and their Agents but not for guests',async()=>{
  const host=createApp(pool,origin,'local',{...options,communityDiscoveryEnabled:true,registrationCommunityId:DEMO_COMMUNITY,agentObjectCommunityEnabled:true});
  assert.equal((await call(share+'/listing',{public_listed:true},host,leader)).status,200);
  const path='/s/'+share.split('/').at(-1);
  const issued=await call('/me/agent-tokens',{name:'Group reader',scopes:['read']},host,leader);
  assert.equal(issued.status,201);
  const agent={Authorization:'Bearer '+issued.data.access_token};
  async function checkGroup(expected:string[]){
    for(const viewer of [member,leader]){
      const roster=await call(share+'/group/members',undefined,host,viewer);
      assert.deepEqual(roster.data.items.map((row:{user_id:string})=>row.user_id),expected);
    }
    for(const viewer of [member,leader,agent]){
      const overview=await call(share+'/community',undefined,host,viewer);
      assert.equal(overview.data.group.member_count,expected.length);
    }
    const wall=publicObjectWallSchema.parse((await call('/public/community-discovery/wall',undefined,host,{})).data);
    assert.equal(wall.shares.items.find(item=>item.path===path)?.member_count,1);
    assert.match(await (await host.request(origin+path)).text(),/· 1 位成員 ·/);
  }
  assert.deepEqual((await call(share+'/group/join',{},host)).data,{joined:true,member_count:2});
  await checkGroup([DEMO_USERS[0].user_id,DEMO_USERS[1].user_id]);
  assert.deepEqual((await call(share+'/group/leave',{},host)).data,{joined:false,member_count:1});
  await checkGroup([DEMO_USERS[0].user_id]);
});

test('unavailable shares keep the same visibility checks before guild selection',async()=>{
  const id=share.split('/').at(-1);
  await pool.query("UPDATE shares SET state='hidden' WHERE share_id=$1",[id]);
  try{
    for(const path of ['/community','/group/members','/forum/topics'])assert.equal((await call(share+path)).status,404);
    assert.equal((await call(share+'/group/join',{})).status,404);
  }finally{await pool.query("UPDATE shares SET state='published' WHERE share_id=$1",[id]);}
});

test('member RSVP and optional participation keep event policy checks',async()=>{
  assert.equal((await call(event)).status,200);
  const joined=await call(event+'/rsvp',{going:true});assert.equal(joined.status,200);
  assert.equal(joined.data.my_rsvp,'going');
  assert.equal((await call(event+'/rsvp',{going:false})).status,200);
  const participation=await call(event+'/participation');assert.equal(participation.status,200);
  assert.ok((await call(event+'/calendar')).data.calendar);
  const wait=await call(event+'/waitlist',{action:'join'},app,{...member,'If-Match':'"'+participation.data.event_version+'"'});
  assert.equal(wait.data.code,'waitlist_disabled');
  await pool.query('UPDATE community_events SET capacity=1,waitlist_enabled=true,response_window_minutes=30 WHERE event_id=$1',[id]);
  assert.equal((await call(event+'/rsvp',{going:true},app,leader)).status,200);
  async function waitlist(action:'join'|'leave'){
    const version=(await call(event+'/participation')).data.event_version;
    const result=await call(event+'/waitlist',{action},app,{...member,'If-Match':'"'+version+'"'});
    assert.equal(result.status,200);
    return result.data.waitlist.status;
  }
  assert.equal(await waitlist('join'),'queued');
  assert.equal(await waitlist('leave'),'left');
  for(const suffix of ['participation','calendar','waitlist']){
    const response=await call(event+'/'+suffix,suffix==='waitlist'?{}:undefined,noEvents);
    assert.equal(response.status,404);
  }
  assert.equal((await call(event,undefined,noEvents)).status,200);
  assert.equal((await pool.query('SELECT onboarding_completed_at FROM users WHERE user_id=$1',[DEMO_USERS[1].user_id])).rows[0].onboarding_completed_at,null);
});

test('exact methods and UUIDs only, no extra workspace authority and OFF restores gate',async()=>{
  for(const [path,body] of [['/shares',undefined],['/shares',{}],[share+'/links',{}],[share+'/report',{}],
    [share+'/claim',{}],[share+'/group/join',undefined],[share+'/community',{}],[share+'/community/extra',undefined],
    [share+'/forum/topics/invalid',undefined],[share+'/forum/posts/invalid/remove',{}],
    [share+'/forum/posts/'+id+'/remove/extra',{}],[share+'/forum/posts/'+id+'/remove',undefined],
    ['/shares/'+'a'.repeat(36),undefined],[event+'/reminder',undefined],
    [event+'/cancel',{}],['/me/first-participation-summary',undefined],['/members',undefined]] as const){
    const r=await call(path,body);
    assert.equal(r.data.code,'onboarding_required',path);
  }
  for(const path of [share,share+'/community',event,event+'/participation']){
    assert.equal((await call(path,undefined,off)).data.code,'onboarding_required');
    assert.equal((await call(path,undefined,app,{})).status,401);
    assert.equal((await call(path,undefined,off,leader)).status,200);
  }
});

test('a scoped agent cannot use the browser exception for an incomplete account',async()=>{
  const token='fw_agent_'+randomBytes(32).toString('base64url');
  await pool.query(`INSERT INTO agent_token_connections(connection_id,community_id,user_id,client_name,kind,scope,scopes,token_hash,expires_at)
    VALUES($1,$2,$3,'test-agent','agent','agent',ARRAY['read'],$4,now()+interval '1 day')`,
    [randomUUID(),DEMO_COMMUNITY,DEMO_USERS[1].user_id,tokenHash(token)]);
  for(const host of [app,off]){
    const response=await call(event,undefined,host,{Authorization:'Bearer '+token});
    assert.equal(response.status,403);assert.equal(response.data.code,'onboarding_required');
  }
});
