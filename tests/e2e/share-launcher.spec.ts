import {randomUUID} from 'node:crypto';
import {test,expect,type Page,type Request} from './fixtures.js';
import {person,login as loginMember,open,post,launchStore,storeArea} from './hosted-store-fixture.js';

// The 動態 feed records a read for any post that stays half visible for a second
// (SocialInteractions.tsx), and posts made by earlier specs can be on screen here.
// A read is not content, so the no-publication checks skip that one request and nothing else.
const isFeedReadPath=(pathname:string)=>/^\/api\/v1\/social-posts\/[^/]+\/read$/.test(pathname);
const contentWrite=(request:Request)=>request.method()==='POST'&&!isFeedReadPath(new URL(request.url()).pathname);

test('the no-publication checks skip the feed read receipt and nothing else',()=>{
  expect(isFeedReadPath('/api/v1/social-posts/post-id/read')).toBe(true);
  for(const pathname of ['/api/v1/social-posts','/api/v1/social-posts/notes','/api/v1/social-posts/post-id/edit','/api/v1/social-posts/post-id/comments','/api/v1/social-posts/post-id/like','/api/v1/social-posts/post-id/public-sharing','/api/v1/social-posts/post-id/read/extra','/api/v1/me/notifications/notice-id/read'])expect(isFeedReadPath(pathname)).toBe(false);
});

async function login(page:Page){
  await page.goto('/');await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');const authResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/auth/login' && response.request().method() === 'POST', {timeout: 25_000});
  await page.getByRole('button',{name:'登入',exact:true}).click();
  expect((await authResponse).status()).toBe(200);
  await expect(page.getByRole('heading',{name:'動態',level:1,exact:true})).toBeVisible();
}
async function choose(page:Page,label:string){
  await page.getByRole('button',{name:'分享或提交',exact:true}).click();
  const box=page.getByRole('dialog',{name:'分享',exact:true});
  if(label==='分享開源資源'){await box.getByRole('button',{name:'更多',exact:true}).click();await box.getByRole('button',{name:'開源投稿',exact:true}).click();return;}
  if(label==='分享作品'){await box.getByRole('button',{name:'更多',exact:true}).click();await box.getByRole('link',{name:'作品',exact:true}).click();return;}
  const choices:Record<string,string>={'發文':'貼文','刊登商品':'更多'};
  await box.getByRole('button',{name:choices[label]??label,exact:true}).click();
}

for(const width of [1280,320])test(`one visible entry opens actual post, work, resource and product controls without automatic publication (${width}px)`,async({page})=>{
  await page.setViewportSize({width,height:844});await login(page);
  const writes:string[]=[];page.on('request',request=>{if(contentWrite(request))writes.push(new URL(request.url()).pathname);});
  const title=`入口分享作品 ${width}`;
  await choose(page,'分享作品');await page.getByRole('button',{name:'發布作品',exact:true}).click();await expect(page.getByLabel('作品標題',{exact:true})).toBeFocused();
  expect(writes).toEqual([]);
  await expect(page.locator('.work-sharing-form input[required],.work-sharing-form textarea[required]')).toHaveCount(2);
  await expect(page.getByLabel('成果引用（例如 artifact:template-v1）')).toBeHidden();
  await page.getByLabel('作品標題',{exact:true}).fill(title);
  await page.getByLabel('一句話介紹',{exact:true}).fill('這是透過分享入口提交的合成作品。');
  await page.getByLabel('我同意以社群可見方式分享這件作品').check();
  await page.getByRole('button',{name:'發布作品',exact:true}).click();
  await expect(page.getByRole('region',{name:'作品發布成功'})).toBeFocused();expect(writes).toEqual(['/api/v1/showcases']);
  await choose(page,'發文');const composer=page.getByRole('dialog',{name:'分享',exact:true});
  await expect(composer.getByLabel('內容',{exact:true})).toBeFocused();
  await composer.getByLabel('內容',{exact:true}).fill('還沒要發布，先保留這份原稿。');
  await composer.getByRole('button',{name:'關閉',exact:true}).click();await choose(page,'發文');
  await expect(composer.getByLabel('內容',{exact:true})).toHaveValue('還沒要發布，先保留這份原稿。');
  await composer.getByRole('button',{name:'關閉',exact:true}).click();
  await choose(page,'分享開源資源');await expect(page.getByLabel('GitHub 專案網址',{exact:true})).toBeFocused();
  await choose(page,'刊登商品');await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'上傳商品',exact:true}).click();
  await expect(page.getByLabel('上傳成果檔',{exact:true})).toBeFocused();
  await choose(page,'刊登商品');await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'準備商品',exact:true}).click();
  await expect(page.getByRole('button',{name:'下載開店包',exact:true})).toBeFocused();
  expect(writes).toEqual(['/api/v1/showcases']);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('share opens with at most one textarea focus call and restores focus and the draft',async({page})=>{
  await login(page);
  const calls=await page.evaluateHandle(()=>{
    let count=0;
    const focus=HTMLTextAreaElement.prototype.focus;
    HTMLTextAreaElement.prototype.focus=function(options){
      if(this.closest('dialog.share-box'))count++;
      focus.call(this,options);
    };
    return ()=>count;
  });
  const trigger=page.getByRole('button',{name:'分享或提交',exact:true});
  const dialog=page.getByRole('dialog',{name:'分享',exact:true});
  const input=dialog.getByLabel('貼上連結',{exact:true});
  await trigger.click();
  await expect(input).toBeFocused();
  expect(await calls.evaluate(read=>read())).toBeLessThanOrEqual(1);
  await expect(input).toHaveJSProperty('autofocus',true);
  await trigger.evaluate(button=>button.focus());
  await expect(input).toBeFocused();
  await input.fill('草稿');
  const more=dialog.getByRole('button',{name:'更多',exact:true});
  await more.click();
  await more.click();
  await expect(input).toBeFocused();
  await dialog.getByRole('button',{name:'活動',exact:true}).click();
  await expect(dialog.getByLabel('活動連結（選填）')).toBeFocused();
  await dialog.getByRole('button',{name:'網址',exact:true}).click();
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('草稿');
});

