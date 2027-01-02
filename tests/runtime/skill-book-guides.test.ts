import {matchesSkillBookUse,skillBookUses,skillBookUseMap} from '../../modules/community/discovery-portal/skill-book-uses.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {communityCatalog,skillBooksForGuild} from '../../modules/community/catalog.js';
import {skillBookGuides} from '../../modules/community/skill-book-guides.js';
import {developmentMap,skillMarkdown,pageHtml} from '../../modules/development/service.js';
import {skillBookCoverUrl,skillBookStarUrl} from '../../apps/portal-web/src/modules/SkillBookCover.js';
import {escapeHtml} from '../../packages/shared/html.js';
import {buildBookOriginalCache} from '../../modules/shares/repository-cache.js';
import {distinctCopyUrl,bookRepositoryUrls} from '../../modules/community/book-urls.js';

test('skill page prefers the cached original licence and falls back to the catalog',()=>{
  const book=communityCatalog.skill_books[0],markdown=skillMarkdown(book.id)!;
  const cache={...buildBookOriginalCache({id:book.id,repository_url:book.repository_url}),full_name:'fixture/book',license_spdx:'Apache-2.0'};
  const render=(license_spdx:string|null)=>pageHtml(book.title,markdown,`/development/skills/${book.id}.md`,undefined,undefined,undefined,undefined,undefined,undefined,false,'',{...cache,license_spdx});
  assert.ok(render('Apache-2.0').includes('<dt>記錄的授權</dt><dd>Apache-2.0</dd>'));
  assert.ok(render(null).includes(`<dt>記錄的授權</dt><dd>${escapeHtml(book.license_status)}</dd>`));
});

test('every catalog and featured skill book carries a complete, specific guide with pinned primary evidence',()=>{
  assert.deepEqual(Object.keys(skillBookGuides).sort(),communityCatalog.skill_books.map(book=>book.id).sort());
  const summaries=new Set<string>(),deliverables=new Set<string>();
  for(const book of [...communityCatalog.skill_books,...communityCatalog.featured_projects]){
    const guide=book.guide;assert.ok(guide,book.id);assert.equal(guide,skillBookGuides[book.id]);
    assert.equal(book.description,guide.summary);assert.equal(book.source_commit,guide.source_commit);assert.match(guide.source_commit,/^[0-9a-f]{40}$/);
    assert.ok(guide.audience.length&&guide.features.length>=2&&guide.prerequisites.length&&guide.first_steps.length>=2,book.id);
    assert.ok(guide.first_result.length>15&&guide.status.length>15&&guide.contribution.length>15,book.id);
    const upstream=new URL(book.upstream_url);
    for(const evidence of guide.source_evidence){const url=new URL(evidence.url);assert.equal(url.protocol,'https:');assert.equal(url.hostname,'github.com');assert.equal(url.username,'');assert.equal(url.pathname,`${upstream.pathname}/blob/${guide.source_commit}/${encodeURI(evidence.path)}`);}
    assert.ok(guide.source_evidence.some(evidence=>evidence.url===guide.reading_url),book.id);
    assert.equal(book.repository_url,book.upstream_url,book.id);
    assert.equal(book.fork_url,book.upstream_url+'/fork',book.id);
    assert.equal(guide.contribution_url,book.upstream_url+'/issues',book.id);
    if(!book.upstream_url.startsWith('https://github.com/FreeTWAI/')){
      assert.notEqual(new URL(book.introduction_url??book.upstream_url).hostname,'freetwai.github.io',book.id);
    }
    if(guide.website_url){const url=new URL(guide.website_url);assert.equal(url.protocol,'https:');assert.equal(url.username,'');}
    if(guide.quickstart){assert.ok(guide.quickstart.commands.trim());assert.match(guide.quickstart.context,/在自己.*執行/);assert.doesNotMatch(guide.quickstart.commands,/curl.*\|\s*(sh|bash)|wrangler deploy|sudo|--remote/);}
    summaries.add(guide.summary);deliverables.add(guide.first_result);
  }
  assert.equal(summaries.size,communityCatalog.skill_books.length);assert.equal(deliverables.size,communityCatalog.skill_books.length);
  assert.ok(skillBooksForGuild('guild_commerce_sales').every(book=>book.guide));
});

