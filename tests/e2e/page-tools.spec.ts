import {openChat,closeChat,openPageTools,openLoginMore,navigate} from './navigation.js';
import {test,expect} from './fixtures.js';

test('unrelated contextual help is absent on guest startup and readable on explicit member help',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const marker='重新填寫草稿不會立刻覆蓋原本確認的定位。';
  const scripts:Promise<boolean>[]=[];
  page.on('response',response=>{
    if(new URL(response.url()).pathname.endsWith('.js'))scripts.push(response.body().then(bytes=>bytes.includes(marker)));
  });
  await page.goto('/');
  const email=page.getByLabel('電子郵件',{exact:true});await expect(email).toBeVisible();await email.fill('maker@local.test');
  await openLoginMore(page);await page.waitForLoadState('networkidle');
  expect((await Promise.all(scripts)).some(Boolean)).toBe(false);
  await expect(email).toHaveValue('maker@local.test');
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.locator('.home-timeline')).toBeVisible();await navigate(page,'我的定位');
  await openPageTools(page);await page.getByRole('button',{name:'頁面說明',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'我的定位：頁面說明'})).toContainText(marker);
  await expect.poll(async()=> (await Promise.all(scripts)).some(Boolean)).toBe(true);
});
test('every workspace page exposes contextual tools, filtered issues and agent guidance',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text:string)=>{(window as typeof window&{copiedClaim?:string}).copiedClaim=text}}}));
  await page.goto('/');
  await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.getByRole('heading',{name:'動態',level:1})).toBeVisible({timeout:20000});
  await page.route('**/api/v1/me/github',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({configured:true,connected:true,github_user:{id:'123',login:'maker'}})}));
  await openPageTools(page); await page.getByRole('button',{name:'提出想法'}).click();
  const idea=page.getByRole('dialog',{name:'會員首頁：提出想法'});
  await expect(idea).toBeVisible();
  await expect(idea.getByRole('link',{name:/#14/})).toBeVisible();
  await expect(idea.getByRole('link',{name:/#13/})).toHaveCount(0);
  await idea.getByRole('button',{name:'回覆這則 Issue'}).click();
  await expect(idea.getByRole('textbox',{name:'設計認領留言'})).toBeVisible();
  await idea.getByRole('button',{name:'交給 Agent 送出'}).click();
  await expect(idea.getByRole('button',{name:'已複製 Agent 指令'})).toBeVisible();
  expect(await page.evaluate(()=>(window as typeof window&{copiedClaim?:string}).copiedClaim)).toContain('<!-- freedom-design-claim -->');
  await idea.getByRole('textbox',{name:'標題'}).fill('首頁想法');
  await idea.getByRole('textbox',{name:'想法與期待'}).fill('太短');
  const direct=idea.getByRole('button',{name:'用我的 GitHub 發布'});
  await expect(direct).toBeEnabled();
  await direct.click();
  await expect(idea.getByRole('alert')).toContainText('至少 3 字的標題與 10 字');
  await expect(direct).toBeEnabled();
  await idea.getByRole('textbox',{name:'想法與期待'}).fill('讓會員首頁的入口更清楚容易理解。');
  await idea.getByRole('button',{name:'關閉',exact:true}).click();
  await openPageTools(page);await page.getByRole('button',{name:'提出想法',exact:true}).click();
  await expect(idea.getByRole('textbox',{name:'標題'})).toHaveValue('首頁想法');
  await expect(idea.getByRole('textbox',{name:'想法與期待'})).toHaveValue('讓會員首頁的入口更清楚容易理解。');
  await expect(idea.locator('pre')).toContainText('<!-- freedom-page:home -->');
  await page.evaluate(()=>{(window as typeof window&{issuedGitHubUrl?:string}).open=(url)=>{(window as typeof window&{issuedGitHubUrl?:string}).issuedGitHubUrl=String(url);return null}});
  await idea.getByRole('button',{name:'到 GitHub 檢查並送出'}).click();
  const issueUrl=new URL(await page.evaluate(()=>(window as typeof window&{issuedGitHubUrl?:string}).issuedGitHubUrl??''));
  expect(issueUrl.origin).toBe('https://github.com');
  expect(issueUrl.searchParams.get('body')).toContain('<!-- freedom-page:home -->');
  await page.screenshot({path:'test-results/page-tools-idea-desktop.png'});
  await idea.getByRole('button',{name:'關閉'}).click();
  await navigate(page,'我的定位');
  await openPageTools(page); await page.getByRole('button',{name:'頁面說明'}).click();
  const help=page.getByRole('dialog',{name:'我的定位：頁面說明'});
  await expect(help.getByText('「我的定位」顯示你最後確認的方向與合作偏好')).toBeVisible();
  await expect(help.getByText('重新填寫草稿不會立刻覆蓋原本確認的定位。')).toBeVisible();
  await expect(help.locator('pre')).toContainText('常見問題');
  await help.getByRole('button',{name:'關閉'}).click();
  await openPageTools(page); await page.getByRole('button',{name:'參與編修'}).click();
  const edit=page.getByRole('dialog',{name:'我的定位：參與編修'});
  await expect(edit).toContainText('Fork 平台 Repo');
  await expect(edit.locator('pre')).toContainText('page:positioning');
  await expect(edit.locator('pre')).toContainText('<!-- freedom-page:positioning -->');
  await expect(edit.locator('ol')).toContainText('<!-- freedom-page:positioning -->');
  for(const [width,height] of [[390,844],[820,1100],[1280,720]] as const){
    await page.setViewportSize({width,height});
    expect(await edit.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  }
  await edit.getByRole('button',{name:'關閉'}).click();
  await expect(page.locator('.game-console')).toHaveCount(0);
  await page.screenshot({path:'test-results/page-tools-desktop.png'});
});

test('phone keeps world chat in an in-page drawer and admin docks headless',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.getByRole('heading',{name:'動態',level:1})).toBeVisible();
  await openPageTools(page); await expect(page.getByRole('button',{name:'提出想法'})).toBeVisible(); await page.locator('.page-tools-menu > summary').click();
  await openChat(page);
  await expect(page.getByRole('button',{name:'在獨立視窗開啟訊息控制台'})).toBeHidden();
  await page.getByRole('tab',{name:/^世界聊天/}).click();
  const world=page.getByRole('button',{name:'世界聊天',exact:true});if(await world.isVisible())await world.click();
  await expect(page.getByRole('textbox',{name:'世界聊天訊息'})).toBeVisible();
  await page.screenshot({path:'test-results/page-tools-mobile-chat.png'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await closeChat(page);
  await openPageTools(page); await page.getByRole('button',{name:'提出想法'}).click();
  await page.screenshot({path:'test-results/page-tools-idea-mobile.png'});
  await page.getByRole('dialog',{name:'會員首頁：提出想法'}).getByRole('button',{name:'關閉'}).click();
  await page.goto('/admin');
  await expect(page.locator('.game-console')).toHaveCount(0);
  await expect(page.locator('.page-tools-menu')).toHaveCount(1);
  await openPageTools(page);
  await expect(page.getByRole('button',{name:'提出想法'})).toBeVisible();
  await page.getByRole('button',{name:'提出想法'}).click();
  const adminIdea=page.getByRole('dialog',{name:'平台管理：提出想法'});
  await expect(adminIdea).toBeVisible();
  await adminIdea.getByRole('button',{name:'關閉',exact:true}).click();
  await expect(page.locator('.page-tools-menu > summary')).toBeFocused();
  await expect(page.locator('.page-tools-menu')).toHaveJSProperty('open',false);
  await page.setViewportSize({width:1280,height:900});
  await page.goto('/admin?game-console=popout');
  await expect(page.locator('.game-console.is-popout')).toBeVisible();
});

test('unlinked member gets GitHub guidance and screenshot handoff',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  // A stale activity notice can coexist with the screenshot handoff status.
  await page.route('**/api/v1/pages/github-activity?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({items:[],checked_at:'2026-10-10T00:00:00Z',truncated:false,stale:true})}));
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text:string)=>{(window as typeof window&{copiedInstruction?:string}).copiedInstruction=text}}}));
  await page.route('**/api/v1/me/github',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({configured:true,connected:false})}));
  await page.goto('/');
  await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.getByRole('heading',{name:'動態',level:1})).toBeVisible({timeout:20000});
  await openPageTools(page); await page.getByRole('button',{name:'提出想法'}).click();
  const idea=page.getByRole('dialog',{name:'會員首頁：提出想法'});
  await expect(idea.getByRole('status')).toHaveText('目前顯示上次同步的資料，請稍後重新同步。');
  await expect(idea.getByText('站內發布前，先連結 GitHub')).toBeVisible();
  await idea.getByRole('button',{name:'交給聊天 AI'}).click();
  await expect(idea.getByRole('button',{name:'已複製',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>(window as typeof window&{copiedInstruction?:string}).copiedInstruction)).toContain('GitHub');
  await idea.getByRole('textbox',{name:'標題'}).fill('首頁截圖建議');
  await idea.getByRole('textbox',{name:'想法與期待'}).fill('希望首頁的入口更容易閱讀，截圖標示了目前的問題。');
  await idea.getByLabel('截圖（選填）').setInputFiles({name:'example.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64')});
  await expect(idea.getByRole('img',{name:'待附上的 Issue 截圖預覽'})).toBeVisible();
  await idea.getByRole('button',{name:'關閉',exact:true}).click();
  await openPageTools(page);await page.getByRole('button',{name:'提出想法',exact:true}).click();
  await expect(idea.getByText('example.png',{exact:true})).toBeVisible();
  await expect(idea.getByRole('textbox',{name:'標題'})).toHaveValue('首頁截圖建議');
  await expect(idea.getByRole('button',{name:'用我的 GitHub 發布'})).toHaveCount(0);
  await page.evaluate(()=>{(window as typeof window&{issuedGitHubUrl?:string}).open=(url)=>{(window as typeof window&{issuedGitHubUrl?:string}).issuedGitHubUrl=String(url);return null}});
  await idea.getByRole('button',{name:'到 GitHub 貼上截圖並送出'}).click();
  expect(await page.evaluate(()=>(window as typeof window&{issuedGitHubUrl?:string}).issuedGitHubUrl)).toContain('/issues/new?');
  await expect(idea.locator('form').getByRole('status')).toContainText('再次貼上截圖');
  await page.screenshot({path:'test-results/page-tools-screenshot-mobile.png'});
  await idea.getByRole('button',{name:'移除截圖'}).click();
  await expect(idea.getByRole('button',{name:'到 GitHub 檢查並送出'})).toBeVisible();
});

