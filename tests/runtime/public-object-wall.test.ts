import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, listedLinks, origin, live, wall, other, owner, community, link } from './public-wall-fixture.js';
import { publicObjectWallSchema } from '../../packages/shared/community-discovery.js';
import { transaction } from '../../packages/db/index.js';
import { publishEventShare } from '../../modules/shares/event-ledger.js';
import { officialGuildKeys } from '../../modules/community/catalog.js';
import { eventPageData, eventPageHtml } from '../../modules/community/event-page.js';

const {app,off,pool,member,events,publicApp,links}=fixture();
async function get(query=''){
  const response=await app.request(origin+wall+query);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('x-robots-tag'),'noindex,nofollow');
  return publicObjectWallSchema.parse(await response.json());
}

test('upcoming open events, distinct designated originals and bounded cards only',async()=>{
  assert.equal((await off.request(origin+wall)).status,404);
  await events(4);
  const [past]=await events(1,'-1 day'),[privateEvent]=await events(1,'1 day','referral');
  const body=link('Reading');
  const id=await (await member()).share({...body,public_listed:true});
  await (await member(1)).share(body);
  await pool.query('INSERT INTO share_group_members(share_id,community_id,user_id) VALUES($1,$2,$3)',[id,community,other]);
  await pool.query(`INSERT INTO share_forum_posts(post_id,share_id,community_id,author_user_id,title,body)
    VALUES(gen_random_uuid(),$1,$2,$3,'private title','private body')`,[id,community,other]);
  const data=await get();
  assert.equal(data.events?.items.length,3);
  assert.equal(data.repositories?.items.length,6);
  assert.equal(new Set(data.repositories!.items.map(b=>b.repository.toLowerCase())).size,6);
  assert.equal(data.shares.items.length,1);
  const card=data.shares.items[0];
  assert.deepEqual([card.member_count,card.topic_count,card.reshare_count,card.domain,card.path],[2,1,1,'example.org','/s/'+id]);
  for(const value of [past,privateEvent,owner,other,body.url,'private','canonical_url'])assert.ok(!JSON.stringify(data).includes(value));
  await pool.query('UPDATE users SET active=false WHERE user_id=$1',[other]);
  const refreshed=(await get()).shares.items[0];
  assert.deepEqual([refreshed.member_count,refreshed.topic_count,refreshed.reshare_count],[1,0,0]);
  await pool.query("INSERT INTO communities VALUES(gen_random_uuid(),'Another community')");
  const unknown=await get();
  assert.equal(unknown.events?.items.length,0);
  assert.equal(unknown.shares.items.length,0);
  assert.ok(unknown.repositories?.items.length);
});

test('event previews remain independent of the underlying share and its consent',async()=>{
  const [id]=await events(1);
  const event=(await pool.query('SELECT * FROM community_events WHERE event_id=$1',[id])).rows[0];
  const share=await transaction(pool,q=>publishEventShare(q,event));
  assert.equal(share.listing_prompt_eligible,false);
  assert.equal(share.public_listed_at,null);
  const url=origin+'/events/'+id;
  const page=await app.request(url+'?ref=abcdefghijklmnop',{headers:{Host:'forged.example'}});
  assert.equal(page.status,200);
  const html=await page.text();
  for(const part of [`rel="canonical" href="${url}"`,`property="og:url" content="${url}"`,'application/ld+json',
    'twitter:card','twitter:image',origin+'/brand/freedom-workshop.webp','og:image:width" content="1280'])assert.ok(html.includes(part),part);
  assert.ok(!html.includes(share.share_id));
  assert.ok((await (await off.request(url)).text()).includes(share.share_id));
  const data=await get();
  assert.equal(data.events?.items[0].path,'/events/'+id);
  assert.deepEqual(data.shares.items,[]);
  // Migration 208 moves a moderated event to pending and restores it on release.
  await pool.query("UPDATE shares SET state='hidden' WHERE share_id=$1",[share.share_id]);
  assert.deepEqual((await get()).events?.items,[]);
  await pool.query("UPDATE shares SET state='retracted' WHERE share_id=$1",[share.share_id]);
  assert.equal((await get()).events?.items[0].path,'/events/'+id);
  const [referral]=await events(1,'1 day','referral');
  const restricted=await app.request(origin+'/events/'+referral);
  assert.equal(restricted.status,200);
  assert.match(restricted.headers.get('x-robots-tag')!,/noindex/);
  assert.match(await restricted.text(),/name="robots" content="noindex,nofollow"/);
});