test('guides keep working client, local demo, alpha and unimplemented service boundaries distinct',()=>{
  assert.match(skillBookGuides['supplier-client'].status,/沒有寫入或付款權限/);
  assert.match(skillBookGuides.storefront.status,/結帳、訂單與金流尚未實作/);
  assert.match(skillBookGuides['agent-kit'].status,/本機示範/);
  assert.match(skillBookGuides['hao-studio'].status,/靜態網站/);
  assert.match(skillBookGuides['ai-sister'].status,/alpha/);
  assert.match(skillBookGuides['security-scanner'].status,/HOLD/);
  assert.match(skillBookGuides['music-mv'].status,/手冊/);
  assert.match(skillBookGuides['social-post'].status,/未全面驗收/);
});

test('all 64 books expose distinct covers, original-author stars and the same beginner guidance in public formats',()=>{
  const covers=new Set<string>();
  for(const book of developmentMap().skill_books){
    const guide=book.guide!;
    assert.ok(guide.beginner,book.id);
    for(const [field,value] of Object.entries(guide.beginner))assert.ok(value.trim().length>0,`${book.id}/${field}`);
    assert.ok(guide.beginner.purpose.length<=80,book.id);
    assert.equal(book.cover_url,`/art/skills/${book.id}.webp`);
    assert.equal(book.star_url,book.upstream_url);
    assert.equal(skillBookStarUrl(book),book.upstream_url);
    covers.add(book.cover_url!);
    const markdown=skillMarkdown(book.id)!;
    for(const value of Object.values(guide.beginner))assert.ok(markdown.includes(value),book.id);
    for(const value of [book.cover_url!,book.star_url!,book.repository_url,book.upstream_url+'/fork',guide.first_result,guide.status,guide.source_commit])assert.ok(markdown.includes(value),`${book.id}/${value}`);
    const html=pageHtml(book.title,markdown,book.markdown_url);
    assert.ok(html.includes(`src="${book.cover_url}"`),book.id);
    assert.ok(html.includes('href="#skill-start">開始用'),book.id);
    assert.ok(html.includes(`href="${book.upstream_url}/fork"`),book.id);
  }
  assert.equal(covers.size,64);
  const external=communityCatalog.skill_books.find(book=>book.id==='social-post')!;
  assert.equal(external.repository_url,external.star_url);
  assert.equal(distinctCopyUrl(external.fork_url,external.star_url),null);
  assert.equal(external.star_url,'https://github.com/Hao0321/claude-skill-social-post');
  for(const book of skillBooksForGuild('guild_marketing'))assert.ok(book.cover_url&&book.star_url&&book.guide?.beginner);
});

test('all 64 books keep values checked by raw public HTML assertions unchanged by escapeHtml',()=>{
  const books=developmentMap().skill_books;
  assert.equal(books.length,64);
  for(const book of books){
    const guide=book.guide!;
    const fields={
      ...Object.fromEntries(Object.entries(guide.beginner).map(([field,value])=>[`guide.beginner.${field}`,value])),
      'guide.first_result':guide.first_result,'guide.status':guide.status,'guide.source_commit':guide.source_commit,
      repository_url:book.repository_url,fork_url:book.fork_url,upstream_url:book.upstream_url,
      cover_url:book.cover_url!,license_status:book.license_status,
    };
    for(const [field,value] of Object.entries(fields))assert.equal(escapeHtml(value),value,`${book.id}/${field}`);
  }
});

