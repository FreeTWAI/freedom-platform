import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, beforeEach, after } from 'node:test';
import { Pool } from 'pg';
import { migrate } from '../../scripts/database.js';
import { seedLocal, DEMO_USERS, DEMO_PASSWORD, DEMO_COMMUNITY } from '../../packages/testing/seed.js';
import { createApp } from '../../apps/platform-api/src/app.js';

export const origin='http://127.0.0.1:18631';
export const live='https://next.freetwai.com';
export const community=DEMO_COMMUNITY;
export const owner=DEMO_USERS[0].user_id;
export const other=DEMO_USERS[1].user_id;
export const wall='/api/v1/public/community-discovery/wall';
export const link=(title:string)=>({kind:'link',url:`https://example.org/${randomUUID()}`,manual_title:title});
const repository={id:901,full_name:'fixture/original',private:false,visibility:'public',archived:false,
  fork:false,owner:{id:990,login:'fixture'},default_branch:'main',stargazers_count:2};

export function fixture(){
  const connectionString=process.env.TEST_DATABASE_URL;
  assert.ok(connectionString);
  const schema=`fp_wall_${randomUUID().replaceAll('-','')}`;
  const admin=new Pool({connectionString});
  const pool=new Pool({connectionString,options:`-c search_path=${schema}`});
  const options={linkPreviewFetch:async()=>new Response('<title>Synthetic link</title>',{headers:{'Content-Type':'text/html'}}),githubSocial:{fetcher:async()=>Response.json(repository)},afterResponse:()=>{}};
  const app=createApp(pool,origin,'local',{...options,communityDiscoveryEnabled:true});
  const off=createApp(pool,origin,'local',options);
  const publicApp=createApp(pool,live,'public',{...options,communityDiscoveryEnabled:true,registrationCommunityId:community});
  before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);});
  beforeEach(async()=>{
    await pool.query('TRUNCATE communities,login_attempts,auth_rate_limits CASCADE');
    await seedLocal(pool);
  });
  after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});

  async function member(index=0){
    const response=await app.request(origin+'/api/v1/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({email:DEMO_USERS[index].email,password:DEMO_PASSWORD})});
    assert.equal(response.status,200);
    const headers={Origin:origin,Cookie:response.headers.get('set-cookie')!.split(';')[0],
      'X-CSRF-Token':(await response.json() as {csrf_token:string}).csrf_token,'Content-Type':'application/json'};
    const request=(path:string,body?:unknown,enabled=true,key=randomUUID())=>(enabled?app:off).request(origin+'/api/v1'+path,
      body===undefined?{headers}:{method:'POST',headers:{...headers,'Idempotency-Key':key},body:JSON.stringify(body)});
    async function share(body:object,enabled=true,key=randomUUID()){
      const response=await request('/shares',body,enabled,key);
      assert.equal(response.status,200);
      return (await response.json() as {share_id:string}).share_id;
    }
    return {request,share,headers};
  }
  async function events(n:number,offset='2 days',visibility='open'){
    return (await pool.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,state,visibility)
      SELECT gen_random_uuid(),$1,$2,'Wall event '||i,'private summary',now()+$3::interval,now()+$3::interval+interval '1 hour','online','private location','published',$4
      FROM generate_series(1,$5::int) i RETURNING event_id`,[community,owner,offset,visibility,n])).rows.map(r=>r.event_id as string);
  }
  async function links(n:number){
    return (await pool.query(`WITH added AS (
      INSERT INTO shares(community_id,kind,canonical_key,canonical_url,title,first_sharer_user_id,created_at,public_listed_at,listing_prompt_eligible)
      SELECT $1,'link','url:'||lpad(to_hex(i),64,'0'),'https://example.org/private/'||i,'Link '||i,$2,
        now()+((i/2)*interval '1 microsecond'),now(),false FROM generate_series(1,$3::int) i RETURNING share_id
      ) INSERT INTO share_endorsements(share_id,user_id) SELECT share_id,$2 FROM added RETURNING share_id`,
    [community,owner,n])).rows.map(r=>r.share_id as string);
  }
  return {pool,app,off,publicApp,member,events,links};
}
