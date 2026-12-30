import {assertPublicHead} from './public-page-meta.js';
import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {Pool} from 'pg';
import {createPool} from '../../packages/db/index.js';
import {migrate} from '../../scripts/database.js';
import {seedLocal,DEMO_USERS,DEMO_PASSWORD} from '../../packages/testing/seed.js';
import {createApp} from '../../apps/platform-api/src/app.js';
import {journalMedia} from '../../modules/community-journal/media.js';
import {snapshotSchema} from '../../modules/community-journal/payload.js';
const databaseUrl=process.env.TEST_DATABASE_URL;
if(!databaseUrl)throw new Error('TEST_DATABASE_URL required: use an isolated test database.');
const schema=`fp_journal_${process.pid}_${Date.now()}`,admin=createPool(databaseUrl),pool=new Pool({connectionString:databaseUrl,options:`-c search_path=${schema}`,max:12});
const origin='http://127.0.0.1:4310',app=createApp(pool,origin);
before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);});
after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
beforeEach(async()=>{await pool.query('TRUNCATE communities,login_attempts,auth_rate_limits CASCADE');await seedLocal(pool);});
type Session={cookie:string;csrf:string;user:{user_id:string;community_id:string}};
async function api(path:string,session?:Session,body?:unknown,version?:string,key:string=randomUUID()){
 const response=await app.request(origin+'/api/v1'+path,{method:body===undefined?'GET':'POST',headers:{Origin:origin,...(session?{Cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...(body===undefined?{}:{'Content-Type':'application/json','Idempotency-Key':key,...(version?{'If-Match':`"${version}"`}:{})})},body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,data:await response.json() as any,response};
}
async function login(index=0):Promise<Session>{const r=await api('/auth/login',undefined,{email:DEMO_USERS[index].email,password:DEMO_PASSWORD});assert.equal(r.status,200);return {cookie:r.response.headers.get('set-cookie')!.split(';')[0],csrf:r.data.csrf_token,user:{...r.data.user,community_id:(await pool.query('SELECT community_id FROM users WHERE user_id=$1',[r.data.user.user_id])).rows[0].community_id}};}
async function editor(){const s=await login();await pool.query('INSERT INTO community_journal_publisher(community_id,owner_ref) VALUES($1,$2)',[s.user.community_id,s.user.user_id]);return s;}
async function key(s:Session){const r=await api('/me/community-journal/keys',s,{label:'test'});assert.equal(r.status,201,JSON.stringify(r.data));return r.data;}
function payload(){const person={slug:'demo',display_name:'合成測試人物',intro:'合成資料',kind:'person',color:'#abcdef',avatar:{url:'/media/public/'+[...journalMedia][0],alt:'合成資料',width:null,height:null,display_fit:'contain',object_position:'50% 50%'},role:'測試',category:'測試',tags:[]};return {schema_version:1,source_revision:'a'.repeat(64),people:[person],journals:[{date:'2026-10-22',title:'合成測試日誌',excerpt:'合成內容，不是真實群組記錄',version:1,coverage:{is_partial:true},blocks:[{type:'paragraph',text:'<script>not executable</script>'}],development_items:[],decisions:[],people:[person],hero:null}]};}
async function agent(token:string,body:unknown=payload(),idem=randomUUID(),extra:Record<string,string>={}){const raw=typeof body==='string'?body:JSON.stringify(body);const r=await app.request(origin+'/agent-api/v1/journal-submissions',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Idempotency-Key':idem,...extra},body:raw});return {status:r.status,data:await r.json() as any,raw};}
async function receipt(token:string,idem:string){const r=await app.request(origin+'/agent-api/v1/journal-submissions/receipts/'+idem,{headers:{Authorization:'Bearer '+token}});return {status:r.status,data:await r.json() as any};}

test('only the explicitly assigned member may mint a journal key; sessions and CSRF remain required',async()=>{const s=await login();assert.equal((await api('/me/community-journal/keys',s,{label:'test'})).status,403);assert.equal((await api('/me/community-journal')).status,401);await pool.query('INSERT INTO community_journal_publisher(community_id,owner_ref) VALUES($1,$2)',[s.user.community_id,s.user.user_id]);assert.equal((await api('/me/community-journal/keys',{...s,csrf:'wrong'},{label:'test'})).status,403);});
test('key is shown once and neither stored nor replayed in command receipts',async()=>{const s=await editor(),idem=randomUUID();const one=await api('/me/community-journal/keys',s,{label:'test'},undefined,idem),again=await api('/me/community-journal/keys',s,{label:'test'},undefined,idem);assert.match(one.data.token,/^fjp_/);assert.equal(again.data.token,null);for(const table of ['community_journal_keys','command_receipts','transition_journal']){const rows=await pool.query(`SELECT row_to_json(t) AS row FROM ${table} t`);assert.equal(JSON.stringify(rows.rows).includes(one.data.token),false);}});
test('agent submission stays private, uses exact HTTP byte digest and safely retries',async()=>{const s=await editor(),k=await key(s),idem=randomUUID(),raw=' '+JSON.stringify(payload())+'\n';const one=await agent(k.token,raw,idem),again=await agent(k.token,raw,idem);assert.equal(one.status,201,JSON.stringify(one.data));assert.equal(one.data.payload_sha256,createHash('sha256').update(raw).digest('hex'));assert.equal(again.data.submission_id,one.data.submission_id);assert.deepEqual((await api('/public/journal')).data.data,{people:[],journals:[]});const got=await receipt(k.token,idem);assert.equal(got.status,200);assert.equal(got.data.submission_id,one.data.submission_id);assert.equal('payload' in got.data,false);assert.equal((await agent(k.token,JSON.stringify(payload()),idem)).status,409);});
test('same key concurrent requests create one immutable draft',async()=>{const s=await editor(),k=await key(s),idem=randomUUID();const replies=await Promise.all([agent(k.token,payload(),idem),agent(k.token,payload(),idem)]);assert.equal(replies[0].status,201);assert.equal(replies[1].status,201);assert.equal(replies[0].data.submission_id,replies[1].data.submission_id);});
test('different keys cannot read each others receipts',async()=>{const s=await editor(),a=await key(s),b=await key(s),idem=randomUUID();await agent(a.token,payload(),idem);assert.equal((await receipt(b.token,idem)).status,404);});
test('revoked and expired keys cannot submit or replay receipts',async()=>{const s=await editor(),a=await key(s),idem=randomUUID();await agent(a.token,payload(),idem);await api('/me/community-journal/keys/'+a.key.key_id+'/revoke',s,{});assert.equal((await agent(a.token,payload(),idem)).status,401);assert.equal((await receipt(a.token,idem)).status,401);const b=await key(s);await pool.query('UPDATE community_journal_keys SET expires_at=now()-interval \'1 second\' WHERE key_id=$1',[b.key.key_id]);assert.equal((await agent(b.token)).status,401);});
test('publisher reassignment and disabled member invalidate existing agent authority',async()=>{const s=await editor(),k=await key(s),other=await login(1);await pool.query('UPDATE community_journal_publisher SET owner_ref=$1',[other.user.user_id]);assert.equal((await agent(k.token)).status,403);await pool.query('UPDATE community_journal_publisher SET owner_ref=$1',[s.user.user_id]);await pool.query('UPDATE users SET active=false WHERE user_id=$1',[s.user.user_id]);assert.equal((await agent(k.token)).status,401);});
test('publication requires current owner, exact digest, version and explicit consent; withdraw removes public data',async()=>{const s=await editor(),k=await key(s),other=await login(1),draft=await agent(k.token);assert.equal(draft.status,201);const path='/me/community-journal/submissions/'+draft.data.submission_id+'/publish',body={consent_to_publish:true,payload_sha256:draft.data.payload_sha256};assert.equal((await api(path,other,body,'1')).status,403);assert.equal((await api(path,s,body)).status,428);assert.equal((await api(path,s,{...body,payload_sha256:'b'.repeat(64)},'1')).status,412);assert.equal((await api(path,s,{...body,consent_to_publish:false},'1')).status,422);const published=await api(path,s,body,'1');assert.equal(published.status,200,JSON.stringify(published.data));assert.equal((await api('/public/journal')).data.data.journals[0].title,payload().journals[0].title);const withdrawn=await api('/me/community-journal/withdraw',s,{},published.data.aggregate_version);assert.equal(withdrawn.status,200);assert.equal((await api('/public/journal')).data.data.journals.length,0);});
test('agent cookies or skill keys cannot authorize publication or journal submission',async()=>{const s=await editor();assert.equal((await agent('fpk_'+'a'.repeat(43))).status,401);assert.equal((await agent('bad',payload(),randomUUID(),{Cookie:s.cookie})).status,401);const k=await key(s);assert.equal((await agent(k.token,payload(),randomUUID(),{Origin:'https://foreign.invalid'})).status,403);});
test('strict schema rejects private fields, unknown images, duplicate dates and inconsistent people',()=>{const original=payload();assert.equal(snapshotSchema.safeParse(original).success,true);assert.equal(snapshotSchema.safeParse({...original,authorization:'private'}).success,false);const bad=payload();bad.people[0].avatar.url='/media/private/'+'a'.repeat(64)+'.png';assert.equal(snapshotSchema.safeParse(bad).success,false);const duplicate=payload();duplicate.journals.push(duplicate.journals[0]);assert.equal(snapshotSchema.safeParse(duplicate).success,false);});
test('body bounds and malformed JSON are rejected before storage',async()=>{const s=await editor(),k=await key(s);assert.equal((await agent(k.token,'{broken')).status,400);assert.equal((await agent(k.token,' '.repeat(2*1024*1024+1))).status,413);assert.equal((await agent(k.token,payload(),randomUUID(),{'Content-Type':'text/plain'})).status,415);assert.equal((await pool.query('SELECT count(*) FROM community_journal_submissions')).rows[0].count,'0');});
test('journal images reserve space and the welcome illustration loads eagerly',()=>{
 const root=new URL('../../apps/portal-web/',import.meta.url);
 const app=readFileSync(new URL('src/journal/App.tsx',root),'utf8');
 const activity=readFileSync(new URL('src/journal/Activity.tsx',root),'utf8');
 const css=readFileSync(new URL('public/journal-assets/journal.css',root),'utf8');
 for(const img of (app+activity).match(/<img [^>]+>/g)??[]){
  if(img.includes('loading='))assert.match(img,/decoding="async"/);
  // The two wide illustrations take their box from the stylesheet (checked below).
  if(!img.includes('workshopSrcSet')){assert.match(img,/width=/);assert.match(img,/height=/);}
 }
 assert.match(app,/className="welcome-art"><img [^>]*loading="eager"/);
 assert.ok(app.includes("const workshop=asset('shared-workshop-1104.webp')"));
 assert.ok(app.includes("${workshop} 1104w, ${asset('shared-workshop-1536.webp')} 1536w"));
 assert.ok(app.includes('src={workshop} srcSet={workshopSrcSet} sizes={welcomeSizes}'));
 assert.ok(app.includes("const brandMark=asset('freedom-mark-v2-132.png')"));
 assert.equal(app.match(/src=\{brandMark\}/g)?.length,2);
 assert.ok(css.includes("url('/journal-assets/mist-background.webp')"));
 for(const selector of ['.welcome-art > img','.article-figure img']){
  assert.match(css.split(selector)[1].split('}')[0],/aspect-ratio:/);
 }
});
test('journal previews read one published entry and never reveal draft or withdrawn text',async()=>{
 const s=await editor(),k=await key(s),data=payload();
 const entry=data.journals[0],path='/journal/entries/'+entry.date;
 entry.title='A "quote" < B & C 🛠️';
 const prefix='📖 '+'word '.repeat(30)+'end';
 entry.excerpt=prefix+' unfinishedlongword';
 data.journals.push({...entry,date:'2026-10-21',title:'Without summary',excerpt:' \n ',blocks:[{type:'paragraph',text:' '},...entry.blocks]});
 const draft=await agent(k.token,data);
 assert.equal(draft.status,201);
 const statements:string[]=[];
 const recorded=createApp({async query(sql:string,params:unknown[]){
  statements.push(sql);
  return pool.query(sql,params);
 }} as unknown as Pool,origin);
 async function read(url:string){
  statements.length=0;
  const response=await recorded.request(origin+url+'?via=ignored');
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(statements.length,1);
  const html=await response.text();
  assert.doesNotMatch(html,/name="robots"|<script>not executable/);
  return html;
 }
 const generic='自由工坊共創誌';
 const before=await read(path);
 const genericTags=assertPublicHead(before,origin+path);
 assert.equal(genericTags.get('og:title'),generic);
 assert.doesNotMatch(before,/quote|unfinishedlongword|📖/);
 assert.equal(assertPublicHead(await read('/journal/people/demo'),origin+'/journal/people/demo').get('og:title'),generic);
 const published=await api('/me/community-journal/submissions/'+draft.data.submission_id+'/publish',s,
  {consent_to_publish:true,payload_sha256:draft.data.payload_sha256},'1');
 assert.equal(published.status,200);
 const html=await read(path);
 const tags=assertPublicHead(html,origin+path,'article');
 const escaped='A &quot;quote&quot; &lt; B &amp; C 🛠️';
 assert.ok(html.includes('<title>'+escaped+'</title>'));
 assert.equal(tags.get('og:title'),escaped);
 assert.equal(tags.get('description'),prefix);
 assert.equal(tags.get('og:image'),origin+'/brand/og-freedom-workshop-20261030.jpg');
 assert.equal(tags.get('og:image:width'),'1200');
 assert.equal(tags.get('og:image:height'),'628');
 assert.equal(tags.get('og:image:type'),'image/jpeg');
 const fallback='/journal/entries/2026-10-21';
 assert.equal(assertPublicHead(await read(fallback),origin+fallback,'article').get('description'),'&lt;script&gt;not executable&lt;/script&gt;');
 const person='/journal/people/demo';
 assert.equal(assertPublicHead(await read(person),origin+person).get('og:title'),data.people[0].display_name+'｜'+generic);
 for(const missing of ['/journal/entries/2099-04-01','/journal/people/missing','/journal/claude/people/demo']){
  const unknown=assertPublicHead(await read(missing),origin+missing);
  assert.ok(unknown.get('og:title')?.endsWith(generic));
  assert.equal(unknown.get('description'),genericTags.get('description'));
 }
 const withdrawn=await api('/me/community-journal/withdraw',s,{},published.data.aggregate_version);
 assert.equal(withdrawn.status,200);
 assert.equal(await read(path),before);
 assert.equal(assertPublicHead(await read(person),origin+person).get('og:title'),generic);
 // Even a stale publisher pointer cannot turn a withdrawn snapshot back into a public one.
 await pool.query('UPDATE community_journal_publisher SET published_submission_id=$1',[draft.data.submission_id]);
 assert.equal((await read(path)).match(/<title>(.*?)<\/title>/)?.[1],generic);
});

test('journal indexes carry their own social cards without reading a snapshot',async()=>{
 const offline=createApp({query(){throw Error('unexpected SQL');}} as unknown as Pool,origin);
 for(const path of ['/journal','/journal/people','/journal/claude','/journal/codex']){
  const response=await offline.request(origin+path);
  assert.equal(response.status,200);
  const tags=assertPublicHead(await response.text(),origin+path);
  assert.ok(tags.get('og:title')?.includes('自由工坊共創誌'));
  assert.equal(tags.get('og:image'),origin+'/brand/og-freedom-workshop-20261030.jpg');
 }
});

test('a failed preview read still serves the journal page with the generic card',async()=>{
 const failing=createApp({query(){return Promise.reject(Error('database unavailable'));}} as unknown as Pool,origin);
 for(const path of ['/journal/entries/2026-10-20','/journal/people/demo']){
  const response=await failing.request(origin+path);
  assert.equal(response.status,200);
  assert.equal(assertPublicHead(await response.text(),origin+path).get('og:title'),'自由工坊共創誌');
 }
});

test('journal deep links use a native same-origin page without an iframe or external host',async()=>{for(const path of ['/journal','/journal/entries/2026-10-22','/journal/people/demo','/journal/manage']){const r=await app.request(origin+path);assert.equal(r.status,200);const html=await r.text();assert.match(html,/\/assets\/journal.js/);assert.equal(html.includes('<iframe'),false);assert.equal(html.includes('freetwai.evitina.tw'),false);}});
test('null public introductions remain null and invalid Unicode is rejected',()=>{const p=payload() as any;p.people[0].intro=null;p.journals[0].people[0].intro=null;assert.equal(snapshotSchema.parse(p).people[0].intro,null);p.journals[0].excerpt='\ud800';assert.equal(snapshotSchema.safeParse(p).success,false);});
test('a new snapshot cannot change public content before approval and obsolete drafts can be discarded',async()=>{const s=await editor(),k=await key(s),first=await agent(k.token);await api('/me/community-journal/submissions/'+first.data.submission_id+'/publish',s,{consent_to_publish:true,payload_sha256:first.data.payload_sha256},'1');const next=payload();next.journals[0].title='尚未核准的新版';const draft=await agent(k.token,next);assert.equal((await api('/public/journal')).data.data.journals[0].title,payload().journals[0].title);assert.equal((await api('/me/community-journal/submissions/'+draft.data.submission_id+'/discard',s,{})).status,200);assert.equal((await api('/me/community-journal/submissions/'+draft.data.submission_id+'/publish',s,{consent_to_publish:true,payload_sha256:draft.data.payload_sha256},'2')).status,409);});

// The source relationship is publisher-supplied data, never inferred from a name.
import {journalActivity} from '../../modules/community-journal/activity.js';
import {journalView,sourceMessagesView} from '../../apps/portal-web/src/journal/journal-api.js';
import {githubParts,relatedRepositories} from '../../apps/portal-web/src/journal/github-repos.js';
import {linkParts} from '../../apps/portal-web/src/journal/link-parts.js';
import {activityView,paginateMessages} from '../../apps/portal-web/src/journal/activity-data.js';
function withSources(day='2026-10-24'){
 const p=payload() as any;p.journals[0].date=day;
 const source={time:day+'T12:00:00+08:00',text:'合成討論 https://github.com/example/demo.git?tracking=fixture#readme',sender_name:'合成測試人物',sender_avatar:{url:p.people[0].avatar.url,display_fit:'contain',object_position:'50% 50%'},source_key:'b'.repeat(64),person_slug:'demo'};
 p.journals[0].blocks=[{type:'heading',text:'合成話題',source_messages:[source]},{type:'paragraph',text:'查閱 https://example.org/reference ，再共同確認。'}];
 p.journals[0].reading_note={conclusion:'合成結論',priority_todo:'核對來源',discussion_question:''};
 return p;
}
test('new source and note fields round trip, old snapshots remain valid and private source fields fail closed',()=>{
 const p=withSources();assert.deepEqual(snapshotSchema.parse(p),p);assert.equal(snapshotSchema.safeParse(payload()).success,true);
 for(const field of ['source_refs','actor_subject','line_uid']){const bad=withSources();bad.journals[0].blocks[0].source_messages[0][field]='private';assert.equal(snapshotSchema.safeParse(bad).success,false);}
 const bad=withSources();bad.journals[0].blocks[1].source_messages=[];assert.equal(snapshotSchema.safeParse(bad).success,false);
});
test('source references require known identity and opaque stable keys, reject conflicts and invalid dates/media',()=>{
 for(const change of [(m:any)=>delete m.source_key,(m:any)=>m.source_key='line-123456',(m:any)=>m.person_slug='unknown',(m:any)=>m.time='2026-02-30T12:00:00+08:00',(m:any)=>m.time='2026-10-23T12:00:00+08:00',(m:any)=>m.sender_avatar.url='https://foreign.invalid/track.png',(m:any)=>delete m.sender_name]){
  const bad=withSources();change(bad.journals[0].blocks[0].source_messages[0]);assert.equal(snapshotSchema.safeParse(bad).success,false);
 }
 const p=withSources(),b=p.journals[0].blocks[0];p.journals[0].blocks.push({...b,text:'另一章',source_messages:[{...b.source_messages[0],text:'同key不同內容'}]});assert.equal(snapshotSchema.safeParse(p).success,false);
});
test('published activity deduplicates stable sources, excludes AI and never matches display names',()=>{
 const p=withSources(),ai={...p.people[0],slug:'assistant',kind:'assistant'};p.people.push(ai);const b=p.journals[0].blocks[0],m=b.source_messages[0];
 b.source_messages.push({...m,source_key:'c'.repeat(64),person_slug:'assistant'},{time:m.time,text:'相同名字仍不猜身分',sender_name:m.sender_name});p.journals[0].blocks.push({...b,text:'同一原話重複引用'});
 const result=journalActivity(snapshotSchema.parse(p),'week',new Date('2026-10-24T04:00:00Z'));assert.equal(result.messages.length,1);assert.deepEqual(result.people,[{slug:'demo',count:1}]);assert.equal(result.messages[0].chapter_id,'section-0');assert.equal(result.unattributed_count,2);
 assert.equal(activityView(result).messages[0].person,'demo');const broken={...result,people:[{slug:'demo',count:9}]};assert.throws(()=>activityView(broken),/invalid_data/);
});
test('activity uses Taipei calendar days and only the requested week or month, including zero-count humans',()=>{
 const p=withSources(),base=p.journals[0];p.journals=[];
 for(const [i,day] of ['2026-09-24','2026-09-25','2026-10-17','2026-10-18','2026-10-24','2026-10-25'].entries()){
  const j=structuredClone(base);j.date=day;j.blocks[0].source_messages[0].time=day+'T01:00:00+08:00';j.blocks[0].source_messages[0].source_key=String(i).repeat(64);p.journals.push(j);
 }
 const parsed=snapshotSchema.parse(p),now=new Date('2026-10-23T16:30:00Z');
 const week=journalActivity(parsed,'week',now),month=journalActivity(parsed,'month',now);
 assert.deepEqual(week.range,{start:'2026-10-18',end:'2026-10-24',time_zone:'Asia/Taipei'});assert.equal(week.messages.length,2);assert.equal(month.messages.length,4);
 assert.equal(journalActivity(parsed,'week',new Date('2027-01-01T00:00:00Z')).people[0].count,0);
});
test('source rendering keeps safe same-origin avatars and optional notes, rejects invalid dates and does not invent sources',()=>{
 const p=snapshotSchema.parse(withSources()),view=journalView(p.journals[0]);assert.equal(view.chapters[0].sourceMessages.length,1);assert.match(view.chapters[0].sourceMessages[0].senderAvatar!.url,/^\/journal-assets\//);assert.equal(view.readingNote.conclusion,'合成結論');assert.equal(view.readingNote.discussionQuestion,'');
 assert.equal(journalView(snapshotSchema.parse(payload()).journals[0]).chapters[0].sourceMessages.length,0);
 assert.deepEqual(sourceMessagesView([{time:'2026-02-30T12:00:00+08:00',text:'bad'},{time:'2026-10-24T12:00:00',text:'missing zone'}]),[]);
});
test('repository links are canonical, deduplicated, clickable only for real repository-shaped URLs',()=>{
 const text='參考 https://github.com/example/demo.git?tracking=1#readme)、 https://github.com/EXAMPLE/demo';
 assert.deepEqual(relatedRepositories([{text}]),['https://github.com/example/demo']);assert.equal(githubParts(text).filter(p=>p.href).length,2);
 for(const url of ['https://github.com.evil.invalid/example/demo','https://user:secret@github.com/example/demo','https://github.com:443/example/demo','https://github.com/example','https://github.com/example/demo/issues','https://github.com/settings/profile','javascript:alert(1)'])assert.equal(githubParts(url).some(p=>p.href),false,url);
 assert.equal(linkParts('https://user:secret@example.org/path javascript:alert(1)').some(p=>p.href),false);
 assert.equal(linkParts('來源 https://example.org/reference。')[1]?.href,'https://example.org/reference');
 assert.deepEqual(paginateMessages([1,2,3,4,5,6],2),{pages:2,currentPage:2,pageMessages:[6]});
});
test('source and note fields persist through real submit/review/publish; drafts and withdrawal do not appear in activity',async()=>{
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date()),p=withSources(day),s=await editor(),k=await key(s),draft=await agent(k.token,p);
 assert.equal(draft.status,201,JSON.stringify(draft.data));assert.equal((await api('/public/journal/activity?period=week')).data.data.messages.length,0);
 const read=await api('/me/community-journal/submissions/'+draft.data.submission_id,s);assert.deepEqual(read.data.payload,p);
 const pub=await api('/me/community-journal/submissions/'+draft.data.submission_id+'/publish',s,{consent_to_publish:true,payload_sha256:draft.data.payload_sha256},'1');assert.equal(pub.status,200);
 assert.deepEqual((await api('/public/journal')).data.data,p);const active=await api('/public/journal/activity?period=week');assert.equal(active.status,200);assert.equal(active.response.headers.get('cache-control'),'no-store');assert.equal(active.data.data.messages.length,1);
 assert.equal((await api('/public/journal/activity?period=year')).status,422);assert.equal((await api('/public/journal/activity?period=week&period=month')).status,422);assert.equal((await api('/public/journal/activity?private=1')).status,422);
 await api('/me/community-journal/withdraw',s,{},pub.data.aggregate_version);assert.equal((await api('/public/journal/activity?period=month')).data.data.messages.length,0);
});

test('activity orders timestamps by instant across different UTC offsets',()=>{
 const p=withSources(),m=p.journals[0].blocks[0].source_messages[0];
 p.journals[0].blocks[0].source_messages=[{...m,time:'2026-10-24T12:00:00+08:00'},{...m,time:'2026-10-24T05:00:00Z',source_key:'c'.repeat(64)}];
 const result=journalActivity(snapshotSchema.parse(p),'week',new Date('2026-10-24T12:00:00Z'));
 assert.deepEqual(result.messages.map(m=>m.time),['2026-10-24T05:00:00Z','2026-10-24T12:00:00+08:00']);
});


test('article links exclude enclosing punctuation while preserving balanced URL parentheses and all text',()=>{
 const cases:[string,string[]][]=[
  ['See (https://example.org/reference).',['https://example.org/reference']],
  ['((https://example.org/reference))',['https://example.org/reference']],
  ['https://example.org/reference).',['https://example.org/reference']],
  ['https://example.org/reference.)',['https://example.org/reference']],
  ['https://example.org/wiki/Topic_(detail)',['https://example.org/wiki/Topic_(detail)']],
  ['(https://example.org/wiki/Topic_(detail)).',['https://example.org/wiki/Topic_(detail)']],
  ['https://example.org/a_(b_(c)))',['https://example.org/a_(b_(c))']],
  ['https://example.org/search?q=(detail)#section_(one)',['https://example.org/search?q=(detail)#section_(one)']],
  ['(https://example.org/a%28b%29)',['https://example.org/a%28b%29']],
  ['來源（https://example.org/reference）。',['https://example.org/reference']],
  ['(https://example.org/one), (http://example.org/two).',['https://example.org/one','http://example.org/two']],
  ['(https://user:secret@example.org/private) javascript:alert(1)',[]],
 ];
 for(const [text,hrefs] of cases){const parts=linkParts(text);assert.deepEqual(parts.filter(p=>p.href).map(p=>p.href),hrefs,text);assert.equal(parts.map(p=>p.text).join(''),text);}
});


import {communitySnapshot,communityOf} from '../../modules/community-journal/community.js';
import {parseRoute,canonicalPath,journalUrl,personUrl} from '../../apps/portal-web/src/journal/routes.js';
function multipleCommunities(day='2026-10-24'){
 const combined=withSources(day);combined.people=[];combined.journals=[];
 for(const community of ['freedom','claude','codex']){
  const source=withSources(day),person={...source.people[0],community,display_name:community+' 合成人物'};
  const entry={...source.journals[0],community,title:community+' 合成日誌',people:[person]};
  entry.blocks[0].source_messages[0].text=community+' 合成原話';
  combined.people.push(person);combined.journals.push(entry);
 }
 return combined;
}
test('same date and same slug coexist across source communities without sharing identity or source keys',()=>{
 const p=multipleCommunities();assert.deepEqual(snapshotSchema.parse(p),p);
 for(const community of ['freedom','claude','codex'] as const){
  const scoped=communitySnapshot(p,community);assert.equal(scoped.journals.length,1);assert.equal(scoped.people.length,1);
  assert.equal(scoped.people[0].display_name,community+' 合成人物');
  const activity=journalActivity(snapshotSchema.parse(p),'week',new Date('2026-10-24T04:00:00Z'),community);
  assert.equal(activity.messages.length,1);assert.equal(activity.messages[0].text,community+' 合成原話');assert.deepEqual(activity.people,[{slug:'demo',count:1}]);
 }
 const duplicate=multipleCommunities();duplicate.journals.push(duplicate.journals[1]);assert.equal(snapshotSchema.safeParse(duplicate).success,false);
 const repeatedPerson=multipleCommunities();repeatedPerson.people.push(repeatedPerson.people[1]);assert.equal(snapshotSchema.safeParse(repeatedPerson).success,false);
 const legacyAlias=multipleCommunities();delete legacyAlias.journals[0].community;legacyAlias.journals.push({...legacyAlias.journals[0],community:'freedom'});assert.equal(snapshotSchema.safeParse(legacyAlias).success,false);
 assert.equal(communityOf({}),'freedom');assert.deepEqual(snapshotSchema.parse(payload()),payload());
});
test('community identity cannot fall back to another stream or infer identity from a shared slug',()=>{
 const unknown=multipleCommunities();unknown.journals[0].community='unknown';assert.equal(snapshotSchema.safeParse(unknown).success,false);
 const wrongPerson=multipleCommunities();wrongPerson.journals[1].people=[wrongPerson.people[2]];assert.equal(snapshotSchema.safeParse(wrongPerson).success,false);
 const wrongSource=multipleCommunities();wrongSource.people=wrongSource.people.filter((p:any)=>p.community!=='claude');wrongSource.journals[1].people=[];assert.equal(snapshotSchema.safeParse(wrongSource).success,false);
 const conflict=multipleCommunities();const block=conflict.journals[1].blocks[0];block.source_messages.push({...block.source_messages[0],text:'same stream changed source'});assert.equal(snapshotSchema.safeParse(conflict).success,false);
});
test('community deep links and legacy bookmarks keep stream, date, person and chapter',()=>{
 assert.deepEqual(parseRoute('/journal/entries/2026-10-24'),{page:'journal',date:'2026-10-24'});
 for(const community of ['claude','codex'] as const){
  assert.deepEqual(parseRoute('/journal/'+community),{page:'home',community});
  assert.deepEqual(parseRoute(journalUrl('2026-10-24','',community)),{page:'journal',date:'2026-10-24',community});
  assert.deepEqual(parseRoute(personUrl('demo',community)),{page:'people',person:'demo',community});
  assert.equal(canonicalPath('https://example.test/journal/'+community+'/people?person=demo'),personUrl('demo',community));
  assert.equal(canonicalPath('https://example.test/journal/'+community+'/entries/2026-10-24?chapter=section-0'),journalUrl('2026-10-24','section-0',community));
 }
 for(const path of ['/journal/unknown/entries/2026-10-24','/journal/claude/codex','/journal/codex/entries/2026-02-30'])assert.equal(parseRoute(path).page,'not-found');
});
test('multi-community immutable snapshot submits, reviews and publishes atomically with isolated public reads',async()=>{
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date()),p=multipleCommunities(day),s=await editor(),k=await key(s),idem=randomUUID();
 const draft=await agent(k.token,p,idem);assert.equal(draft.status,201,JSON.stringify(draft.data));
 assert.equal((await agent(k.token,p,idem)).data.submission_id,draft.data.submission_id);
 assert.deepEqual((await api('/public/journal?community=claude')).data.data,{people:[],journals:[]});
 assert.deepEqual((await api('/me/community-journal/submissions/'+draft.data.submission_id,s)).data.payload,p);
 const publish=await api('/me/community-journal/submissions/'+draft.data.submission_id+'/publish',s,{consent_to_publish:true,payload_sha256:draft.data.payload_sha256},'1');assert.equal(publish.status,200);
 assert.deepEqual((await api('/public/journal')).data.data,p);
 for(const community of ['freedom','claude','codex'] as const){
  const read=await api('/public/journal?community='+community);assert.equal(read.status,200);assert.deepEqual(read.data.data,communitySnapshot(p,community));assert.equal(read.data.payload_sha256,draft.data.payload_sha256);
  const article=journalUrl(day,'',community),person=personUrl('demo',community);
  const entryTags=assertPublicHead(await (await app.request(origin+article)).text(),origin+article,'article');
  assert.equal(entryTags.get('og:title'),community+' 合成日誌');
  const personTags=assertPublicHead(await (await app.request(origin+person)).text(),origin+person);
  assert.ok(personTags.get('og:title')?.startsWith(community+' 合成人物｜'));
  const active=await api('/public/journal/activity?period=week&community='+community);assert.equal(active.status,200);assert.equal(active.data.data.messages.length,1);assert.equal(active.data.data.messages[0].text,community+' 合成原話');
 }
 assert.equal((await api('/public/journal/activity')).data.data.messages[0].text,'freedom 合成原話');
 for(const query of ['community=unknown','community=','community=claude&community=codex','private=1'])for(const endpoint of ['/public/journal?','/public/journal/activity?'])assert.equal((await api(endpoint+query)).status,422);
 assert.deepEqual((await api('/public/journal/media-manifest')).data.communities,['freedom','claude','codex']);
 const receiptRead=await receipt(k.token,idem);assert.equal(receiptRead.data.status,'published');
 await api('/me/community-journal/withdraw',s,{},publish.data.aggregate_version);
 for(const community of ['claude','codex'])assert.equal((await api('/public/journal?community='+community)).data.data.journals.length,0);
});

test('member door journal submission enforces publisher, CSRF, 2 MiB limit, idempotency and 10 pending drafts',async()=>{
 const nonEditor=await login(1);
 const denied=await api('/me/community-journal/submissions',nonEditor,payload());
 assert.equal(denied.status,403);
 assert.equal(denied.data.code,'journal_editor_required');
 const s=await editor();
 assert.equal((await api('/me/community-journal/submissions',undefined,payload())).status,401);
 assert.equal((await api('/me/community-journal/submissions',{...s,csrf:'wrong'},payload())).status,403);
 assert.equal((await api('/me/community-journal/submissions',s,payload(),undefined,'bad')).status,400);

 // Larger than 32 KiB default JSON limit (40+ KiB) still succeeds within 2 MiB.
 const big=payload() as any;
 big.journals[0].blocks=[
  {type:'paragraph',text:'大'.repeat(15000)},
  {type:'paragraph',text:'字'.repeat(15000)},
 ];
 const bigRaw=JSON.stringify(big);
 assert.ok(Buffer.byteLength(bigRaw,'utf8')>32768);
 const idem=randomUUID();
 const created=await api('/me/community-journal/submissions',s,big,undefined,idem);
 assert.equal(created.status,201,JSON.stringify(created.data));
 assert.equal(created.data.status,'ready_for_review');
 assert.equal(created.data.payload_sha256,createHash('sha256').update(bigRaw).digest('hex'));
 assert.deepEqual((await api('/public/journal')).data.data,{people:[],journals:[]});

 // Idempotent replay returns same receipt; different body returns 409.
 const replay=await api('/me/community-journal/submissions',s,big,undefined,idem);
 assert.equal(replay.status,201);
 assert.equal(replay.data.submission_id,created.data.submission_id);
 assert.equal((await api('/me/community-journal/submissions',s,payload(),undefined,idem)).status,409);

 // Readable and publishable through member editor routes.
 assert.deepEqual((await api('/me/community-journal/submissions/'+created.data.submission_id,s)).data.payload,big);
 const bad=payload() as any;bad.people[0].avatar.url='/media/private/'+'a'.repeat(64)+'.png';
 assert.equal((await api('/me/community-journal/submissions',s,bad)).status,422);

 // Exceeding 2 MiB fails with 413 body_too_large.
 const over2MiB=await app.request(origin+'/api/v1/me/community-journal/submissions',{
  method:'POST',
  headers:{Origin:origin,Cookie:s.cookie,'X-CSRF-Token':s.csrf,'Content-Type':'application/json','Idempotency-Key':randomUUID()},
  body:' '.repeat(2*1024*1024+1),
 });
 assert.equal(over2MiB.status,413);

 // At most 10 pending drafts (one already created above -> 9 more succeed, 10th extra fails 409 journal_draft_limit).
 for(let i=0;i<9;i++)assert.equal((await api('/me/community-journal/submissions',s,payload())).status,201);
 const eleventh=await api('/me/community-journal/submissions',s,payload());
 assert.equal(eleventh.status,409);
 assert.equal(eleventh.data.code,'journal_draft_limit');
});

test('member-door NULL key_id drafts appear in GET /me/community-journal, share the 10-draft cap with fjp_ keys, and publish/discard cleanly',async()=>{
 const s=await editor(),k=await key(s);
 const draft=await api('/me/community-journal/submissions',s,payload());
 assert.equal(draft.status,201,JSON.stringify(draft.data));
 assert.equal((await pool.query('SELECT key_id FROM community_journal_submissions WHERE submission_id=$1',[draft.data.submission_id])).rows[0].key_id,null);

 const state=await api('/me/community-journal',s);
 assert.equal(state.status,200,JSON.stringify(state.data));
 assert.equal(state.data.submissions.some((row:any)=>row.submission_id===draft.data.submission_id&&row.status==='ready_for_review'),true);

 // Mixed 10-pending limit: 1 member-door draft + 9 fjp_ drafts succeed; 11th via either door fails 409 journal_draft_limit.
 for(let i=0;i<9;i++)assert.equal((await agent(k.token)).status,201);
 assert.equal((await api('/me/community-journal/submissions',s,payload())).data.code,'journal_draft_limit');
 assert.equal((await agent(k.token)).data.code,'journal_draft_limit');

 // Publisher can publish the member-door NULL-key_id draft through the person-only route and withdraw it.
 const pub=await api(`/me/community-journal/submissions/${draft.data.submission_id}/publish`,s,{consent_to_publish:true,payload_sha256:draft.data.payload_sha256},state.data.aggregate_version);
 assert.equal(pub.status,200,JSON.stringify(pub.data));
 assert.equal((await api('/public/journal')).data.data.journals[0].title,payload().journals[0].title);
 const afterPub=await api('/me/community-journal',s);
 assert.equal(afterPub.data.published_submission_id,draft.data.submission_id);

 const withdrawn=await api('/me/community-journal/withdraw',s,{},pub.data.aggregate_version);
 assert.equal(withdrawn.status,200);
 assert.equal((await api('/public/journal')).data.data.journals.length,0);
});