test('covers accept catalog or granted-book identities and star links stay on an original GitHub repository',()=>{
  assert.equal(skillBookCoverUrl({id:'social-post'}),'/art/skills/social-post.webp');
  assert.equal(skillBookCoverUrl({book_id:'social-post'}),'/art/skills/social-post.webp');
  assert.equal(skillBookCoverUrl({book_id:'../private'}),null);
  assert.equal(skillBookCoverUrl({cover_url:'https://external.invalid/tracker'}),null);
  const source={repository_url:'https://github.com/FreeTWAI/claude-skill-social-post',upstream_url:'https://github.com/Hao0321/claude-skill-social-post'};
  assert.equal(skillBookStarUrl(source),source.upstream_url);
  for(const upstream_url of ['https://github.com.evil.invalid/owner/repo','https://token@github.com/owner/repo','javascript:alert(1)','https://github.com/owner/repo/issues','https://github.com:8443/owner/repo'])assert.equal(skillBookStarUrl({...source,upstream_url}),null);
});


test('content uses are explicit, multi-valued and independent of business categories',()=>{
  assert.deepEqual(skillBookUses,['文字','圖片','影片','語音','系統架構']);
  for(const [id,uses] of Object.entries(skillBookUseMap)){
    assert.ok(skillBookGuides[id],`mapped ID ${id} must have a pinned guide`);
    assert.equal(new Set(uses).size,uses.length);
    for(const use of uses)assert.ok(skillBookUses.includes(use));
  }
  assert.ok(matchesSkillBookUse('video-to-podcast-toolkit','影片'));
  assert.ok(matchesSkillBookUse('video-to-podcast-toolkit','語音'));
  assert.ok(matchesSkillBookUse('social-post','文字'));
  assert.ok(matchesSkillBookUse('agent-kit','系統架構'));
  assert.equal(matchesSkillBookUse('social-post','內容與行銷'),false);
  assert.equal(matchesSkillBookUse('photo-border-remover','語音'),false);
  for(const id of [undefined,'unknown-image-video-voice','constructor','__proto__','career-guide']){
    assert.equal(matchesSkillBookUse(id,''),true);
    for(const use of skillBookUses)assert.equal(matchesSkillBookUse(id,use),false);
  }
});

test('book Star widgets use bound metadata and fall back to upstream live data when full_name is absent',async()=>{
 const {createElement}=await import('react');
 const {renderToStaticMarkup}=await import('react-dom/server');
 const {SkillBookStar}=await import('../../apps/portal-web/src/modules/SkillBookCover.js');
 const book={id:'synthetic-book',repository_url:'https://github.com/Workshop/copy',upstream_url:'https://github.com/Original/old'};
 const unknown=renderToStaticMarkup(createElement(SkillBookStar,{book,compact:true}));
 assert.match(unknown,/Follow|更多 GitHub 數據/);
 assert.match(unknown,/href="https:\/\/github.com\/Original"/);
 const emptyCache=renderToStaticMarkup(createElement(SkillBookStar,{book:{...book,original_cache:{url:book.upstream_url,full_name:null,original_author:null,stars:99}},compact:true}));
 assert.match(emptyCache,/href="https:\/\/github.com\/Original\/old"/);
 assert.doesNotMatch(emptyCache,/>99<\/span>/);
 const bound={...book,original_cache:{full_name:'Original/new',url:'https://github.com/Original/new',original_author:'Original',stars:12}};
 const html=renderToStaticMarkup(createElement(SkillBookStar,{book:bound,compact:true}));
 assert.match(html,/href="https:\/\/github.com\/Original\/new"/);
 assert.match(html,/>12<\/span>/);
 assert.doesNotMatch(html,/github-book-metrics/);
});

