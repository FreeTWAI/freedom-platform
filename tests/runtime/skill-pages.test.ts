import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import sharp from 'sharp';
import {communityCatalog} from '../../modules/community/catalog.js';
import {getSkillPageContent,skillPageContentIds,skillPageContentProblems,validSkillPageContent,skillShareCardAlt,type SkillPageContent} from '../../modules/community/skill-page-content.js';
import {getSkillShareContent} from '../../modules/community/skill-share-content.js';
import {collaborationCss,indexHtml,pageHtml,skillMarkdown,skillPageCss} from '../../modules/development/service.js';
import {SKILL_SHARE_CARD_SIZE,SKILL_SHARE_MANIFEST,skillShareCardSource} from '../../modules/development/skill-share-card.js';
import {wrapFlowText} from '../../modules/development/skill-flow.js';
import {skillPageUsage} from '../../modules/development/skill-page.js';
// Text outside tags, read one character at a time (a test reading of trusted markup, not a sanitizer).
const textOutsideTags=(html:string)=>{let text='',inTag=false;for(const char of html){if(char==='<')inTag=true;else if(char==='>')inTag=false;else if(!inTag)text+=char;}return text;};

const escape=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const sha256=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const render=(id:string)=>pageHtml(communityCatalog.skill_books.find(book=>book.id===id)!.title,skillMarkdown(id)!,`/development/skills/${id}.md`);
const sample=():SkillPageContent=>structuredClone(getSkillPageContent('taiwanese-english-checker')!);

test('every catalog book has valid authored page content and no other ids do',async()=>{
 assert.deepEqual([...skillPageContentIds].sort(),communityCatalog.skill_books.map(book=>book.id).sort());
 for(const book of communityCatalog.skill_books){
  assert.equal(book.repository_url,book.upstream_url,book.id);
  const raw=JSON.parse(await readFile(`modules/community/skill-pages/${book.id}.json`,'utf8'));
  assert.deepEqual(skillPageContentProblems(raw),[],book.id);assert.deepEqual(getSkillPageContent(book.id),raw,book.id);
 }
 assert.equal(getSkillPageContent('unknown'),null);
});

test('page content lookups reject unknown and inherited object keys',()=>{
 for(const id of ['constructor','__proto__','toString','','unknown'])assert.equal(getSkillPageContent(id),null,id);
});

test('bundled page content is valid and memoized by identity',()=>{
 for(const id of skillPageContentIds){
  const content=getSkillPageContent(id);
  assert.strictEqual(getSkillPageContent(id),content,id);
  assert.ok(validSkillPageContent(content),id);
 }
});

test('page content rejects anything the hero, the schematic or the share card could not show whole',()=>{
 const problems=(change:(value:any)=>void)=>{const value:any=sample();change(value);return skillPageContentProblems(value);};
 assert.deepEqual(skillPageContentProblems(sample()),[]);
 for(const [change,expected] of [
  [(value:any)=>{value.extra=1;},/unknown field extra/],
  [(value:any)=>{value.flow.steps[0].extra=1;},/unknown field flow\.steps\[0\]\.extra/],
  [(value:any)=>{value.headline='沒有句號的標語';},/headline must end/],
  [(value:any)=>{value.headline=' 前面有空白。';},/headline must be/],
  [(value:any)=>{delete value.problem;},/problem must be/],
  [(value:any)=>{value.mechanism='<script>evil</script>';},/mechanism must be/],
  [(value:any)=>{value.outcomes.pop();},/exactly 3/],
  [(value:any)=>{value.outcomes[2]=value.outcomes[0];},/outcomes must differ/],
  [(value:any)=>{value.outcomes[1]='看 https://example.com 的說明';},/outcomes\[1\]/],
  [(value:any)=>{value.flow.lead='<b>粗體</b>引言要很長很長';},/flow\.lead/],
  [(value:any)=>{value.flow.loop='yes';},/flow\.loop/],
  [(value:any)=>{value.flow.steps.pop();},/exactly 3 steps/],
  [(value:any)=>{value.flow.steps[1].icon='rocket';},/icon must be one of/],
  [(value:any)=>{value.flow.steps[2].title='這是一個超過十四個字的步驟標題喔';},/flow\.steps\[2\]\.title/],
  [(value:any)=>{value.flow.steps[1].note='短';},/flow\.steps\[1\]\.note/],
 ] as const)assert.match(problems(change).join('\n'),expected);
 assert.deepEqual(skillPageContentProblems(null),['content must be an object']);
});

