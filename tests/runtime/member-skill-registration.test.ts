import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Pool} from 'pg';
import {createPool,LOCAL_DATABASE_URL} from '../../packages/db/index.js';
import {migrate} from '../../scripts/database.js';
import {communityCatalog,skillBooksForGuild} from '../../modules/community/catalog.js';
import {skillMarkdown,pageHtml,skillAgentMarkdown} from '../../modules/development/service.js';
import {communityAuthorSources} from '../../modules/community/community-author-skills.js';
import {listSkillBooks} from '../../modules/positioning/onboarding.js';
import {guildTitles} from '../../modules/positioning/assessment.js';

const url=process.env.TEST_DATABASE_URL??LOCAL_DATABASE_URL,schema=`fp_member_books_${process.pid}_${Date.now()}`;
const db=createPool(url),pool=new Pool({connectionString:url,options:`-c search_path=${schema}`});
before(async()=>{await db.query(`CREATE SCHEMA ${schema}`);await migrate(pool);});
after(async()=>{await pool.end();await db.query(`DROP SCHEMA ${schema} CASCADE`);await db.end();});

test('registered member books retain named original credit, original PR targets and accurate source limitations',()=>{
  for(const [id,name,repo,guild] of [
    ['local-workspace-mcp','Mini','arumwu/local-workspace-mcp','guild_ai_field'],
    ['editkin','Hao','Hao0321/Editkin','guild_media_automation'],
    ['positioning-companion','Jason','jason201385-commits/positioning-companion','guild_talent_direction'],
    ['freedom-party-guild-lounge','David','davidni0729/freedom-party-guild-lounge','guild_event_space'],
  ]){
    const book=communityCatalog.skill_books.find(value=>value.id===id)!;
    assert.equal(book.guide?.author_name,name);assert.equal(book.upstream_url,'https://github.com/'+repo);
    assert.equal(book.repository_url,book.upstream_url);assert.equal(book.star_url,book.upstream_url);
    assert.ok(skillBooksForGuild(guild).some(value=>value.id===id));
    const md=skillMarkdown(id)!;assert.ok(md.includes('作者：'+name));
    assert.ok(pageHtml(book.title,md,`/development/skills/${id}.md`).includes('作者：'+name));
    assert.ok(skillAgentMarkdown(id)?.includes('預設 PR 目標：'+repo+':main'));
  }
  assert.match(communityCatalog.skill_books.find(value=>value.id==='editkin')!.guide!.status,/GPL 社群原始碼.*0\.16\.0.*免費閉源版.*無法輸出影片或自動存檔/);
  assert.equal(communityCatalog.skill_books.find(value=>value.id==='freedom-party-guild-lounge')!.license_status,'NOASSERTION');
});