test('distinctCopyUrl and bookRepositoryUrls order original before distinct copy without nulls or duplicates',()=>{
 assert.equal(distinctCopyUrl('https://github.com/FreeTWAI/claude-skill-social-post/fork','https://github.com/Hao0321/claude-skill-social-post'),'https://github.com/FreeTWAI/claude-skill-social-post');
 assert.equal(distinctCopyUrl('https://github.com/FreeTWAI/freedom-agent-kit/fork','https://github.com/FreeTWAI/freedom-agent-kit'),null);
 assert.equal(distinctCopyUrl(null,'https://github.com/FreeTWAI/freedom-agent-kit'),null);
 assert.deepEqual(bookRepositoryUrls({repository_url:'https://github.com/Hao0321/claude-skill-social-post',upstream_url:'https://github.com/Hao0321/claude-skill-social-post',fork_url:'https://github.com/FreeTWAI/claude-skill-social-post/fork'}),['https://github.com/Hao0321/claude-skill-social-post','https://github.com/FreeTWAI/claude-skill-social-post']);
 assert.deepEqual(bookRepositoryUrls({repository_url:'https://github.com/FreeTWAI/freedom-agent-kit',upstream_url:'https://github.com/FreeTWAI/freedom-agent-kit',fork_url:'https://github.com/FreeTWAI/freedom-agent-kit/fork'}),['https://github.com/FreeTWAI/freedom-agent-kit']);
 assert.deepEqual(bookRepositoryUrls({repository_url:null,upstream_url:'https://github.com/Original/repo',fork_url:'https://github.com/Copy/repo/fork'}),['https://github.com/Original/repo','https://github.com/Copy/repo']);
});

test('Control AI Chat credits Ted Huang and distinguishes demo data from hosted requests',()=>{
  const book=communityCatalog.skill_books.find(book=>book.id==='control-ai-chat')!;
  assert.equal(book.guide?.author_name,'Ted Huang');
  assert.equal(book.source_commit,'211447e4bfac180c2ba4e05733db9959095192af');
  assert.equal(book.repository_url,'https://github.com/TED-H-com/Control-AI-Chat');
  assert.deepEqual(skillBookUseMap[book.id],['文字','系統架構']);
  assert.match(book.guide!.status,/預錄回覆.*模擬資料.*外部模型/);
  assert.match(book.guide!.first_steps.join(' '),/會議提醒.*機密文件.*稽核紀錄/);
});

test('Slides Helper credits Ted Huang, links the original v1.5.1 and separates the two exports',()=>{
  const book=communityCatalog.skill_books.find(book=>book.id==='slides-helper')!;
  assert.equal(book.guide?.author_name,'Ted Huang');
  assert.equal(book.source_commit,'aef4de19a5a5fd11f7c3190a0a8f7c3ef74b6583');
  assert.equal(book.repository_url,'https://github.com/teddashh/slides-helper');
  assert.deepEqual(skillBookUseMap[book.id],['文字','圖片','語音']);
  assert.match(book.guide!.features.join(' '),/有聲 PPTX 不含文字講稿/);
  assert.match(book.guide!.status,/本機版/);
});

test('PDF Helper links v1.6.1 and distinguishes browser stamping from installed redaction',()=>{
  const book=communityCatalog.skill_books.find(book=>book.id==='pdf-helper')!;
  assert.equal(book.guide?.author_name,'Ted Huang');
  assert.equal(book.source_commit,'6f4f5c895ddb2a7f98eeee87e2bf4ed4ffd17ed8');
  assert.equal(book.repository_url,'https://github.com/teddashh/pdf-helper');
  assert.deepEqual(skillBookUseMap[book.id],['文字','圖片']);
  assert.match(book.guide!.features.join(' '),/文字層.*騎縫章.*畫黑框.*複掃/);
  assert.match(book.guide!.status,/瀏覽器.*本機版.*問答.*翻譯.*預設關閉/);
  assert.match(book.guide!.first_steps.join(' '),/用此款式製章.*定位用印.*下載 PDF/);
});

test('Helpdesk Helper pins v0.4.2 and separates the browser exercise from self-hosted writes',()=>{
  const book=communityCatalog.skill_books.find(book=>book.id==='helpdesk-helper')!;
  assert.equal(book.guide?.author_name,'Ted Huang');
  assert.equal(book.source_commit,'3daaf6ca1d46e576e7117d04c07e51987397ba10');
  assert.equal(book.repository_url,'https://github.com/teddashh/helpdesk-system');
  assert.deepEqual(skillBookUseMap[book.id],['文字','系統架構']);
  assert.match(book.guide!.features.join(' '),/重大事件.*100 張.*客服.*MCP.*瀏覽器核准/);
  assert.match(book.guide!.status,/圖文導覽.*互動示範.*不開真工單.*Docker Compose/);
  assert.match(book.guide!.first_steps.join(' '),/KB-014.*螢幕閃爍.*IT-2418.*模擬轉交 IT.*核准示範回覆/);
});

