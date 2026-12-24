import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {createPool} from '../../packages/db/index.js';
import {migrate} from '../../scripts/database.js';
import {seedLocal} from '../../packages/testing/seed.js';
import {createApp} from '../../apps/platform-api/src/app.js';
import {sampleGuildAnswers} from '../../modules/positioning/guild-questions.js';
import {deliverMemberCardCases} from '../../modules/identity-membership/member-card-cases.js';
const database=process.env.TEST_DATABASE_URL!;if(!database)throw new Error('TEST_DATABASE_URL required');
const schema=`fp_card_cases_${process.pid}_${Date.now()}`,admin=createPool(database),pool=new Pool({connectionString:database,options:`-c search_path=${schema}`,max:8});
const origin='http://127.0.0.1:4310',app=createApp(pool,origin);
type Session={cookie:string;csrf:string;id:string};
before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);});
after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
beforeEach(async()=>{await pool.query('TRUNCATE communities,login_attempts,auth_rate_limits CASCADE');await seedLocal(pool);});
async function request(path:string,session?:Session,body?:unknown,extra:Record<string,string>={}){
 const headers:Record<string,string>={Origin:origin,...(session?{Cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...extra};
 if(body!==undefined){headers['Content-Type']='application/json';headers['Idempotency-Key']=randomUUID();}
 const response=await app.request(origin+'/api/v1'+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)});
 return {status:response.status,data:await response.json() as any,response};
}
async function member(name:string):Promise<Session>{
 const result=await request('/auth/register',undefined,{email:`${randomUUID()}@example.test`,nickname:name,password:'freedom-cases-password'});assert.equal(result.status,201);
 const session={cookie:result.response.headers.get('set-cookie')!.split(';')[0],csrf:result.data.csrf_token,id:result.data.user.user_id};
 assert.equal((await request('/me/onboarding/quick-start',session,{guild_keys:['guild_ai_vibe'],primary_guild_key:'guild_ai_vibe',confirmed:true,guild_answers:sampleGuildAnswers('guild_ai_vibe')})).status,200);return session;
}
async function opened(){const owner=await member('講師');const shared=await request('/me/member-card-share',owner,{enabled:true,include_avatar:false});return {owner,path:'/public'+shared.data.share_path+'/cases',share:shared.data};}
const input=()=>({request_id:randomUUID(),name:'新手',email:'visitor@example.test',message:'想請教如何減少每天重複整理資料的時間。',website:''});
test('guest opens case, concurrent retry is stable, only owner reads and closes',async()=>{
 const {owner,path}=await opened(),body=input();
 const results=await Promise.all([request(path,undefined,body),request(path,undefined,body)]);for(const r of results){assert.equal(r.status,201,JSON.stringify(r.data));assert.equal(r.data.case_id,body.request_id);assert.equal(r.data.notification_status,'unavailable');assert.equal('email' in r.data,false);}
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM member_card_cases')).rows[0].n,1);
 assert.equal((await request('/me/member-card-cases')).status,401);
 const stranger=await member('其他人');assert.deepEqual((await request('/me/member-card-cases',stranger)).data.items,[]);
 assert.equal((await request(`/me/member-card-cases/${body.request_id}/close`,stranger,{})).status,404);
 const inbox=await request('/me/member-card-cases',owner);assert.equal(inbox.status,200);assert.equal(inbox.data.items[0].message,body.message);assert.match(inbox.response.headers.get('cache-control')!,/no-store/);
 assert.equal((await request(`/me/member-card-cases/${body.request_id}/close`,owner,{})).status,200);
 assert.equal((await request(`/me/member-card-cases/${body.request_id}/close`,owner,{})).status,200);
 assert.equal((await request('/me/member-card-cases',owner)).data.items[0].state,'closed');
});
test('disabled card rejects retries and foreign origin cannot write',async()=>{
 const {owner,path,share}=await opened(),body=input();assert.equal((await request(path,undefined,body,{Origin:'https://evil.example'})).status,403);
 assert.equal((await request(path,undefined,body)).status,201);
 assert.equal((await request('/me/member-card-share',owner,{enabled:false,include_avatar:false},{'If-Match':`"${share.aggregate_version}"`})).status,200);
 assert.equal((await request(path,undefined,body)).status,404);
});
test('hourly network limit rejects fourth submission',async()=>{
 const {path}=await opened();for(let i=0;i<3;i++)assert.equal((await request(path,undefined,input())).status,201);
 assert.equal((await request(path,undefined,input())).status,429);
});
test('durable email retries exclude requester data and stop after success',async()=>{
 const {path}=await opened(),body=input();assert.equal((await request(path,undefined,body)).status,201);
 await pool.query("UPDATE member_card_cases SET notification_status='pending'");
 await deliverMemberCardCases(pool,async()=>{throw new Error('unavailable');},origin);
 let row=(await pool.query('SELECT * FROM member_card_cases')).rows[0];assert.equal(row.notification_status,'pending');assert.equal(row.notification_attempts,1);
 await pool.query("UPDATE member_card_cases SET notification_after=now()-interval '1 minute'");
 const messages:string[]=[];await deliverMemberCardCases(pool,async(_to,subject,text)=>{messages.push(subject+' '+text);},origin);
 row=(await pool.query('SELECT * FROM member_card_cases')).rows[0];assert.equal(row.notification_status,'sent');assert.equal(messages.length,1);assert.equal(messages[0].includes(body.email),false);assert.equal(messages[0].includes(body.message),false);
 await deliverMemberCardCases(pool,async()=>{assert.fail('already delivered');},origin);
});