test('community works credit their stated authors and use the actual upstream branch and source limitations',()=>{
  for(const [id,source] of Object.entries(communityAuthorSources)){
    const book=communityCatalog.skill_books.find(value=>value.id===id)!;
    assert.equal(book.guide?.author_name,source.author);
    assert.equal(book.source_commit,source.sha);assert.equal(book.repository_url,'https://github.com/'+source.repo);
    assert.equal(book.star_url,book.repository_url);assert.equal(book.fork_url,book.repository_url+'/fork');
    assert.equal(book.guide?.reading_url,book.repository_url+'/blob/'+source.sha+'/'+source.reading);
    for(const guild of source.guilds)assert.ok(skillBooksForGuild(guild).some(value=>value.id===id));
    const branch=['aiwff-runtime','line-persona','autovtuber'].includes(id)?'master':'main';
    assert.ok(skillAgentMarkdown(id)?.includes('預設 PR 目標：'+source.repo+':'+branch));
    assert.ok(skillMarkdown(id)?.includes((book.guide?.credit_role??'作者')+'：'+source.author));
  }
  const status=(id:string)=>communityCatalog.skill_books.find(book=>book.id===id)!.guide!.status;
  assert.match(status('bidding-radar-concept'),/沒有可安裝程式/);
  assert.match(status('ai-avatar-bot'),/Haru.*專有授權/);
  assert.match(status('aiwff-runtime'),/mock.*不需 API key/);
  assert.match(status('aiwff-runtime'),/沒有檔案工具/);
  assert.match(status('aiwff-runtime'),/登入連結/);
  assert.match(status('line-persona'),/LINE 訊息仍經 LINE 服務/);
  assert.match(status('anti-gambling-trader-tw'),/不保證獲利.*PaperBroker/);
  const manual=['video-to-podcast-toolkit','autovtuber','coding-audit-harness'] as const;
  for(const id of manual){
    const book=communityCatalog.skill_books.find(value=>value.id===id)!;
    assert.equal(book.guide?.reviewed_at,id==='video-to-podcast-toolkit'?'2026-10-01':'2026-12-29');
    assert.deepEqual(book.official_guild_keys,[]);
    for(const guild of Object.keys(guildTitles))assert.equal(skillBooksForGuild(guild).some(value=>value.id===id),false,`${guild} designates ${id}`);
  }
  assert.equal(communityCatalog.skill_books.find(value=>value.id==='autovtuber')!.license_status,'NOASSERTION');
  assert.match(status('autovtuber'),/NOASSERTION/);
  assert.match(status('autovtuber'),/VRM 0\.x 底模/);
  assert.match(status('video-to-podcast-toolkit'),/Gemini/);
  assert.match(status('video-to-podcast-toolkit'),/min_duration_sec/);
  assert.match(status('coding-audit-harness'),/不是沙箱/);
  const seo=communityCatalog.skill_books.find(book=>book.id==='open-seo-advisor')!;
  assert.equal(seo.guide?.author_name,'阿軒哥哥（阿軒割割）');
  assert.equal(seo.source_commit,'c3d1771ae1aa4cd5899b5b892c0b157caf8e5263');
  assert.equal(seo.repository_url,'https://github.com/mars-tw/open-seo-advisor-skill');
  assert.equal(seo.license_status,'Apache-2.0');
  assert.deepEqual(seo.official_guild_keys,['guild_marketing']);
  assert.ok(skillBooksForGuild('guild_marketing').some(book=>book.id==='open-seo-advisor'));
  assert.equal(seo.guide?.reviewed_at,'2026-12-29');
  assert.match(seo.guide!.status,/Apache-2\.0/);
  assert.match(seo.guide!.status,/離線網站骨架與技術檢查/);
  assert.match(seo.guide!.status,/agent 依品牌實作頁面、內容、功能與圖像/);
  assert.match(seo.guide!.status,/Cloudflare、Firebase Hosting、GCP Cloud Run/);
  assert.match(seo.guide!.status,/免費額度須由會員自行查核/);
  assert.match(seo.guide!.status,/noindex/);
  const steps=seo.guide!.first_steps.join('\n');
  assert.match(steps,/seo-advisor audit consultant --source \.\/my-site/);
  assert.match(steps,/seo-advisor auto-demo/);
  assert.match(steps,/\.\/install\.sh/);
});

// The author-book designations in effect when migration 033 shipped. Later curation moved several of these
// books to 社群技能書; the migration and its grants stay as written, and listSkillBooks hides what no guild designates now.
const migration033=[['guild_opportunity_partnership','bidding-radar-concept'],['guild_ai_field','bidding-radar-concept'],['guild_ai_vibe','aiwff-runtime'],['guild_ai_field','aiwff-runtime'],
  ['guild_marketing','n8n-marketing-flows'],['guild_ai_field','n8n-marketing-flows'],['guild_ai_field','anti-gambling-trader-tw'],['guild_ai_vibe','web-card-game-skill'],['guild_ai_vibe','ai-avatar-bot'],
  ['guild_member_operations','ai-avatar-bot'],['guild_ai_field','ai-manga-translator'],['guild_media_automation','ai-manga-translator'],['guild_member_operations','line-persona'],['guild_ai_field','line-persona']] as const;