test('page tools load on demand, ignore cancelled or older opens, and recover a failed chunk by reloading',async({page})=>{
  const chunk=/\/assets\/Dialog-[^/]+\.js(?:\?.*)?$/;
  let mode:'hold'|'fail'|'pass'='hold',requests=0,release=()=>{};
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route(chunk,async route=>{
    requests++;const responseMode=mode;
    if(responseMode==='hold')await new Promise<void>(resolve=>{release=resolve});
    if(responseMode==='fail')await route.abort('failed');else await route.continue();
  });
  const chooseHelp=async()=>{await openPageTools(page);await page.getByRole('button',{name:'頁面說明',exact:true}).click()};
  const settle=async()=>{const response=page.waitForResponse(chunk);release();await (await response).finished();await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve())))};
  try{
    await page.goto('/');await openLoginMore(page);await openPageTools(page);expect(requests).toBe(0);
    await chooseHelp();await expect(page.getByRole('status').filter({hasText:'正在開啟頁面說明'})).toBeVisible();
    await expect.poll(()=>requests).toBe(1);
    await page.keyboard.press('Escape');await expect(page.locator('.page-tools-menu > summary')).toBeFocused();
    await chooseHelp();await page.locator('.page-tools-menu > summary').click();
    await expect(page.getByRole('button',{name:'關閉頁面工具',exact:true})).toHaveCount(0);
    await chooseHelp();const email=page.getByLabel('電子郵件',{exact:true});await email.click();
    await expect(page.getByRole('button',{name:'關閉頁面工具',exact:true})).toHaveCount(0);await expect(email).toBeFocused();
    await settle();await expect(page.locator('.page-tools-dialog')).toHaveCount(0);
    await chooseHelp();await expect(page.getByRole('dialog',{name:'註冊與登入：頁面說明'})).toBeVisible();
    expect(requests).toBe(1);

    await page.reload();await openLoginMore(page);await chooseHelp();await expect.poll(()=>requests).toBe(2);
    await page.evaluate(()=>{window.location.hash='tester-map'});
    await expect(page.getByRole('heading',{name:'測試員地圖',level:1})).toBeVisible();
    await settle();await expect(page.locator('.page-tools-dialog')).toHaveCount(0);
    const currentHelp=page.getByRole('button',{name:'頁面說明',exact:true});await currentHelp.click();
    const currentDialog=page.getByRole('dialog',{name:'測試員地圖：頁面說明'});await expect(currentDialog).toBeVisible();
    await currentDialog.getByRole('button',{name:'關閉',exact:true}).click();await expect(currentHelp).toBeFocused();
    // Cold noncompact opening must restore the initiating tool, not a later focused control.
    await page.reload();await expect(currentHelp).toBeVisible();await currentHelp.click();
    await expect(page.getByRole('status').filter({hasText:'正在開啟頁面說明'})).toBeVisible();
    await expect.poll(()=>requests).toBe(3);
    const otherTool=page.getByRole('button',{name:'參與編修',exact:true});await otherTool.focus();
    await expect(otherTool).toBeFocused();await settle();await expect(currentDialog).toBeVisible();
    await currentDialog.getByRole('button',{name:'關閉',exact:true}).click();await expect(currentHelp).toBeFocused();

    mode='fail';await page.goto('/');await openLoginMore(page);await chooseHelp();
    await expect(page.getByRole('alert')).toContainText('頁面工具暫時無法載入');
    await page.getByRole('button',{name:'關閉頁面工具',exact:true}).click();await expect(page.locator('.page-tools-menu > summary')).toBeFocused();
    await chooseHelp();await expect(page.getByRole('alert')).toContainText('頁面工具暫時無法載入');
    mode='pass';await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:'重新載入頁面',exact:true}).click()]);
    await openLoginMore(page);await expect(page.locator('.page-tools')).toBeVisible();await expect(page.locator('.page-tools-dialog')).toHaveCount(0);
    await chooseHelp();await expect(page.getByRole('dialog',{name:'註冊與登入：頁面說明'})).toBeVisible();
    expect(errors).toEqual([]);
  }finally{mode='pass';release();await page.unrouteAll({behavior:'wait'})}
});

