import {seedBookOriginals} from './skill-book-original-fixture.js';
import {openPageTools} from './navigation.js';
import { navigate } from './navigation.js';
import {test,expect} from './fixtures.js';
import {submittedSkillHtml} from '../../apps/platform-api/src/routes/published-skills.js';

test.beforeEach(async({e2eAuthPool})=>seedBookOriginals(e2eAuthPool));

const publicAuthorFixture={items:[{name:'測試作者',role:'作者',card_path:'/member-cards/'+'a'.repeat(43),card:{nickname:'測試作者',headline:'把影音工具做得更好用。',design:'editorial',primary_guild:{guild_key:'guild_creator',name:'影音創作公會'},capabilities:['影片剪輯','工具開發'],avatar_url:null,links:[{label:'作者網站',url:'https://example.com/author'}],profile_links:[]}}]};

for(const width of [1440,390,320])test(`skill hero exposes Star Fork share and an author lightbox in the first viewport at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:844});let reads=0;
 await page.route('**/api/v1/skills/video-autopilot/author-card',route=>{reads++;return route.fulfill({json:publicAuthorFixture});});
 await page.goto('/development/skills/video-autopilot?intro=63');
 const hero=page.locator('.public-skill-entry'),author=hero.locator('[data-skill-author]'),share=hero.locator('[data-share-launch]');
 for(const control of [author,hero.getByRole('link',{name:'開始用'}),hero.getByRole('link',{name:'前往 GitHub 加星 ↗'}),share]){
  await expect(control).toBeVisible();const box=await control.boundingBox();expect(box!.height).toBeGreaterThanOrEqual(44);expect(box!.y).toBeGreaterThanOrEqual(0);expect(box!.y+box!.height).toBeLessThanOrEqual(844);
 }
 expect(reads).toBe(0);expect(await page.evaluate(()=>scrollY)).toBe(0);
 await page.screenshot({path:`test-results/skill-hero-${width}.png`});
 await share.click();const sharing=page.locator('[data-share-dialog]');await expect(sharing).toBeVisible();await expect(sharing.locator('[data-share-count]')).toHaveText('介紹 63／100');
 await page.keyboard.press('Escape');await expect(share).toBeFocused();
 await author.click();const card=page.getByRole('dialog',{name:'自由工坊名片',exact:true});await expect(card).toBeVisible();
 await expect(card.getByRole('heading',{name:'測試作者',exact:true})).toBeVisible();await expect(card).toContainText('影音創作公會');await expect(card).toContainText('影片剪輯');
 await expect(card.getByRole('link',{name:'作者網站',exact:false})).toHaveAttribute('href','https://example.com/author');
 expect(reads).toBe(1);expect(await card.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
 await page.screenshot({path:`test-results/skill-author-${width}.png`});
 await page.keyboard.press('Escape');await expect(card).toBeHidden();await expect(author).toBeFocused();await expect(card.locator('.ecard')).toHaveCount(0);
 await author.click();await expect(card.getByRole('heading',{name:'測試作者',exact:true})).toBeVisible();expect(reads).toBe(2);
 await card.getByRole('button',{name:'關閉作者名片'}).click();await expect(author).toBeFocused();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('author lightbox handles unpublished cards, retry and withdrawn cards without retaining the old card',async({page})=>{
 let mode:'missing'|'failed'|'ready'='missing';
 await page.route('**/api/v1/skills/video-autopilot/author-card',route=>mode==='failed'?route.fulfill({status:503,json:{error:'unavailable'}}):route.fulfill({json:mode==='ready'?publicAuthorFixture:{items:[]}}));
 await page.goto('/development/skills/video-autopilot');const author=page.locator('[data-skill-author]'),dialog=page.getByRole('dialog',{name:'自由工坊名片',exact:true});
 await author.click();await expect(dialog).toContainText('目前沒有可查看的作者工坊名片。');await page.keyboard.press('Escape');
 mode='failed';await author.click();await expect(dialog.getByRole('alert')).toHaveText('作者名片暫時無法載入。');
 mode='ready';await dialog.getByRole('button',{name:'重新載入名片'}).click();await expect(dialog.getByRole('heading',{name:'測試作者',exact:true})).toBeVisible();
 await page.keyboard.press('Escape');mode='missing';await author.click();await expect(dialog).toContainText('目前沒有可查看的作者工坊名片。');await expect(dialog.locator('.ecard')).toHaveCount(0);
});

test('author lightbox shows every public co-author, including more than ten',async({page})=>{
 const items=Array.from({length:11},(_,index)=>({...publicAuthorFixture.items[0],name:`共同作者 ${index+1}`,role:'共同原創作者',card_path:'/member-cards/'+String.fromCharCode(97+index).repeat(43),card:{...publicAuthorFixture.items[0].card,nickname:`共同作者 ${index+1}`}}));
 await page.route('**/api/v1/skills/video-autopilot/author-card',route=>route.fulfill({json:{items}}));
 await page.goto('/development/skills/video-autopilot');await page.locator('[data-skill-author]').click();
 const dialog=page.getByRole('dialog',{name:'自由工坊名片',exact:true});
 await expect(dialog.locator('.ecard')).toHaveCount(11);await expect(dialog.getByRole('heading',{name:'共同作者 11',exact:true})).toHaveCount(1);
 await page.keyboard.press('Escape');await expect(dialog.locator('.ecard')).toHaveCount(0);
});

test('author lightbox times out a stalled lazy script and can retry once it arrives',async({page})=>{
 await page.clock.install();
 let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});let requested=false;
 await page.route('**/*skill-social-widget*.js',async route=>{requested=true;await held;await route.continue();});
 await page.route('**/api/v1/skills/video-autopilot/author-card',route=>route.fulfill({json:publicAuthorFixture}));
 try{
  await page.goto('/development/skills/video-autopilot');await page.locator('[data-skill-author]').click();
  const dialog=page.getByRole('dialog',{name:'自由工坊名片',exact:true});
  await expect(dialog.getByRole('status')).toHaveText('正在開啟作者名片…');
  await expect.poll(()=>requested).toBe(true);await page.clock.runFor(15001);
  await expect(dialog.getByRole('alert')).toHaveText('作者名片暫時無法載入。');
  release();await dialog.getByRole('button',{name:'重新載入名片'}).click();
  await expect(dialog.getByRole('heading',{name:'測試作者',exact:true})).toBeVisible();
 }finally{release();}
});

test('a late author response cannot replace a reopened card',async({page})=>{
 let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});let reads=0;
 await page.route('**/api/v1/skills/video-autopilot/author-card',async route=>{reads++;if(reads===1){await held;await route.fulfill({json:publicAuthorFixture});}else await route.fulfill({json:{items:[]}});});
 try{
  await page.goto('/development/skills/video-autopilot');const author=page.locator('[data-skill-author]'),dialog=page.getByRole('dialog',{name:'自由工坊名片',exact:true});
  await author.click();await expect.poll(()=>reads).toBe(1);await page.keyboard.press('Escape');await author.click();
  await expect(dialog).toContainText('目前沒有可查看的作者工坊名片。');release();
  await expect(dialog.locator('.ecard')).toHaveCount(0);await page.keyboard.press('Escape');await expect(author).toBeFocused();
 }finally{release();}
});

test('development tools follow the current page on desktop and phone without a duplicate footer',async({page})=>{
 await page.goto('/');
 await expect(page.locator('.development-context')).toHaveCount(0);
 await page.locator('.login-more > summary').click();
 await openPageTools(page); await page.locator('.login-more-tools').getByRole('button',{name:'參與編修'}).click();
 let guide=page.getByRole('dialog',{name:/參與編修/});
 await expect(guide.getByRole('link',{name:'給 Agent 的文字版 ↗'})).toHaveAttribute('href','/development/registration.md');
 await guide.getByRole('button',{name:'關閉'}).click();
 await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
 await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
 await page.getByRole('button',{name:'登入',exact:true}).click();
 await expect(page.getByRole('heading',{name:'動態',level:1})).toBeVisible();
 await openPageTools(page); await page.locator('.topbar').getByRole('button',{name:'參與編修'}).click();
 guide=page.getByRole('dialog',{name:/參與編修/});
 await expect(guide.getByRole('link',{name:'給 Agent 的文字版 ↗'})).toHaveAttribute('href','/development/home.md');
 await guide.getByRole('button',{name:'關閉'}).click();
 await navigate(page, '職業公會');
 await page.setViewportSize({width:390,height:844});
 await openPageTools(page); await page.locator('.topbar').getByRole('button',{name:'參與編修'}).click();
 guide=page.getByRole('dialog',{name:/參與編修/});
 await expect(guide.getByRole('link',{name:'查看這一頁的開發指引 ↗'})).toHaveAttribute('href','/development/guilds');
 await expect(page.locator('.development-context')).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('a visitor without JavaScript can follow real repo links and read a complete skill guide',async({browser,baseURL})=>{
 const context=await browser.newContext({baseURL,javaScriptEnabled:false,viewport:{width:390,height:844}});
 try{
  const page=await context.newPage();await page.goto('/');
  await page.getByRole('link',{name:'公開開發導覽',exact:true}).click();
  await page.getByRole('link',{name:'我有東西要賣',exact:true}).click();
  await expect(page.getByRole('heading',{name:'要 Fork 哪一個 Repo？'})).toBeVisible();
  await expect(page.getByRole('link',{name:'https://github.com/FreeTWAI/freedom-supplier-client',exact:false}).first()).toBeVisible();
  await page.goto('/development/skills/security-scanner');
  await expect(page.locator('.public-skill-entry .public-skill-actions a').first()).toHaveAttribute('href','#skill-start');
  await expect(page.getByRole('heading',{name:'開始用',exact:true})).toBeVisible();
  await expect(page.locator('.public-skill-entry').getByRole('link',{name:'到 GitHub 加星 ↗',exact:true})).toHaveAttribute('href','https://github.com/TED-H-com/ai-security-scanner');
  await page.locator('#skill-usage-notes > summary').click();
  await expect(page.getByRole('link',{name:'前往作者網站 ↗',exact:true})).toHaveAttribute('href','https://ted-h-com.github.io/ai-security-scanner/');
  await expect(page.locator('.public-skill-source').getByText('指南核對來源',{exact:true})).toBeVisible();
  await expect(page.locator('.public-skill-source').getByRole('link',{name:'https://github.com/TED-H-com/ai-security-scanner ↗',exact:true})).toHaveAttribute('href','https://github.com/TED-H-com/ai-security-scanner');
  await expect(page.locator('.public-skill-destination').first()).toHaveText('目的地：ted-h-com.github.io/ai-security-scanner/');
  await expect(page.getByRole('heading',{name:'一起開發',exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'從原作開始共創 ↗',exact:true})).toHaveAttribute('href','https://github.com/TED-H-com/ai-security-scanner/fork');
  await expect(page.locator('.collaboration-repository')).toHaveText('預設 PR → TED-H-com/ai-security-scanner:main');
  await expect(page.getByRole('link',{name:'查看原作 PR ↗',exact:true})).toHaveAttribute('href','https://github.com/TED-H-com/ai-security-scanner/pulls');
  await expect(page.locator('a[href^="https://github.com/FreeTWAI/ai-security-scanner"]')).toHaveCount(0);
  await expect(page.getByRole('link',{name:'下載 Agent SKILL.md',exact:true}).first()).toBeVisible();
  await expect(page.getByRole('heading',{name:'第一個練習'})).toBeVisible();
  await expect(page.getByRole('link',{name:'https://github.com/TED-H-com/ai-security-scanner/fork',exact:true}).first()).toBeVisible();
  for(const width of [320,390]){
   await page.setViewportSize({width,height:844});
   const dimensions=await page.locator('body').evaluate(element=>({scroll:element.scrollWidth,viewport:window.innerWidth}));
   expect(dimensions.scroll,`guide body overflow at ${width}px`).toBeLessThanOrEqual(dimensions.viewport);
  }
  await page.screenshot({path:'test-results/development-guide-phone.png',fullPage:true});
 }finally{await context.close();}
});


test('public skill share previews and copies the chosen introduction with its persistent URL on a phone',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(navigator,'share',{configurable:true,value:undefined});
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(value:string)=>{(window as any).__sharedSkillUrl=value;}}});
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto('/development/skills/video-autopilot');
 await page.locator('#skill-usage-notes > summary').click();
 await expect(page.getByRole('heading',{name:'一起開發',exact:true})).toBeVisible();
 await expect(page.getByRole('heading',{name:'核對移轉說明',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'分享技能書',exact:true}).click();
 const preview=page.locator('[data-share-dialog]');
 await expect(preview).toBeVisible();
 expect(await page.evaluate(()=>(window as any).__sharedSkillUrl)).toBeUndefined();
 const first=await preview.locator('[data-share-text]').innerText();
 await preview.getByRole('button',{name:'換一句',exact:true}).click();
 await expect(preview.locator('[data-share-text]')).not.toHaveText(first);
 const introduction=await preview.locator('[data-share-text]').innerText(),url=await preview.locator('[data-share-url]').innerText();
 expect(url).toMatch(/^https:\/\/freetwai\.com\/development\/skills\/video-autopilot\?intro=([1-9][0-9]?|100)$/);
 await preview.getByRole('button',{name:'複製介紹與連結',exact:true}).click();
 await expect(preview.getByRole('status')).toHaveText('已複製介紹與連結');
 expect(await page.evaluate(()=>(window as any).__sharedSkillUrl)).toBe(introduction+'\n'+url);
 expect(await preview.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
 await preview.getByRole('button',{name:'關閉分享預覽',exact:true}).click();
 await expect(page.getByRole('button',{name:'分享技能書',exact:true})).toBeFocused();
 await expect(page.getByRole('link',{name:'下載 Agent SKILL.md',exact:true}).first()).toHaveAttribute('href','/development/skills/video-autopilot/SKILL.md');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:'test-results/skill-collaboration-share-phone.png',fullPage:true});
});


test('an anonymous community introduction shows plain usage, real destinations and persistent sharing on desktop and phone',async({page,baseURL})=>{
 // Renderer fixture only; real publication/consent/withdrawal is exercised by runtime/skill-submissions.
 const id='58bfdb02-3618-4dd8-aeb0-83a699af17dd',path='/development/submissions/'+id;
 const skill:Parameters<typeof submittedSkillHtml>[0]={submission_id:id,title:'合成示範：團隊筆記整理',description:'將會議筆記整理成待辦清單；此頁為隔離的測試內容。',use_notes:'先閱讀 README，準備一份不含私人資料的筆記。\n保留原始檔案。\n\n在自己的環境完成原作範例，再核對輸出。',demo_url:'https://example.com/notes-demo',repository_url:'https://github.com/example/notes',relationship:'curator',relationship_verification:'self_declared',official:false,project_id:'75cfd385-7910-45d2-b37f-58dc56ba723e',public_path:path,cover_url:'/art/community-skills/default.webp',illustration_url:null,share_introductions:['合成介紹：整理會議筆記。'],source:{repository_full_name:'example/notes',repository_url:'https://github.com/example/notes',commit_sha:'b'.repeat(40),license_spdx:'MIT',license_evidence_url:null,is_fork:false,archived:false},published_at:'2026-10-19T12:00:00Z'};
 await page.route('**'+path,route=>route.fulfill({contentType:'text/html',body:submittedSkillHtml(skill,undefined,new URL(baseURL!).origin)}));
 await page.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(value:string)=>{(window as any).__copiedIntroduction=value;}}});});
 await page.goto(path);
 await expect(page.getByRole('heading',{name:skill.title,exact:true})).toBeVisible();
 await expect(page.locator('.sp-steps')).toContainText('保留原始檔案。');
 await expect(page.locator('.sp-steps')).toContainText('在自己的環境完成原作範例，再核對輸出。');
 await expect(page.locator('.sf-node-body')).toHaveCount(0);
 await expect(page.getByRole('link',{name:'運作原理',exact:true})).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'開始使用',exact:true})).toBeVisible();
 await page.getByText('作者、版本與參與開發',{exact:true}).click();
 await expect(page.getByText('整理推薦者（自行聲明，尚未核實作者身分）',{exact:true})).toBeVisible();
 const source=page.getByRole('link',{name:'到 GitHub 看原始碼 ↗',exact:true}),demo=page.getByRole('link',{name:'開啟專案線上示範 ↗',exact:true});
 await expect(source).toHaveAttribute('href',skill.repository_url);await expect(demo).toHaveAttribute('href',skill.demo_url!);
 await expect(source).toHaveAttribute('target','_blank');await expect(source).toHaveAttribute('rel','noopener noreferrer');
 await expect(page.locator('.public-skill-destination')).toHaveText(['目的地：github.com/example/notes','目的地：example.com/notes-demo']);
 await expect(page.getByRole('link',{name:/立即啟動|下載應用/})).toHaveCount(0);
 for(const width of [1280,390,320]){
  await page.setViewportSize({width,height:900});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  for(const link of [source,demo])expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:`test-results/public-submitted-introduction-${width}.png`,fullPage:true});
 }
 await source.focus();await expect(source).toBeFocused();
 await page.getByRole('button',{name:'分享技能書',exact:true}).click();
 const dialog=page.locator('[data-share-dialog]');await expect(dialog).toBeVisible();
 await dialog.getByRole('button',{name:'複製介紹與連結',exact:true}).click();
 await expect(dialog.getByRole('status')).toHaveText('已複製介紹與連結');
 expect(await page.evaluate(()=>(window as any).__copiedIntroduction)).toBe(skill.share_introductions[0]+'\n'+new URL(baseURL!).origin+path+'?intro=1');
 await page.keyboard.press('Escape');await expect(page.getByRole('button',{name:'分享技能書',exact:true})).toBeFocused();
});

test('Training System opens the author site from 開始用 and keeps collaboration on the original',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const response=await page.goto('/development/skills/training-system');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading',{name:'Training System：開源內訓系統',level:1})).toBeVisible();
  await expect(page.locator('[data-skill-author]')).toContainText('Ted Huang');
  await page.locator('.public-skill-entry').getByRole('link',{name:/^開始用( ↓)?$/}).click();
  const site=page.getByRole('link',{name:'前往作者網站 ↗',exact:true});
  await expect(site).toBeInViewport();
  await expect(site).toHaveAttribute('href','https://teddashh.github.io/Training-System/');
  await expect(page.locator('a[href^="https://freetwai.github.io/skills/"],a[href^="https://github.com/FreeTWAI/Training-System"]')).toHaveCount(0);
  await page.locator('#skill-usage-notes > summary').click();
  await expect(page.getByRole('link',{name:'從原作開始共創 ↗',exact:true})).toHaveAttribute('href','https://github.com/teddashh/Training-System/fork');
});

test('Web ComfyUI opens the original demo on mobile with Ted Huang credited',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const response=await page.goto('/development/skills/web-comfyui');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading',{name:/Web ComfyUI/,level:1})).toBeVisible();
  await expect(page.locator('[data-skill-author]')).toContainText('Ted Huang');
  await expect(page.locator('a[href="https://github.com/TED-H-com/Web_Comfyui"]').first()).toBeAttached();
  await page.locator('.public-skill-entry').getByRole('link',{name:/^開始用( ↓)?$/}).click();
  const site=page.getByRole('link',{name:'前往作者網站 ↗',exact:true});
  await expect(site).toBeInViewport();
  await expect(site).toHaveAttribute('href','https://ted-h-com.github.io/Web_Comfyui/demo/');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for(const width of [390,1280])test(`Control AI Chat credits Ted Huang and opens the meeting demo at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  const response=await page.goto('/development/skills/control-ai-chat');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading',{name:/Control AI Chat/,level:1})).toBeVisible();
  await expect(page.locator('[data-skill-author]')).toContainText('Ted Huang');
  await page.locator('.public-skill-entry').getByRole('link',{name:/^開始用/}).click();
  const site=page.getByRole('link',{name:'前往作者網站 ↗',exact:true});
  await expect(site).toBeInViewport();
  await expect(site).toHaveAttribute('href','https://ted-h-com.github.io/Control-AI-Chat/demo/?lang=zh-TW');
  await page.locator('#skill-usage-notes > summary').click();
  const shots=page.locator('.sp-example-grid img');
  await expect(shots).toHaveCount(3);
  await expect(page.locator('.sp-example-grid figcaption').first()).toContainText('[EMAIL]');
  await expect(page.locator('.sp-example-grid figcaption').last()).toContainText('模擬');
  await expect(page.locator('#skill-usage-notes')).toContainText('機密分級標頭');
  for(const shot of await shots.all()){
    await shot.scrollIntoViewIfNeeded();
    await expect.poll(()=>shot.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.getByRole('link',{name:'從原作開始共創 ↗',exact:true})).toHaveAttribute('href','https://github.com/TED-H-com/Control-AI-Chat/fork');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for(const width of [390,1280])test(`Slides Helper credits Ted Huang and opens the narrated example at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  const response=await page.goto('/development/skills/slides-helper');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading',{name:/簡報小幫手/,level:1})).toBeVisible();
  await expect(page.locator('[data-skill-author]')).toContainText('Ted Huang');
  await page.locator('.public-skill-entry').getByRole('link',{name:/^開始用/}).click();
  const site=page.getByRole('link',{name:'前往作者網站 ↗',exact:true});
  await expect(site).toBeInViewport();
  await expect(site).toHaveAttribute('href','https://teddashh.github.io/slides-helper/guide.html?lang=zh#folio');
  await page.locator('#skill-usage-notes > summary').click();
  const shots=page.locator('.sp-example-grid img');
  await expect(shots).toHaveCount(4);
  for(const shot of await shots.all()){
    await shot.scrollIntoViewIfNeeded();
    await expect.poll(()=>shot.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.getByRole('link',{name:'從原作開始共創 ↗',exact:true})).toHaveAttribute('href','https://github.com/teddashh/slides-helper/fork');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for(const width of [390,1280])test(`PDF Helper opens the seal studio and illustrates the six steps and tool index at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  const response=await page.goto('/development/skills/pdf-helper');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading',{name:/PDF Helper/,level:1})).toBeVisible();
  await expect(page.locator('[data-skill-author]')).toContainText('Ted Huang');
  await page.locator('.public-skill-entry').getByRole('link',{name:/^開始用/}).click();
  const site=page.getByRole('link',{name:'前往作者網站 ↗',exact:true});
  await expect(site).toBeInViewport();
  await expect(site).toHaveAttribute('href','https://teddashh.github.io/pdf-helper/#seals');
  await page.locator('#skill-usage-notes > summary').click();
  const shots=page.locator('.sp-example-grid img');
  await expect(shots).toHaveCount(7);
  for(const shot of await shots.all()){
    await shot.scrollIntoViewIfNeeded();
    await expect.poll(()=>shot.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBe(1440);
  }
  await expect(page.getByRole('link',{name:'從原作開始共創 ↗',exact:true})).toHaveAttribute('href','https://github.com/teddashh/pdf-helper/fork');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for(const width of [390,1280])test(`Helpdesk Helper opens the interactive demo and shows all eight examples at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  const response=await page.goto('/development/skills/helpdesk-helper');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading',{name:/Helpdesk Helper/,level:1})).toBeVisible();
  await expect(page.locator('[data-skill-author]')).toContainText('Ted Huang');
  await page.locator('.public-skill-entry').getByRole('link',{name:/^開始用/}).click();
  const site=page.getByRole('link',{name:'前往作者網站 ↗',exact:true});
  await expect(site).toBeInViewport();
  await expect(site).toHaveAttribute('href','https://teddashh.github.io/helpdesk-system/#demo');
  await page.locator('#skill-usage-notes > summary').click();
  const shots=page.locator('.sp-example-grid img');
  await expect(shots).toHaveCount(8);
  for(const shot of await shots.all()){
    await shot.scrollIntoViewIfNeeded();
    await expect.poll(()=>shot.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.getByRole('link',{name:'從原作開始共創 ↗',exact:true})).toHaveAttribute('href','https://github.com/teddashh/helpdesk-system/fork');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for(const width of [390,1280])test(`AI-Intune links to the read-only demo and loads all ten fleet examples at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  const response=await page.goto('/development/skills/ai-intune');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading',{name:/AI-Intune/,level:1})).toBeVisible();
  await expect(page.locator('[data-skill-author]')).toContainText('Ted Huang');
  await page.locator('.public-skill-entry').getByRole('link',{name:/^開始用/}).click();
  const site=page.getByRole('link',{name:'前往作者網站 ↗',exact:true});
  await expect(site).toBeInViewport();
  await expect(site).toHaveAttribute('href','https://ted-h-com.github.io/AI-Intune/demo/');
  await page.locator('#skill-usage-notes > summary').click();
  const shots=page.locator('.sp-example-grid img');
  await expect(shots).toHaveCount(10);
  for(const shot of await shots.all()){
    await shot.scrollIntoViewIfNeeded();
    await expect.poll(()=>shot.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.getByRole('link',{name:'從原作開始共創 ↗',exact:true})).toHaveAttribute('href','https://github.com/TED-H-com/AI-Intune/fork');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for(const width of [390,1280])test(`hulansiao opens the original demo and shows the evidence behind both amounts at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  const response=await page.goto('/development/skills/hulansiao');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading',{name:/唬爛洨 hulansiao/,level:1})).toBeVisible();
  await expect(page.locator('[data-skill-author]')).toContainText('Ted Huang');
  await page.locator('.public-skill-entry').getByRole('link',{name:/^開始用/}).click();
  const site=page.getByRole('link',{name:'前往作者網站 ↗',exact:true});
  await expect(site).toBeInViewport();
  await expect(site).toHaveAttribute('href','https://ted-h-com.github.io/hulansiao/');
  await page.locator('#skill-usage-notes > summary').click();
  const notes=page.locator('#skill-usage-notes');
  await expect(notes).toContainText('850 萬');
  await expect(notes).toContainText('Sheet1!B5');
  const shots=notes.locator('.sp-example-grid img');
  const order=['cover','brand','self-audit','pitch-deck','repo-scores','drop-a-file','speaker-notes','workbook','ai-review','try-it'];
  await expect(shots).toHaveCount(order.length);
  expect(await shots.evaluateAll(images=>images.map(img=>img.getAttribute('src')))).toEqual(
    order.map(name=>'/art/skills/hulansiao/'+name+'.webp'),
  );
  for(const shot of await shots.all()){
    await shot.scrollIntoViewIfNeeded();
    await expect.poll(()=>shot.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.getByRole('link',{name:'從原作開始共創 ↗',exact:true})).toHaveAttribute('href','https://github.com/TED-H-com/hulansiao/fork');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for(const width of [390,1280])test(`My Network links to the designer and shows both roles at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  const response=await page.goto('/development/skills/my-network');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading',{name:/My Network 我的人脈/,level:1})).toBeVisible();
  await expect(page.locator('[data-skill-author]')).toContainText('Ted Huang');
  await page.locator('.public-skill-entry').getByRole('link',{name:/^開始用/}).click();
  const site=page.getByRole('link',{name:'前往作者網站 ↗',exact:true});
  await expect(site).toBeInViewport();
  await expect(site).toHaveAttribute('href','https://ted-h-com.github.io/my-network/?lang=zh-TW#designer');
  const notes=page.locator('#skill-usage-notes');
  await notes.locator('summary').first().click();
  await expect(notes).toContainText('星砂海圖共創協會');
  await expect(notes).toContainText('23 Moonoar St.');
  const shots=notes.locator('.sp-example-grid img');
  const order=['company','association','review','cards','my-card','print','export'];
  await expect(shots).toHaveCount(order.length);
  for(const [index,shot] of (await shots.all()).entries()){
    await expect(shot).toHaveAttribute('src','/art/skills/my-network/'+order[index]+'.webp');
    await shot.scrollIntoViewIfNeeded();
    await expect.poll(()=>shot.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