test('320px share choices fit all themes, back and Escape return keyboard focus',async({page})=>{
  await page.setViewportSize({width:320,height:640});await login(page);
  for(const theme of ['light','rpg','versefolk']){
    await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);
    const trigger=page.getByRole('button',{name:'分享或提交',exact:true});await trigger.click();
    const dialog=page.getByRole('dialog',{name:'分享',exact:true});
    expect(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
    for(const name of ['網址','貼文','活動','更多'])expect((await dialog.getByRole('button',{name,exact:true}).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.screenshot({path:`test-results/share-launcher-${theme}-320.png`});
    await dialog.getByRole('button',{name:'更多',exact:true}).click();
    await page.getByRole('button',{name:'更多',exact:true}).click();await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');await expect(dialog).not.toBeVisible();await expect(trigger).toBeFocused();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
});

test('launchpad on lists the in-site store and supply catalog before the product-result uploads',async({page})=>{
  await login(page);
  await page.evaluate(()=>{document.documentElement.dataset.theme='dark';document.documentElement.dataset.experienceProfile='dark';window.dispatchEvent(new Event('freedom-theme-changed'));});
  for(const [width,height] of [[390,844],[1440,900]] as const){
    await page.setViewportSize({width,height});
    await page.getByRole('button',{name:'分享或提交',exact:true}).click();
    await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'更多',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'分享',exact:true});
    const labels=await dialog.locator('.share-options > button').evaluateAll(nodes=>nodes.map(node=>(node.querySelector('strong')?.textContent??node.textContent??'').trim()));
    const linkLabels=await dialog.locator('.share-options > a').evaluateAll(nodes=>nodes.map(node=>(node.textContent??'').trim()));
    expect(labels.slice(0,4)).toEqual(['刊登商品','供貨','上傳商品','準備商品']);
    await expect(dialog.getByRole('button',{name:'活動',exact:true})).toBeVisible();
    expect(linkLabels).toContain('服務');
    for(const kind of ['開源投稿','找人合作','共創邀請'])expect(labels).toContain(kind);expect(labels).not.toContain('我的內容');
    expect(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
    for(const name of ['刊登商品','供貨','上傳商品','準備商品'])expect((await dialog.getByRole('button',{name,exact:true}).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.mouse.move(0,0);
    await dialog.screenshot({path:`test-results/share-product-dialog-dark-${width}.png`});
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
  }
});

test('在站內商店刊登 opens the existing stores page',async({page})=>{
  await login(page);
  await page.getByRole('button',{name:'分享或提交',exact:true}).click();
  await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'刊登商品',exact:true}).click();
  await expect(page).toHaveURL(/#guilds\/guild_commerce_sales\/tools\/store$/);
  await expect(page.getByRole('heading',{name:'商店',level:1,exact:true})).toBeVisible();
  await expect(page.locator('[data-share-entry="stores"]')).toBeVisible();
  await expect(page.locator('[data-share-entry="stores"]')).toBeFocused();
  await expect(page.locator('.share-entry-status')).toHaveCount(0);
});

test('供貨給其他店家 opens the existing supply catalog',async({page})=>{
  await login(page);
  await page.getByRole('button',{name:'分享或提交',exact:true}).click();
  await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'供貨',exact:true}).click();
  await expect(page).toHaveURL(/#guilds\/guild_product_quality_supply\/tools\/catalog$/);
  await expect(page.getByRole('heading',{name:'供貨商品庫',level:1,exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'我的供貨商品庫',level:2,exact:true})).toBeVisible();
  await expect(page.locator('[data-share-entry="supply"]')).toBeFocused();
  await expect(page.locator('.share-entry-status')).toHaveCount(0);
});

test('launchpad off keeps only the two product-result options',async({page})=>{
  await page.route(url=>new URL(url).pathname==='/api/v1/site/flags',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),guild_launchpad_enabled:false}});
  });
  await login(page);
  await page.getByRole('button',{name:'分享或提交',exact:true}).click();
  await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'更多',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'分享',exact:true});
  const labels=await dialog.locator('.share-options > button').evaluateAll(nodes=>nodes.map(node=>(node.querySelector('strong')?.textContent??node.textContent??'').trim()));
  expect(labels.slice(0,2)).toEqual(['上傳商品','準備商品']);
  expect(labels).not.toContain('刊登商品');
  expect(labels).not.toContain('供貨');
  await dialog.getByRole('button',{name:'上傳商品',exact:true}).click();
  await expect(page.getByLabel('上傳成果檔',{exact:true})).toBeFocused();
  await page.getByRole('button',{name:'分享或提交',exact:true}).click();
  await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'準備商品',exact:true}).click();
  await expect(page.getByRole('button',{name:'下載開店包',exact:true})).toBeFocused();
});