test('preview uses the event poster dimensions and prefers the external cover without inventing its size',async()=>{
  const [id]=await events(1);
  const event=await eventPageData(pool,id,null);
  const banner_url='/api/v1/public/events/'+id+'/banner';
  const render=(banner_orientation:string,source_cover_url:string|null=null)=>eventPageHtml(
    {...event,banner_url,banner_orientation,source_cover_url},origin,{member:false,participation:false,guest:false});
  for(const [orientation,width,height] of [['portrait',900,1200],['landscape',1200,675]] as const){
    const html=render(orientation);
    assert.ok(html.includes(`property="og:image" content="${origin}${banner_url}"`));
    assert.ok(html.includes(`property="og:image:width" content="${width}"`));
    assert.ok(html.includes(`property="og:image:height" content="${height}"`));
    assert.ok(html.includes('property="og:image:type" content="image/webp"'));
  }
  const remote=render('portrait','https://example.org/event.jpg?a=1&b=2');
  assert.ok(remote.includes('property="og:image" content="https://example.org/event.jpg?a=1&amp;b=2"'));
  assert.doesNotMatch(remote,/og:image:(width|height|type)/);
});

test('a hidden binding cannot reappear via the static guild catalog',async()=>{
  const card=(await get()).repositories!.items[0];
  const book=card.path.split('/').pop()!;
  const id=await (await member()).share({kind:'repository',url:'https://github.com/fixture/original'});
  await pool.query(`INSERT INTO guild_skill_book_bindings(community_id,guild_key,book_id,share_id)
    VALUES($1,$2,$3,$4) ON CONFLICT (community_id,guild_key,book_id) DO UPDATE SET share_id=EXCLUDED.share_id`,
  [community,officialGuildKeys(book)[0],book,id]);
  const listed=async()=>(await get()).repositories!.items.some(b=>b.path===card.path);
  assert.equal(await listed(),true);
  await pool.query("UPDATE shares SET state='hidden' WHERE share_id=$1",[id]);
  assert.equal(await listed(),false);
});

test('each first sharer gets only the newest three eligible shares across pages, without limiting indexing',async()=>{
  const {share}=await member();
  const all:string[]=[];
  for(let i=1;i<=8;i++)all.push(await share({...link('Share '+i),public_listed:true}));
  const expected=all.slice(-3);
  for(const index of [1,2]){
    const {share}=await member(index);
    expected.push(await share({...link('Other '+index),public_listed:true}));
  }
  const paths:string[]=[];
  let cursor:string|null=null;
  do{
    const page=await get('?limit=2'+(cursor?'&cursor='+cursor:''));
    paths.push(...page.shares.items.map(item=>item.path));
    cursor=page.shares.next_cursor;
    assert.ok(paths.length<=expected.length);
  }while(cursor);
  assert.deepEqual(paths,expected.reverse().map(id=>'/s/'+id));
  const sitemap=await (await publicApp.request(live+'/sitemap.xml')).text();
  for(const id of all)assert.ok(sitemap.includes('/s/'+id));
  const page=await publicApp.request(live+'/s/'+all[0]);
  assert.equal(page.headers.get('x-robots-tag'),'index,follow');
  await pool.query("UPDATE shares SET state='hidden' WHERE share_id=$1",[all[7]]);
  assert.deepEqual((await get()).shares.items.slice(-3).map(item=>item.path),all.slice(4,7).reverse().map(id=>'/s/'+id));
});