test('schematic text breaks after punctuation or between words before it splits a CJK run',()=>{
 assert.deepEqual(wrapFlowText('完成一筆測試銷售，再退回其中一項，看庫存、付款與報表怎麼變動。',12.5,272),['完成一筆測試銷售，再退回其中一項，','看庫存、付款與報表怎麼變動。']);
 assert.deepEqual(wrapFlowText('在副本執行 npm test，查看 CLI 如何呼叫共用 client；demo 查詢完成後登出。',12.5,272),['在副本執行 npm test，查看 CLI 如何呼叫共用','client；demo 查詢完成後登出。']);
 assert.deepEqual(wrapFlowText('執行 npm run connect 取得代碼，貼到「我的名片」，核對名稱與讀取範圍後核准。',12.5,272),['執行 npm run connect 取得代碼，貼到','「我的名片」，核對名稱與讀取範圍後核准。']);
 assert.deepEqual(wrapFlowText('跑測試與預覽',15,200),['跑測試與預覽']);
});

test('all skill pages show original start before dated usage notes and optional project details',()=>{
 for(const book of communityCatalog.skill_books){
  const html=render(book.id),content=getSkillPageContent(book.id)!;
  assert.ok(html.startsWith('<!doctype html><html lang="zh-Hant" class="skill-page">'),book.id);
  assert.ok(html.includes('<p class="sp-headline"><span>'+escape(content.headline)+'</span></p>'),book.id);
  for(const outcome of content.outcomes)assert.ok(html.includes('<span>'+escape(outcome)+'</span></li>'),book.id+': '+outcome);
  assert.ok(html.includes('<h2 id="skill-flow-title">'+escape(content.flow.title)+'</h2>'),book.id);
  assert.ok(html.includes('href="#skill-usage-notes">使用筆記</a>'),book.id);
  for(const step of content.flow.steps)assert.ok(html.includes('<h3 class="sf-title">'+escape(step.title)+'</h3><p class="sf-note">'+escape(step.note)+'</p>'),book.id+': '+step.title);
  assert.ok(html.includes(escape(content.problem)),book.id);assert.ok(html.includes(escape(content.mechanism)),book.id);
  assert.ok(html.includes('<div class="sp-conditions"><h3>使用條件</h3><p>'+escape(content.flow.lead)+'</p></div>'),book.id);
  assert.ok(html.indexOf('class="sp-conditions"')>html.indexOf('id="skill-usage-notes"'),book.id);
  assert.equal((html.match(/class="sf-connector"/g)??[]).length,2,book.id);
  assert.match(html,/<details class="public-skill-details sp-usage-notes" id="skill-usage-notes"><summary>使用筆記/);
  assert.doesNotMatch(html,/流程圖僅供參考|功能示意圖，非實際操作截圖|以下連結在新分頁開啟外部網站/);
  const order=['class="public-skill-entry"','data-skill-author','class="public-github-social"','data-share-launch','class="public-skill-purpose"','id="skill-start"','id="skill-usage-notes"','id="skill-flow-title"','id="skill-use-title"',...(book.introduction_url?['class="public-skill-next"']:[]),'data-share-root','id="join-workshop"'].map(marker=>html.indexOf(marker));
  assert.ok(order.every((index,position)=>index>0&&(position===0||index>order[position-1]!)),book.id+': '+order.join(','));
 }
 assert.doesNotMatch(indexHtml(),/class="skill-page"/);
 assert.doesNotMatch(pageHtml('管理頁','# 管理頁','/development/admin.md'),/class="skill-page"|sp-hero/);
});