test('page tools keep the full development guide out of the signed-out startup until explicitly opened',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const marker='驗證過期資料取消、人工接管與不可信留言隔離。';
  const scripts:Promise<{path:string;bytes:number;hasGuide:boolean}>[]=[];
  page.on('response',response=>{
    const path=new URL(response.url()).pathname;
    if(response.ok()&&path.startsWith('/assets/')&&path.endsWith('.js'))scripts.push(response.body().then(body=>({path,bytes:body.length,hasGuide:body.toString().includes(marker)})));
  });
  await page.goto('/');
  const email=page.getByLabel('電子郵件',{exact:true});
  await expect(email).toBeVisible();await email.fill('preview-reader@example.test');
  await page.waitForLoadState('networkidle');
  await openLoginMore(page);await openPageTools(page);
  const before=await Promise.all(scripts);
  console.log('PAGE_TOOLS_STARTUP',JSON.stringify(before));
  expect(before.some(asset=>asset.hasGuide)).toBe(false);
  await page.getByRole('button',{name:'頁面說明',exact:true}).click();
  const help=page.getByRole('dialog',{name:'註冊與登入：頁面說明'});
  await expect(help).toBeVisible();await expect(help.locator('pre')).toContainText('常見問題');
  expect((await Promise.all(scripts)).some(asset=>asset.hasGuide)).toBe(true);
  await help.getByRole('button',{name:'關閉',exact:true}).click();
  await expect(email).toHaveValue('preview-reader@example.test');
});