test('first wall page matches full ranking for diverse and single-sharer prefixes',async()=>{
  // A cursor newer than every fixture row runs the original full ranking without excluding anything.
  const newest=Buffer.from(`9999-12-31T23:59:59.999999Z\n${owner}`).toString('base64url');
  async function compare(limit:number){
    const full=(await get(`?limit=${limit}&cursor=${newest}`)).shares;
    const first=(await get(`?limit=${limit}`)).shares;
    assert.equal(full.state,'ready');
    assert.equal(first.items.length,full.items.length);
    assert.deepEqual(first,full);
    return first;
  }
  assert.equal((await compare(12)).items.length,0);
  await listedLinks(pool,80); // Distinct sharers, with pairs tied to the microsecond.
  const [hidden,inactive,withdrawn,invalid,local]=(await pool.query(
    'SELECT share_id FROM shares ORDER BY created_at DESC,share_id DESC LIMIT 5')).rows.map(r=>r.share_id);
  await pool.query("UPDATE shares SET state='hidden' WHERE share_id=$1",[hidden]);
  await pool.query('UPDATE users SET active=false WHERE user_id=(SELECT first_sharer_user_id FROM shares WHERE share_id=$1)',[inactive]);
  await pool.query('UPDATE share_endorsements SET withdrawn_at=now() WHERE share_id=$1',[withdrawn]);
  await pool.query("UPDATE shares SET canonical_url='bad url' WHERE share_id=$1",[invalid]);
  await pool.query("UPDATE shares SET canonical_url='https://localhost/test' WHERE share_id=$1",[local]);
  const diverse=await compare(24);
  assert.equal(diverse.items.length,24);
  assert.equal(diverse.items[0].path,'/s/'+local);
  assert.equal(diverse.items[0].domain,null);

  const recent=new Set((await links(65)).map(id=>'/s/'+id));
  await compare(1); // Exactly limit + 2 survive.
  const skewed=await compare(12);
  assert.equal(skewed.items.filter(item=>recent.has(item.path)).length,3);
  assert.ok(skewed.next_cursor);
  const next=await get('?cursor='+skewed.next_cursor);
  assert.equal(next.shares.items.length,12);
  assert.ok(next.shares.items.every(item=>!recent.has(item.path)));
});

test('first wall page ranks at most 64 shares and only falls back for a short page',async t=>{
  type Plan = {'Node Type':string,'Parent Relationship'?:string,'Actual Rows':number,'Actual Loops':number,Plans?:Plan[]};
  function rankingInputs(node:Plan):number[]{
    const children=node.Plans??[];
    // WindowAgg can discard rows above rank three. Only its outer input feeds the ranking.
    if(node['Node Type']==='WindowAgg'){
      const input=children.find(child=>child['Parent Relationship']==='Outer');
      assert.ok(input);
      return [input['Actual Rows']*input['Actual Loops']];
    }
    return children.flatMap(rankingInputs);
  }
  const queries=t.mock.method(pool,'query');
  async function rankedRows(limit:number){
    queries.mock.resetCalls();
    assert.equal((await get(`?limit=${limit}`)).shares.items.length,limit);
    const reads=queries.mock.calls.filter(call=>String(call.arguments[0]).includes('AS reshare_count'));
    assert.equal(reads.length,1);
    const [sql,values]=reads[0].arguments;
    assert.ok(typeof sql==='string'&&Array.isArray(values));
    const {rows}=await pool.query('EXPLAIN (ANALYZE, FORMAT JSON) '+sql,values);
    return rankingInputs(rows[0]['QUERY PLAN'][0].Plan).filter(Boolean).sort((a,b)=>a-b);
  }

  await listedLinks(pool,80);
  assert.deepEqual(await rankedRows(12),[64],'diverse prefix');
  await links(65);
  assert.deepEqual(await rankedRows(1),[64],'three survivors exactly cover limit + 2');
  assert.deepEqual(await rankedRows(12),[64,145],'short prefix requires the full ranking');
});

