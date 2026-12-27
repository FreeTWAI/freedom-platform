import { shareListingPromptSchema } from '../../packages/shared/community-discovery.js';
import { transaction } from '../../packages/db/index.js';
import { attachRepositorySources } from '../../modules/shares/repository-sources.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, link, origin, owner, community } from './public-wall-fixture.js';
import { initialListing } from '../../modules/shares/listing.js';
import { shareInput } from '../../modules/shares/service.js';
import type { Actor } from '../../modules/identity-membership/service.js';

const {app,pool,member}=fixture();
const prompt='/me/share-listing';
const listing=(id:string)=>`/shares/${id}/listing`;
const consent={public_listed:true};
async function stored(id:string){
  return (await pool.query('SELECT public_listed_at IS NOT NULL AS listed,listing_prompt_eligible AS pending FROM shares WHERE share_id=$1',[id])).rows[0];
}
test('only session link and repository inserts capture listing choices, retries preserve them',async()=>{
  const {share,request}=await member();
  for(const [enabled,choice,listed,pending] of [
    [true,true,true,false],[true,undefined,false,true],[true,false,false,false],
    [false,true,false,true],[false,undefined,false,true],[false,false,false,false],
  ] as const){
    const body={...link('Wall'),public_listed:choice},key=randomUUID();
    const id=await share(body,enabled,key);
    assert.deepEqual(await stored(id),{listed,pending});
    assert.equal(await share(body,!enabled,key),id);
    assert.equal((await request('/shares',{...body,public_listed:!choice},enabled,key)).status,409);
    assert.deepEqual(await stored(id),{listed,pending});
    assert.deepEqual(initialListing({} as Actor,enabled,'repository',choice),{list:listed,prompt:pending});
    assert.deepEqual(initialListing({agent:{}} as Actor,enabled,'link',choice),{list:false,prompt:false});
    assert.deepEqual(initialListing({} as Actor,enabled,'service',choice),{list:false,prompt:false});
  }
  assert.equal(shareInput.safeParse({...link('Agent'),public_listed:false}).success,false);
  assert.equal((await request('/shares/preview',{...link('Preview'),...consent})).status,422);
  assert.equal((await request('/shares',{...link('Forged'),public_listed_at:'now'})).status,422);
  const repo=await share({...consent,kind:'repository',url:'https://github.com/fixture/original'});
  assert.deepEqual(await stored(repo),{listed:true,pending:false});
  assert.deepEqual(await (await request(listing(repo))).json(),{...consent,can_list:true,visible:true});
});

test('first sharer only, OFF hides routes, repeats and co-endorsements preserve consent until first withdrawal',async()=>{
  const a=await member(),b=await member(1),body={...link('Together'),...consent};
  const id=await a.share(body),path=listing(id);
  assert.equal(await b.share({...body,public_listed:false}),id);
  for(const p of [prompt,path]){
    assert.equal((await a.request(p,undefined,false)).status,404);
    assert.equal((await a.request(p,consent,false)).status,404);
    assert.equal((await app.request(origin+'/api/v1'+p)).status,401);
    assert.equal((await a.request(p+'?id=1')).status,422);
  }
  assert.equal((await b.request(path)).status,404);
  assert.equal((await b.request(path,consent)).status,404);
  assert.equal((await a.request(path,{...consent,user_id:owner})).status,422);
  const post=(headers:Record<string,string>)=>app.request(origin+'/api/v1'+path,{method:'POST',headers,body:JSON.stringify(consent)});
  assert.equal((await post(a.headers)).status,400);
  assert.equal((await post({...a.headers,'Idempotency-Key':randomUUID(),'X-CSRF-Token':'bad'})).status,403);
  assert.equal((await post({...a.headers,'Idempotency-Key':randomUUID(),Origin:'https://elsewhere.example'})).status,403);
  const retract=`/shares/${id}/retract`;
  assert.equal((await b.request(retract,{})).status,200);
  assert.deepEqual(await stored(id),{listed:true,pending:false});
  await b.share(body);
  assert.equal((await a.request(retract,{})).status,200);
  assert.deepEqual(await stored(id),{listed:false,pending:false});
  assert.equal((await a.request(path,consent)).status,409);
  await a.share(body);
  assert.deepEqual(await stored(id),{listed:false,pending:false});
  assert.equal((await a.request(path,consent)).status,200);
  await pool.query("UPDATE shares SET state='hidden' WHERE share_id=$1",[id]);
  assert.deepEqual(await (await a.request(path)).json(),{...consent,can_list:false,visible:false});
  assert.equal((await a.request(path,{public_listed:false})).status,200);
  assert.deepEqual(await stored(id),{listed:false,pending:false});
});

test('prompt previews the newest three but its snapshot covers every pending share',async()=>{
  const {request,share}=await member();
  const oldest=await share(link('Oldest'));
  for(const title of ['Second','Third','Newest'])await share(link(title));
  await share({...link('Declined'),public_listed:false});
  const data=shareListingPromptSchema.parse(await (await request(prompt)).json());
  assert.equal(data.pending_count,4);
  assert.deepEqual(data.pending_titles,['Newest','Third','Second']);
  await pool.query("UPDATE shares SET title='Changed' WHERE share_id=$1",[oldest]);
  assert.equal((await request(prompt,{decision:'list_all',snapshot:data.snapshot})).status,409);
});