const migration060=[['guild_marketing','open-seo-advisor']] as const;

test('migration 033 grants its author-book designations to active members, covers every current one and replays without changing prior grants',async()=>{
  // Current author designations are the 033 grants plus later listing migrations. 033 itself stays as shipped.
  const granted=[...migration033,...migration060];
  for(const [id,source] of Object.entries(communityAuthorSources))for(const guild of source.guilds)assert.ok(granted.some(([key,book])=>key===guild&&book===id),`${guild} → ${id} needs a grant migration`);
  const community=randomUUID();await pool.query('INSERT INTO communities VALUES($1,$2)',[community,'Synthetic eight-book publication']);
  const guilds=[...new Set(migration033.map(([guild])=>guild))];
  const expected:{user_id:string;guild_key:string;book_id:string}[]=[];
  for(const guild of guilds){
    for(const [active,state] of [[true,'active'],[true,'left'],[false,'active']] as const){
      const id=randomUUID();await pool.query('INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,active) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,community,id+'@example.invalid','Synthetic','unused',randomUUID(),active]);
      await pool.query('INSERT INTO positioning_profession_memberships(membership_id,community_id,user_id,guild_key,state) VALUES($1,$2,$3,$4,$5)',[randomUUID(),community,id,guild,state]);
      if(active&&state==='active')for(const [,book] of migration033.filter(([key])=>key===guild))expected.push({user_id:id,guild_key:guild,book_id:book});
    }
  }
  const sql=await readFile(new URL('../../migrations/033_community_author_skills.sql',import.meta.url),'utf8');
  await pool.query(sql);
  const first=(await pool.query('SELECT * FROM member_skill_book_grants WHERE community_id=$1 ORDER BY user_id,book_id',[community])).rows;
  const sorted=(rows:typeof expected)=>rows.map(row=>JSON.stringify([row.user_id,row.guild_key,row.book_id])).sort();
  assert.deepEqual(sorted(first),sorted(expected));
  const publications=(await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows;
  await pool.query(sql);
  assert.deepEqual((await pool.query('SELECT * FROM member_skill_book_grants WHERE community_id=$1 ORDER BY user_id,book_id',[community])).rows,first);
  assert.deepEqual((await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows,publications);
  assert.equal((await pool.query('SELECT count(*) FROM development_grants')).rows[0].count,'0');
});

test('migration 070 publishes the three manually registered works and replays without changes',async()=>{
  const ids=['autovtuber','coding-audit-harness','video-to-podcast-toolkit'];
  const present=(await pool.query('SELECT book_id FROM skill_publications WHERE book_id=ANY($1::text[]) ORDER BY book_id',[ids])).rows.map(row=>row.book_id);
  assert.deepEqual(present,ids);
  const snapshot=(await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows;
  const grantsBefore=(await pool.query('SELECT count(*) FROM member_skill_book_grants WHERE book_id=ANY($1::text[])',[ids])).rows[0].count;
  const sql=await readFile(new URL('../../migrations/070_manual_work_skill_books.sql',import.meta.url),'utf8');
  await pool.query(sql);
  assert.deepEqual((await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows,snapshot);
  assert.equal((await pool.query('SELECT count(*) FROM member_skill_book_grants WHERE book_id=ANY($1::text[])',[ids])).rows[0].count,grantsBefore);
  assert.equal((await pool.query('SELECT count(*) FROM development_grants')).rows[0].count,'0');
});

test('migration 060 grants Open SEO Advisor to an active guild_marketing member and skips inactive members and left memberships',async()=>{
  const community=randomUUID();await pool.query('INSERT INTO communities VALUES($1,$2)',[community,'Synthetic SEO publication']);
  const cases=[[true,'active','guild_marketing'],[true,'left','guild_marketing'],[false,'active','guild_marketing'],[true,'active','guild_ai_vibe']] as const;
  const ids:string[]=[];
  for(const [active,state,guild] of cases){
    const id=randomUUID();ids.push(id);
    await pool.query('INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,active) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,community,id+'@example.invalid','Synthetic','unused',randomUUID(),active]);
    await pool.query('INSERT INTO positioning_profession_memberships(membership_id,community_id,user_id,guild_key,state) VALUES($1,$2,$3,$4,$5)',[randomUUID(),community,id,guild,state]);
  }
  const sql=await readFile(new URL('../../migrations/060_open_seo_advisor_skill.sql',import.meta.url),'utf8');
  const publishedBefore=(await pool.query("SELECT published_at FROM skill_publications WHERE book_id='open-seo-advisor'")).rows[0];
  assert.ok(publishedBefore);
  await pool.query(sql);
  const first=(await pool.query('SELECT user_id,guild_key,book_id FROM member_skill_book_grants WHERE community_id=$1 ORDER BY user_id,book_id',[community])).rows;
  assert.deepEqual(first,[{user_id:ids[0],guild_key:'guild_marketing',book_id:'open-seo-advisor'}]);
  const publications=(await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows;
  await pool.query(sql);
  assert.deepEqual((await pool.query('SELECT * FROM member_skill_book_grants WHERE community_id=$1 ORDER BY user_id,book_id',[community])).rows.map(row=>({user_id:row.user_id,guild_key:row.guild_key,book_id:row.book_id})),first);
  assert.deepEqual((await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows,publications);
  assert.equal((await pool.query("SELECT published_at FROM skill_publications WHERE book_id='open-seo-advisor'")).rows[0].published_at.getTime(),publishedBefore.published_at.getTime());
});

test('publication backfill grants only matching active memberships, is repeatable and preserves prior grants and primary choices',async()=>{
  const community=randomUUID();await pool.query('INSERT INTO communities VALUES($1,$2)',[community,'Synthetic book publication']);
  const ids:string[]=[];
  for(const [active,state,guild] of [[true,'active','guild_ai_field'],[true,'left','guild_ai_field'],[false,'active','guild_ai_field'],[true,'active','guild_marketing']] as const){
    const id=randomUUID();ids.push(id);
    await pool.query('INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,active) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,community,id+'@example.invalid','Synthetic','unused',randomUUID(),active]);
    await pool.query('INSERT INTO positioning_profession_memberships(membership_id,community_id,user_id,guild_key,state) VALUES($1,$2,$3,$4,$5)',[randomUUID(),community,id,guild,state]);
  }
  const oldId=randomUUID();await pool.query("INSERT INTO member_skill_book_grants(grant_id,community_id,user_id,guild_key,book_id,granted_at) VALUES($1,$2,$3,'guild_ai_field','agent-kit','2026-01-01')",[oldId,community,ids[0]]);
  await pool.query("INSERT INTO guild_member_preferences(community_id,user_id,primary_guild_key) VALUES($1,$2,'guild_ai_field')",[community,ids[0]]);
  const before=await pool.query('SELECT * FROM guild_member_preferences WHERE community_id=$1',[community]);
  const sql=await readFile(new URL('../../migrations/031_member_skill_books.sql',import.meta.url),'utf8');
  await pool.query(sql);const first=(await pool.query('SELECT * FROM member_skill_book_grants WHERE community_id=$1 ORDER BY book_id',[community])).rows;
  assert.equal(first.length,2);assert.ok(first.every(row=>row.user_id===ids[0]));assert.equal(first.find(row=>row.book_id==='agent-kit').grant_id,oldId);
  const publications=(await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows;
  await pool.query(sql);
  assert.deepEqual((await pool.query('SELECT * FROM member_skill_book_grants WHERE community_id=$1 ORDER BY book_id',[community])).rows,first);
  assert.deepEqual((await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows,publications);
  assert.deepEqual((await pool.query('SELECT * FROM guild_member_preferences WHERE community_id=$1',[community])).rows,before.rows);
  assert.equal((await pool.query('SELECT count(*) FROM development_grants')).rows[0].count,'0');
});

test('a book moved to 社群技能書 leaves the unlocked shelf without deleting its grant, and an approved binding keeps it',async()=>{
  const community=randomUUID(),user=randomUUID();await pool.query('INSERT INTO communities VALUES($1,$2)',[community,'Synthetic curated shelf']);
  await pool.query('INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,active) VALUES($1,$2,$3,$4,$5,$6,true)',[user,community,user+'@example.invalid','Synthetic','unused',randomUUID()]);
  // Historical grants from the AI 開發公會: two books it still designates, two it no longer does.
  for(const book of ['project-template','aiwff-runtime','multi-ai-chat','ai-avatar-bot'])
    await pool.query('INSERT INTO member_skill_book_grants(grant_id,community_id,user_id,guild_key,book_id) VALUES($1,$2,$3,$4,$5)',[randomUUID(),community,user,'guild_ai_vibe',book]);
  const shelf=async()=>(await listSkillBooks(pool,{community_id:community,user_id:user})).map(book=>book.book_id as string).sort();
  assert.deepEqual(await shelf(),['aiwff-runtime','project-template']);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM member_skill_book_grants WHERE community_id=$1',[community])).rows[0].count,4);
  // An administrator-approved binding designates the book again for this community only.
  await pool.query('INSERT INTO guild_skill_book_bindings(community_id,guild_key,book_id) VALUES($1,$2,$3)',[community,'guild_ai_vibe','ai-avatar-bot']);
  assert.deepEqual(await shelf(),['ai-avatar-bot','aiwff-runtime','project-template']);
});

test('migration 179 publishes twelve member-shared books without changing publication times or any grants on replay',async()=>{
  const ids=["ga4-lp-analytics", "gemini-voice-lab", "hdsljp-api", "hrflow", "human-mode", "keynote-pptx-doctor", "photo-border-remover", "sns-feedback-collect", "story-bible", "ultracode-token-optimization", "usage", "webchat-mcp"];
  assert.deepEqual((await pool.query('SELECT book_id FROM skill_publications WHERE book_id=ANY($1::text[]) ORDER BY book_id',[ids])).rows.map(row=>row.book_id),ids);
  const snapshot=(await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows;
  const memberGrants=(await pool.query('SELECT * FROM member_skill_book_grants ORDER BY user_id,book_id')).rows;
  const developmentGrants=(await pool.query('SELECT * FROM development_grants ORDER BY grant_id')).rows;
  const sql=await readFile(new URL('../../migrations/179_member_shared_skill_books.sql',import.meta.url),'utf8');
  await pool.query(sql);await pool.query(sql);
  assert.deepEqual((await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows,snapshot);
  assert.deepEqual((await pool.query('SELECT * FROM member_skill_book_grants ORDER BY user_id,book_id')).rows,memberGrants);
  assert.deepEqual((await pool.query('SELECT * FROM development_grants ORDER BY grant_id')).rows,developmentGrants);
});

test('migration 198 binds 台式英文抓蟲器 only to the approved 語言學習與AI協作公會, grants it to active members and replays without changes',async()=>{
  const sql=await readFile(new URL('../../migrations/198_member_shared_skill_books_language_guild.sql',import.meta.url),'utf8');
  const ids=['project-hub','taiwanese-english-checker'],guild='guild_custom_e3ab38b68bcd43058b79686477bdabf5',application='e3ab38b6-8bcd-4305-8b79-686477bdabf5';
  assert.deepEqual((await pool.query('SELECT book_id FROM skill_publications WHERE book_id=ANY($1::text[]) ORDER BY book_id',[ids])).rows.map(row=>row.book_id),ids);
  const state=async()=>({
    publications:(await pool.query('SELECT * FROM skill_publications ORDER BY book_id')).rows,
    bindings:(await pool.query('SELECT * FROM guild_skill_book_bindings ORDER BY community_id,guild_key,book_id')).rows,
    grants:(await pool.query('SELECT * FROM member_skill_book_grants ORDER BY user_id,guild_key,book_id')).rows,
    development:(await pool.query('SELECT * FROM development_grants ORDER BY grant_id')).rows,
    preferences:(await pool.query('SELECT * FROM guild_member_preferences ORDER BY community_id,user_id')).rows,
    memberships:(await pool.query('SELECT * FROM positioning_profession_memberships ORDER BY membership_id')).rows,
  });
  // Fresh and test databases have no approved application for this guild, so only the publications apply.
  const fresh=await state();await pool.query(sql);await pool.query(sql);assert.deepEqual(await state(),fresh);
  const community=randomUUID();await pool.query('INSERT INTO communities VALUES($1,$2)',[community,'Synthetic language guild']);
  await pool.query('INSERT INTO positioning_guild_catalog(guild_key,profession_key,name,purpose,first_step,module_key) VALUES($1,$2,$3,$4,$5,$6)',[guild,'custom_'+guild.slice('guild_custom_'.length),'語言學習與AI協作公會','交流語言學習資源與 AI 工具。','先讀一本技能書。','guilds']);
  const users:string[]=[];
  for(const [active,membership,key] of [[true,'active',guild],[true,'left',guild],[false,'active',guild],[true,'active','guild_ai_field']] as const){
    const id=randomUUID();users.push(id);
    await pool.query('INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,active) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,community,id+'@example.invalid','Synthetic','unused',randomUUID(),active]);
    await pool.query('INSERT INTO positioning_profession_memberships(membership_id,community_id,user_id,guild_key,state) VALUES($1,$2,$3,$4,$5)',[randomUUID(),community,id,key,membership]);
  }
  await pool.query("INSERT INTO guild_member_preferences(community_id,user_id,primary_guild_key) VALUES($1,$2,$3)",[community,users[0],guild]);
  await pool.query('INSERT INTO guild_creation_applications(application_id,community_id,user_id,name,profession,reason) VALUES($1,$2,$3,$4,$5,$6)',[application,community,users[0],'語言學習與AI協作公會','語言實踐者','合成測試申請。']);
  // A pending application designates nothing.
  const pending=await state();await pool.query(sql);assert.deepEqual(await state(),pending);
  await pool.query("UPDATE guild_creation_applications SET state='approved',approved_guild_key=$2 WHERE application_id=$1",[application,guild]);
  const approved=await state();await pool.query(sql);
  const after=await state();
  // Migration 204 adds the optional share link; replaying 198 does not create one.
  assert.deepEqual(after.bindings.filter(row=>!approved.bindings.some(old=>old.community_id===row.community_id&&old.guild_key===row.guild_key&&old.book_id===row.book_id)),[{community_id:community,guild_key:guild,book_id:'taiwanese-english-checker',share_id:null}]);
  const added=after.grants.filter(row=>!approved.grants.some(old=>old.grant_id===row.grant_id));
  assert.deepEqual(added.map(row=>[row.community_id,row.user_id,row.guild_key,row.book_id]),[[community,users[0],guild,'taiwanese-english-checker']]);
  for(const key of ['publications','development','preferences','memberships'] as const)assert.deepEqual(after[key],approved[key],key);
  assert.deepEqual((await listSkillBooks(pool,{community_id:community,user_id:users[0]})).map(book=>[book.book_id,book.guild_keys]),[['taiwanese-english-checker',[guild]]]);
  for(const user of users.slice(1))assert.deepEqual(await listSkillBooks(pool,{community_id:community,user_id:user}),[]);
  await pool.query(sql);assert.deepEqual(await state(),after);
});