test('AI-Intune pins the upstream, separates demo evidence from live changes and checks both usage windows',()=>{
  const book=communityCatalog.skill_books.find(book=>book.id==='ai-intune')!;
  assert.equal(book.guide?.author_name,'Ted Huang');
  assert.equal(book.source_commit,'53d64002bfc2ea1cd883a0bd5f18500b3f12bae9');
  assert.equal(book.repository_url,'https://github.com/TED-H-com/AI-Intune');
  assert.equal(book.guide!.website_url,'https://ted-h-com.github.io/AI-Intune/demo/');
  assert.deepEqual(skillBookUseMap[book.id],['系統架構']);
  assert.match(book.guide!.status,/12 台機器.*2 位管理員.*表單不會送出.*Linux/);
  assert.match(book.guide!.features.join(' '),/AI 角色.*傳遞、套用、檢查、生效.*管理員核准.*拒絕執行/);
  assert.match(book.guide!.first_steps.join(' '),/eval-linux-02.*5 小時.*build-runner-01.*build-runner-03.*16,260.*50,000.*15 分鐘.*12,000/);
});

test('hulansiao traces the sample deck to two sources and explains the limits of local and AI review',()=>{
  const book=communityCatalog.skill_books.find(book=>book.id==='hulansiao')!;
  assert.equal(book.guide!.author_name,'Ted Huang');
  assert.equal(book.repository_url,'https://github.com/TED-H-com/hulansiao');
  assert.equal(book.source_commit,'a9f5432ea7fd1850d4c6f12e6deedb98bd82ea5f');
  assert.equal(book.license_status,'MIT');
  assert.deepEqual(skillBookUseMap[book.id],['文字','圖片']);
  const guide=book.guide!;
  assert.equal(guide.website_url,'https://ted-h-com.github.io/hulansiao/');
  assert.equal(guide.quickstart!.commands.split('\n')[0],'uv tool install git+https://github.com/TED-H-com/hulansiao@main');
  assert.match(guide.first_steps.join(' '),/80 分.*8 項.*第 5 頁.*3,800 萬.*2,950 萬.*850 萬.*第 9 頁.*Sheet1!B5.*130 萬/);
  assert.match(guide.status,/初查.*免 API 金鑰.*送出.*Gemini.*準確率尚未量測/);
  assert.match(guide.features.join(' '),/AI 雙審.*第二輪.*0\.6.*分數下限/);
});

test('My Network keeps the public card exercise separate from private storage and optional services',()=>{
  const book=communityCatalog.skill_books.find(book=>book.id==='my-network')!;
  assert.equal(book.repository_url,'https://github.com/TED-H-com/my-network');
  assert.equal(book.source_commit,'d717182742e7fabce9920e62b53acdb3f0a35a28');
  assert.equal(book.license_status,'MIT');
  assert.deepEqual(skillBookUseMap[book.id],['文字','圖片']);
  const guide=book.guide!;
  assert.equal(guide.author_name,'Ted Huang');
  assert.equal(guide.website_url,'https://ted-h-com.github.io/my-network/?lang=zh-TW#designer');
  assert.match(guide.first_steps.join(' '),/沐知嶼.*星砂海圖共創協會.*理事.*潮鐘路 18 號.*\.vcf.*EMAIL.*ADR.*月槳街 23 號/);
  assert.match(guide.status,/瀏覽器.*未加密.*外部 AI.*送出/);
  assert.match(guide.features.join(' '),/Google.*模擬服務.*自測 My Network.*33 分/);
});