test('batch snapshot detects equal-size substitutions, retries replay and individual declines stay private',async()=>{
  const {request,share}=await member();
  const get=async()=>shareListingPromptSchema.parse(await (await request(prompt)).json());
  const one=await share(link('A'),false),two=await share(link('B'),false);
  const excluded=await share({...link('C'),public_listed:false});
  const first=await get();
  assert.equal(first.pending_count,2);
  assert.deepEqual(first.pending_titles,['B','A']);
  assert.equal((await request(listing(one),{public_listed:false})).status,200);
  const three=await share(link('D'),false);
  assert.equal((await request(prompt,{decision:'list_all',snapshot:first.snapshot})).status,409);
  const second=await get();
  assert.equal(second.pending_count,2);
  assert.deepEqual(second.pending_titles,['D','B']);
  assert.notEqual(second.snapshot,first.snapshot);
  const body={decision:'list_all',snapshot:second.snapshot},key=randomUUID();
  for(let i=0;i<2;i++)assert.deepEqual(await (await request(prompt,body,true,key)).json(),{decided:true,listed_count:2});
  assert.equal((await request(prompt,{decision:'later'})).status,409);
  for(const id of [one,excluded,two,three])assert.equal((await stored(id)).listed,[two,three].includes(id));
  assert.deepEqual(await get(),{pending_count:0,pending_titles:[],snapshot:null});
});

test('a partial batch rolls back before either of two competing decisions can win',async()=>{
  const {request,share}=await member();
  const body=link('Concurrent');
  const [one,duplicate]=await Promise.all([share(body,false),share(body,false)]);
  assert.equal(one,duplicate);
  const two=await share(link('Other'),false);
  const get=async()=>shareListingPromptSchema.parse(await (await request(prompt)).json());
  const first=await get();
  assert.equal(first.pending_count,2);
  const list={decision:'list_all',snapshot:first.snapshot};
  await pool.query(`CREATE FUNCTION skip_listing() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.title='Other' THEN RETURN NULL; END IF; RETURN NEW; END $$;
    CREATE TRIGGER skip_listing BEFORE UPDATE ON shares FOR EACH ROW EXECUTE FUNCTION skip_listing()`);
  try{
    assert.equal((await request(prompt,list)).status,409);
    for(const id of [one,two])assert.deepEqual(await stored(id),{listed:false,pending:true});
    assert.deepEqual(await get(),first);
  }finally{await pool.query('DROP TRIGGER skip_listing ON shares; DROP FUNCTION skip_listing()');}
  const responses=await Promise.all([request(prompt,list),request(prompt,{decision:'later'})]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  for(const id of [one,two])assert.equal((await stored(id)).listed,responses[0].status===200);
  assert.deepEqual(await get(),{pending_count:0,pending_titles:[],snapshot:null});
});

test('later persists once and leaves individual choice available',async()=>{
  const {request,share}=await member();
  assert.equal((await request(prompt,{decision:'later'})).status,409);
  const id=await share(link('Later'),false);
  const choices=await Promise.all([request(prompt,{decision:'later'}),request(prompt,{decision:'later'})]);
  assert.deepEqual(choices.map(r=>r.status).sort(),[200,409]);
  assert.equal((await stored(id)).listed,false);
  assert.deepEqual(await (await request(prompt)).json(),{pending_count:0,pending_titles:[],snapshot:null});
  assert.equal((await request(listing(id),consent)).status,200);
});

test('Agent confirmation cannot grant listing consent and the listing routes remain outside the Agent contract',async()=>{
  const {request}=await member();
  await pool.query('UPDATE users SET onboarding_completed_at=now() WHERE user_id=$1',[owner]);
  const issue=await request('/me/agent-tokens',{name:'Wall test',scopes:['read','share']});
  assert.equal(issue.status,201);
  const grant=await issue.json() as {access_token:string;connection_id:string};
  const key=randomUUID(),body={kind:'link',url:'https://example.org/agent-wall'};
  const send=(data:object,path='/shares')=>app.request(origin+'/api/v1'+path,{method:'POST',
    headers:{Authorization:'Bearer '+grant.access_token,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(data)});
  assert.equal((await send({...body,public_listed:false})).status,422);
  assert.equal((await send(body)).status,202);
  const list=await (await request('/me/agent-tokens')).json() as {items:{connection_id:string;pending_publication:{request_sha256:string}}[]};
  const {request_sha256}=list.items.find(row=>row.connection_id===grant.connection_id)!.pending_publication;
  assert.equal((await request(`/me/agent-tokens/${grant.connection_id}/confirm`,{request_sha256})).status,200);
  const posted=await send(body);
  assert.equal(posted.status,200);
  const {share_id}=await posted.json() as {share_id:string};
  assert.deepEqual(await stored(share_id),{listed:false,pending:false});
  for(const path of [prompt,listing(share_id)])assert.equal((await send(consent,path)).status,403);
});

test('automated repository attachments neither list nor prompt and cannot overwrite later consent',async()=>{
  const facts={id:'802',url:'https://github.com/fixture/catalog',full_name:'fixture/catalog',description:'Book',
    owner_id:'42',owner_login:'fixture',default_branch:'main',stars:2,topics:[],homepage:null,license_spdx:null,archived:false,fork:false};
  const attach=()=>transaction(pool,q=>attachRepositorySources(q,{facts,community,sources:[]}));
  const id=await attach();
  assert.deepEqual(await stored(id),{listed:false,pending:false});
  await pool.query('UPDATE shares SET public_listed_at=now() WHERE share_id=$1',[id]);
  assert.equal(await attach(),id);
  assert.deepEqual(await stored(id),{listed:true,pending:false});
});