test('a store detail load error still focuses the same-tab share list',async({page})=>{
  await login(page);
  const tenantId='11111111-1111-4111-8111-111111111111';
  const instanceId='22222222-2222-4222-8222-222222222222';
  await page.route(url=>new URL(url).pathname===`/api/v1/tenants/${tenantId}/storefronts/${instanceId}`,route=>route.request().method()==='GET'?route.fulfill({status:500,contentType:'application/json',body:'{}'}):route.fallback());
  async function openDetail(){
    await page.evaluate(hash=>{window.location.hash=hash;},`#stores/${tenantId}/${instanceId}`);
    await expect(page.getByRole('alert').filter({hasText:'服務暫時無法回應'})).toBeVisible();
  }
  async function chooseProduct(label:string){
    await page.getByRole('button',{name:'分享或提交',exact:true}).click();
    await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'更多',exact:true}).click();
    await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:label,exact:true}).click();
  }
  await openDetail();
  await chooseProduct('供貨');
  await expect(page).toHaveURL(/#guilds\/guild_product_quality_supply\/tools\/catalog$/);
  await expect(page.locator('[data-share-entry="supply"]')).toBeFocused();
  await expect(page.getByRole('status').filter({hasText:'分享入口暫時無法載入'})).toHaveCount(0);
  await openDetail();
  await chooseProduct('刊登商品');
  await expect(page).toHaveURL(/#guilds\/guild_commerce_sales\/tools\/store$/);
  await expect(page.locator('[data-share-entry="stores"]')).toBeFocused();
  await expect(page.getByRole('status').filter({hasText:'分享入口暫時無法載入'})).toHaveCount(0);
});