test('exact keysets preserve microseconds and tied UUIDs across insertion and withdrawal',async()=>{
  await listedLinks(pool,28);
  const ordered=(await pool.query("SELECT share_id FROM shares WHERE public_listed_at IS NOT NULL ORDER BY created_at DESC,share_id DESC")).rows.map(r=>'/s/'+r.share_id);
  const first=await get('?limit=1');
  assert.equal(first.shares.items[0].path,ordered[0]);
  await pool.query("UPDATE shares SET state='hidden' WHERE share_id=$1",[ordered[3].slice(3)]);
  await pool.query(`INSERT INTO shares(community_id,kind,canonical_key,canonical_url,title,first_sharer_user_id,public_listed_at)
    VALUES($1,'link','url:'||repeat('a',64),'https://example.org/new','New',$2,now())`,[community,owner]);
  await pool.query("INSERT INTO share_endorsements(share_id,user_id) SELECT share_id,$1 FROM shares WHERE title='New'",[owner]);
  const next=await get('?limit=24&cursor='+first.shares.next_cursor);
  assert.equal(next.events,null);
  assert.equal(next.repositories,null);
  assert.equal(next.shares.items.length,24);
  const last=await get('?cursor='+next.shares.next_cursor);
  assert.equal(last.shares.next_cursor,null);
  assert.deepEqual([...first.shares.items,...next.shares.items,...last.shares.items].map(c=>c.path),ordered.filter((_,i)=>i!==3));
  await pool.query('ALTER TABLE community_events RENAME TO unavailable_events');
  try{
    const partial=await get();
    assert.deepEqual(partial.events,{state:'unavailable',items:[]});
    assert.equal(partial.shares.items.length,12);
  }finally{await pool.query('ALTER TABLE unavailable_events RENAME TO community_events');}
});

test('one invalid share card does not hide valid cards or break pagination',async()=>{
  const valid=await listedLinks(pool,2);
  // PostgreSQL accepts UUIDs with an invalid variant, but the public path schema rejects them.
  await pool.query(`WITH bad AS (
    INSERT INTO shares(share_id,community_id,kind,canonical_key,canonical_url,title,first_sharer_user_id,public_listed_at)
    VALUES('00000000-0000-4000-1000-000000000001',$1,'link','url:'||repeat('b',64),'https://example.org/bad','Bad',$2,now())
    RETURNING share_id
  ) INSERT INTO share_endorsements(share_id,user_id) SELECT share_id,$2 FROM bad`,[community,owner]);
  const first=(await get('?limit=1')).shares;
  assert.equal(first.state,'ready');
  assert.equal(first.items.length,1);
  assert.ok(first.next_cursor);
  const next=(await get('?cursor='+first.next_cursor)).shares;
  assert.equal(next.next_cursor,null);
  assert.deepEqual([...first.items,...next.items].map(item=>item.path).sort(),valid.map(id=>'/s/'+id).sort());
});

test('strict queries, HEAD and per-network rate window',async()=>{
  const bad=Buffer.from(`2026-02-30T00:00:00.000000Z\n${owner}`).toString('base64url');
  const invalid=['limit=0','limit=25','limit=01','limit=1.5','limit=1&limit=1','filter=me','cursor=','cursor=a=','cursor='+bad];
  for(const q of invalid)assert.equal((await app.request(origin+wall+'?'+q)).status,422);
  for(let n=invalid.length;n<300;n++){
    const r=await app.request(origin+wall,{method:'HEAD'});
    assert.equal(r.status,200);
    assert.equal(await r.text(),'');
  }
  const limited=await app.request(origin+wall,{headers:{'X-Forwarded-For':'192.0.2.12'}});
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get('retry-after'),'60');
  await pool.query("UPDATE auth_rate_limits SET window_start=now()-interval '2 minutes'");
  await get();
});
