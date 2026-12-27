import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, community, origin, live, wall, owner, other, link } from './public-wall-fixture.js';
const {pool,publicApp,member,off}=fixture();

async function visible(id:string,expected:boolean,readable=true){
  const path='/s/'+id;
  const headers={'If-None-Match':'"old"',Accept:'text/html'};
  const cards=await publicApp.request(live+wall,{headers});
  const sitemap=await publicApp.request(live+'/sitemap.xml',{headers});
  assert.equal(cards.status,200);
  assert.equal(sitemap.status,200);
  assert.equal((await cards.text()).includes(path),expected,'wall');
  assert.equal((await sitemap.text()).includes(path),expected,'sitemap');
  for(const method of ['GET','HEAD']){
    const page=await publicApp.request(live+path,{method,headers});
    assert.equal(page.status,readable?200:404);
    const robots=expected?'index,follow':'noindex,nofollow';
    assert.equal(page.headers.get('x-robots-tag'),robots);
    if(method==='GET')assert.ok((await page.text()).includes(`name="robots" content="${robots}"`));
  }
}
test('links keep direct previews but lose discovery on consent, source, membership and endorsement changes',async()=>{
  const a=await member();
  const id=await a.share({...link('Title <&"'),public_listed:true});
  await visible(id,true);
  for(const [host,app] of [[origin,off],[live,publicApp]] as const){
    const page=await app.request(host+'/s/'+id+'?via=abcdefghij&extra=discard',{headers:{Host:'forged.example'}});
    const html=await page.text();
    assert.equal(page.headers.get('x-robots-tag'),app===off?'noindex,nofollow':'index,follow');
    for(const part of [`rel="canonical" href="${host}/s/${id}"`,`property="og:url" content="${host}/s/${id}"`,
      `href="/#shares/${id}?via=abcdefghij">登入參與`,'Title &lt;&amp;&quot;','og:site_name','og:locale','og:image:type','og:image:alt',
      'og:image:width" content="1280','og:image:height" content="720','twitter:card','twitter:title','twitter:description','twitter:image'])assert.ok(html.includes(part),part);
    assert.doesNotMatch(html,/forged.example|discard/);
  }
  await pool.query('UPDATE shares SET public_listed_at=NULL WHERE share_id=$1',[id]);
  await visible(id,false);
  await pool.query('UPDATE shares SET public_listed_at=now() WHERE share_id=$1',[id]);
  await visible(id,true);
  await pool.query("UPDATE shares SET canonical_url='https://sub.freetwai.com/path' WHERE share_id=$1",[id]);
  await visible(id,false);
  await pool.query("UPDATE shares SET canonical_url='https://example.org/' WHERE share_id=$1",[id]);
  await pool.query("INSERT INTO share_group_members(share_id,community_id,user_id,state) VALUES($1,$2,$3,'left')",[id,community,owner]);
  await visible(id,false);
  await pool.query("UPDATE share_group_members SET state='active' WHERE share_id=$1",[id]);
  await pool.query('UPDATE users SET onboarding_required=true,onboarding_completed_at=NULL WHERE user_id=$1',[owner]);
  await visible(id,false);
  await pool.query('UPDATE users SET onboarding_required=false,active=false WHERE user_id=$1',[owner]);
  await visible(id,false);
  await pool.query("UPDATE users SET active=true,email='verification@example.invalid' WHERE user_id=$1",[owner]);
  await visible(id,false,false);
  await pool.query("UPDATE users SET email='valid@example.org' WHERE user_id=$1",[owner]);
  await visible(id,true);
  await pool.query('UPDATE share_endorsements SET withdrawn_at=now() WHERE share_id=$1',[id]);
  await visible(id,false);
});

test('personal blocks do not affect public discovery, a first-sharer withdrawal does',async()=>{
  const first=await member(),second=await member(1);
  const body=link('Separate personal settings');
  const id=await first.share({...body,public_listed:true});
  await second.share(body);
  await pool.query(`INSERT INTO member_interaction_blocks(community_id,owner_ref,target_ref,state)
    VALUES($1,$2,$3,'active'),($1,$3,$2,'active')`,[community,owner,other]);
  await visible(id,true);
  await pool.query("UPDATE member_interaction_blocks SET state='removed'");
  await visible(id,true);
  assert.equal((await first.request('/shares/'+id+'/retract',{})).status,200);
  await visible(id,false);
  await first.share(body);
  await visible(id,false);
});

test('repositories recheck upstream, moderation and every legacy association',async()=>{
  const id=await (await member()).share({public_listed:true,kind:'repository',url:'https://github.com/fixture/original'});
  await visible(id,true);
  await pool.query("UPDATE canonical_repositories SET homepage='https://example.org/project' WHERE provider_repo_id='901'");
  const html=await (await publicApp.request(live+'/s/'+id)).text();
  assert.ok(html.includes('<a href="https://example.org/project" rel="nofollow ugc noopener noreferrer">網站</a>'));
  for(const field of ["fetch_state='unavailable'",`facts=facts||'{"archived":true}'`,`facts=facts||'{"fork":true}'`,"source_repo_id='42'"]){
    await pool.query(`UPDATE canonical_repositories SET ${field} WHERE provider_repo_id='901'`);
    await visible(id,false,!field.startsWith('fetch_state'));
    await pool.query(`UPDATE canonical_repositories SET fetch_state='ready',facts=facts||'{"fork":false,"archived":false}',source_repo_id=NULL WHERE provider_repo_id='901'`);
  }
  await visible(id,true);
  for(const kind of ['oss_project','skill_submission','unknown']){
    await pool.query('UPDATE shares SET legacy_ref=$2 WHERE share_id=$1',[id,JSON.stringify([{kind,id:owner}])]);
    await visible(id,false);
  }
  await pool.query("UPDATE shares SET legacy_ref='[]',reports_confirmed_at=now() WHERE share_id=$1",[id]);
  await visible(id,false);
  await pool.query("UPDATE shares SET state='hidden' WHERE share_id=$1",[id]);
  await visible(id,false,false);
});