test('a refused leave from an unpublished store does not settle the supply share entry',async({page,e2eAuthPool})=>{
  const member=await person(e2eAuthPool);
  await loginMember(page,member.email);
  const ready=await launchStore(page,'未發布分享工作室');
  const slug=`draft${randomUUID().replaceAll('-','').slice(0,12)}`;
  await post(page,ready.root+'/setup',{name:'原商店名稱',description:'',slug,currency:'TWD'},201);
  await open(page,ready.hash);
  await storeArea(page,'商店資料');
  const settings=page.getByRole('form',{name:'商店資料',exact:true});
  const name=settings.getByLabel('商店名稱',{exact:true});
  await name.fill('留下未發布草稿');
  const editorHash=new URL(page.url()).hash;
  async function chooseSupply(){
    await page.getByRole('button',{name:'分享或提交',exact:true}).click();
    await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'更多',exact:true}).click();
    await page.getByRole('dialog',{name:'分享',exact:true}).getByRole('button',{name:'供貨',exact:true}).click();
  }
  page.once('dialog',d=>d.dismiss());
  await chooseSupply();
  // Settle runs after paint. Wait out that turn so a false notice cannot be missed.
  await page.waitForTimeout(400);
  expect(new URL(page.url()).hash).toBe(editorHash);
  await expect(page.getByText('分享入口暫時無法載入',{exact:false})).toHaveCount(0);
  await expect(page.getByText('正在開啟供貨給其他店家',{exact:false})).toHaveCount(0);
  await expect(name).toHaveValue('留下未發布草稿');
  page.once('dialog',d=>d.accept());
  await chooseSupply();
  await expect(page).toHaveURL(/#guilds\/guild_product_quality_supply\/tools\/catalog$/);
  await expect(page.locator('[data-share-entry="supply"]')).toBeFocused();
});

test('an unavailable share page reports failure, keeps retry and does not create content',async({page})=>{
  await login(page);let unavailable=true;
  await page.route(/\/api\/v1\/showcases(?:\?.*)?$/,route=>unavailable?route.fulfill({status:503,json:{code:'synthetic_unavailable'}}):route.fallback());
  async function chooseCollaborate(){
    await page.getByRole('button',{name:'分享或提交',exact:true}).click();
    const box=page.getByRole('dialog',{name:'分享',exact:true});
    await box.getByRole('button',{name:'更多',exact:true}).click();
    await box.getByRole('button',{name:'找人合作',exact:true}).click();
  }
  await chooseCollaborate();await expect(page.getByRole('status').filter({hasText:'分享入口暫時無法載入'})).toBeVisible();
  await expect(page.getByRole('button',{name:'重新載入',exact:true})).toBeEnabled();
  unavailable=false;await page.getByRole('button',{name:'重新載入',exact:true}).click();
  await expect(page.getByRole('button',{name:'發布作品',exact:true})).toBeVisible();
  await expect(page.getByRole('status').filter({hasText:'分享入口暫時無法載入'})).toHaveCount(0);
  await chooseCollaborate();
  await expect(page.locator('[data-share-entry="collaboration"]')).toBeFocused();
  await page.getByRole('button',{name:'發布作品',exact:true}).click();
  await expect(page.getByLabel('作品標題',{exact:true})).toBeFocused();
});

 test('expanded share kinds reach events, services, collaboration, cocreation and drafts without publication',async({page})=>{
  await login(page);
  const writes:string[]=[];page.on('request',request=>{if(contentWrite(request))writes.push(new URL(request.url()).pathname);});
  // 活動 stays in the share box: it opens the three-field event form instead of leaving.
  await choose(page,'刊登商品');
  const box=page.getByRole('dialog',{name:'分享',exact:true});
  await box.getByRole('button',{name:'活動',exact:true}).click();
  for(const field of ['名稱','時間','地點'])await expect(box.getByLabel(field,{exact:true})).toBeVisible();
  const start=box.getByLabel('時間',{exact:true});
  const deviceTime=await page.evaluate(()=>{
    const instant=new Date('2028-01-01T16:00Z');
    return new Date(instant.getTime()-instant.getTimezoneOffset()*60_000).toISOString().slice(0,16);
  });
  await start.fill(deviceTime);
  await expect(box.getByText('顯示為：台灣時間 2028/01/02 00:00',{exact:true})).toBeVisible();
  await start.fill('');
  await expect(box.getByText(/^顯示為：/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
  for(const [label,hash] of [
   ['服務','#explore/services'],['找人合作','#explore/works'],
   ['共創邀請','#guilds/guild_ai_vibe/tools/cocreation'],
  ]){
   await choose(page,'刊登商品');
   const dlg=page.getByRole('dialog',{name:'分享',exact:true});
   await (label==='服務'?dlg.getByRole('link',{name:label,exact:true}):dlg.getByRole('button',{name:label,exact:true})).click();
   await expect.poll(()=>new URL(page.url()).hash).toBe(hash);
   await expect(page.getByRole('dialog',{name:'分享',exact:true})).toBeHidden();
  }
  expect(writes).toEqual([]);
 });