test('skill page styles only touch shared elements under html.skill-page and otherwise use sp-/sf- classes',()=>{
 const css=skillPageCss.replace(/\/\*[\s\S]*?\*\//g,''),unscoped:string[]=[];
 const selectors=(list:string)=>{const out:string[]=[];let depth=0,start=0;for(let index=0;index<list.length;index++){const char=list[index];if(char==='(')depth++;else if(char===')')depth--;else if(char===','&&!depth){out.push(list.slice(start,index).trim());start=index+1;}}return [...out,list.slice(start).trim()];};
 let cursor=0;
 const block=(keyframes:boolean):void=>{
  while(cursor<css.length){
   const open=css.indexOf('{',cursor),close=css.indexOf('}',cursor);
   if(close>=0&&(open<0||close<open)){cursor=close+1;return;}
   if(open<0)return;
   const prelude=css.slice(cursor,open).trim();cursor=open+1;
   if(prelude.startsWith('@')){block(/^@(?:-webkit-)?keyframes/.test(prelude));continue;}
   if(!keyframes)unscoped.push(...selectors(prelude).filter(selector=>!selector.startsWith('html.skill-page')&&!/^\.s[pf](?:-|$|[ .:[])/.test(selector)));
   cursor=css.indexOf('}',cursor)+1;
  }
 };
 block(false);assert.deepEqual(unscoped,[]);
});

test('community guidance preserves a reading anchor without inventing missing audience or results',()=>{
 const html=skillPageUsage({format:'',audience:[],features:[],prerequisites:[],status:'',first_steps:['先準備筆記，再依 README 完成範例。'],first_result:'',reviewed_at:''},'在本機執行，需先安裝原作指定版本。');
 assert.equal((html.match(/id="skill-use-title"/g)??[]).length,1);
 assert.ok(html.includes('id="skill-start"'));assert.ok(html.includes('先準備筆記，再依 README 完成範例。'));
 assert.ok(html.includes('在本機執行，需先安裝原作指定版本。'));
 assert.doesNotMatch(html,/適合這些人|查看完整功能|適用環境與使用範圍|開始前準備|練習成果/);
});

test('share images are rendered cards whose alt text repeats the name, headline and step titles on them',async()=>{
 const manifest=JSON.parse(await readFile(SKILL_SHARE_MANIFEST,'utf8')),hashes=new Set<string>();
 assert.equal(manifest.assets.length,communityCatalog.skill_books.length);
 for(const book of communityCatalog.skill_books){
  const content=getSkillPageContent(book.id)!,share=getSkillShareContent(book.id)!,source=skillShareCardSource(book.id)!;
  assert.equal(share.illustration_alt,skillShareCardAlt(book.title,content),book.id);
  for(const words of [book.title.split('：')[0]!,content.headline,...content.flow.steps.map(step=>step.title)])assert.ok(share.illustration_alt.includes(words),book.id+': '+words);
  // Step titles on the card may be split by <br>, so compare the text without line breaks or spaces.
  const shown=source.html.replaceAll('<br>','').replace(/\s+/g,'');
  for(const words of [content.headline,...content.flow.steps.map(step=>step.title)])assert.ok(shown.includes(escape(words).replace(/\s+/g,'')),book.id+': '+words);
  const entries=manifest.assets.filter((entry:{id:string})=>entry.id===book.id);assert.equal(entries.length,1,book.id);
  const entry=entries[0],bytes=await readFile(entry.path),metadata=await sharp(bytes).metadata();
  assert.equal(entry.path,'apps/portal-web/public'+share.illustration_url,book.id);assert.equal(source.url,share.illustration_url,book.id);
  assert.equal(entry.mode,'rendered-share-card',book.id);assert.equal(entry.source_sha256,sha256(source.html),book.id+': rerun scripts/render-skill-share-cards.ts');
  assert.equal(metadata.format,'webp');assert.equal(metadata.width,SKILL_SHARE_CARD_SIZE.width);assert.equal(metadata.height,SKILL_SHARE_CARD_SIZE.height);
  assert.equal(entry.bytes,bytes.length,book.id);assert.equal(entry.sha256,sha256(bytes),book.id);
  assert.ok(!hashes.has(entry.sha256),book.id);hashes.add(entry.sha256);
 }
});

test('UX-V-09: public skill page has one btn-primary, no inline style, no duplicate visible hrefs, and hides null count dashes',()=>{
 assert.match(collaborationCss,/\.public-author-claim\{margin:8px 0\}/);
 assert.match(collaborationCss,/\.btn-primary\b/);
 const stripHidden=(raw:string)=>{
  let out=raw.replace(/<dialog\b[\s\S]*?<\/dialog>|<noscript\b[\s\S]*?<\/noscript>/g,'');
  while(/<details\b[^>]*>(?:(?!<details\b)[\s\S])*?<\/details>/.test(out))out=out.replace(/<details\b[^>]*>(?:(?!<details\b)[\s\S])*?<\/details>/g,'');
  return out;
 };
 for(const book of communityCatalog.skill_books){
  const html=pageHtml(book.title,skillMarkdown(book.id)!,`/development/skills/${book.id}.md`,undefined,undefined,undefined,undefined,undefined,{book_id:book.id,status:'verified_original_author',label:'已確認原作',verified:[{role:'original_author',role_label:'原作者',github_login:'demo',display_name:'示範作者'}],attributed_author:null});
  assert.doesNotMatch(html,/\sstyle=/i,book.id);
  assert.doesNotMatch(html,/加星\s*—/,book.id);
  const primaryMatches=html.match(/class="[^"]*\bbtn-primary\b[^"]*"/g)??[];
  assert.equal(primaryMatches.length,1,book.id);
  assert.match(html,/<a class="btn btn-primary" href="#skill-start">開始用<\/a>/,book.id);
  const visible=stripHidden(html);
  const hrefs=[...visible.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map(m=>m[1]!);
  assert.equal(new Set(hrefs).size,hrefs.length,`${book.id} duplicate visible hrefs: ${hrefs.filter((h,i)=>hrefs.indexOf(h)!==i).join(', ')}`);
  assert.equal((html.match(/class="public-share-platforms"/g)??[]).length,1,book.id);
  const bodyStart=visible.slice(visible.indexOf('<body>')+6);
  const firstAction=bodyStart.search(/<(?:a|button)\b/);
  const preActionText=textOutsideTags(bodyStart.slice(0,firstAction)).trim();
  assert.ok(preActionText.length<=20,`${book.id} pre-action text too long: ${preActionText}`);
 }
 const cached=pageHtml('Video Autopilot',skillMarkdown('video-autopilot')!,'/development/skills/video-autopilot.md',undefined,undefined,undefined,undefined,undefined,undefined,false,'',{full_name:'Hao0321/video-autopilot-kit',url:'https://github.com/Hao0321/video-autopilot-kit',original_author:'Hao0321',description:'desc',topics:[],license_spdx:null,default_branch:null,stars:42,quick_start:'npx run',readme_html:'<p>hi</p>',latest_release:{tag_name:'v1.0.0',name:'v1.0.0',html_url:'https://github.com/Hao0321/video-autopilot-kit/releases/tag/v1.0.0',published_at:null},head_sha:null,ahead_of_pin:true,latest_version_label:'v1.0.0',latest_version_url:'https://github.com/Hao0321/video-autopilot-kit/releases',fetched_at:null,fetch_state:null,stale:false});
 const cachedHrefs=[...stripHidden(cached).matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map(m=>m[1]!);
 assert.equal(new Set(cachedHrefs).size,cachedHrefs.length,'cached page must have unique visible hrefs');
 assert.ok(cached.includes('加星 42'));
});

test('Social Post draft-only guide is pinned, appears in start before setup, and is not a contributor guide',()=>{
 const book=communityCatalog.skill_books.find(book=>book.id==='social-post')!;
 const draft=`https://github.com/Hao0321/claude-skill-social-post/blob/${book.guide!.source_commit}/chatgpt-socialpost/SKILL.md`;
 const full=`https://github.com/Hao0321/claude-skill-social-post/blob/${book.guide!.source_commit}/social-post/SKILL.md`;
 const html=render(book.id),start=html.slice(html.indexOf('id="skill-start"'),html.indexOf('id="skill-usage-notes"'));
 const hrefs=[...start.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map(match=>match[1]);
 assert.deepEqual(hrefs.slice(0,2),[draft,full]);
 assert.match(start,/未校準初稿/);assert.match(start,/不必先安裝 Codex／Claude Code 或連結社群帳號/);
 const markdown=skillMarkdown(book.id)!;
 const links=[...markdown.matchAll(/https:\/\/[^\s<>，；。（）]+/g)].map(match=>match[0]);
 assert.equal(links.filter(link=>link===draft).length,1);
 assert.match(markdown,/完整 Codex／Claude Code 版/);
 for(const other of communityCatalog.skill_books.filter(book=>book.id!=='social-post')){
  assert.equal(other.guide?.chat_draft_guide,undefined);
  assert.doesNotMatch(render(other.id),/先在 ChatGPT 練習寫一篇草稿/);
 }
});

test('social-post page shows the FreeTWAI copy in history while its first repository link is the original',()=>{
 const html=render('social-post');
 const repoLinks=[...html.matchAll(/<a\b[^>]*\bhref="(https:\/\/github\.com\/[^/"#?]+\/[^/"#?]+)(?:\/[^"]*)?"/g)].map(m=>m[1]!);
 assert.equal(repoLinks[0],'https://github.com/Hao0321/claude-skill-social-post');
 assert.match(html,/工坊整合副本（歷史紀錄）：<a href="https:\/\/github\.com\/FreeTWAI\/claude-skill-social-post">/);
 assert.match(html,/歷史紀錄（工坊整合副本）<\/dt><dd><a href="https:\/\/github\.com\/FreeTWAI\/claude-skill-social-post"/);
});
