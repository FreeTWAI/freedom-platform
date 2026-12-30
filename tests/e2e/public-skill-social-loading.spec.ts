import {test} from './discovery-fixture.js';
import {expect,type Page,type Response} from './fixtures.js';
import {DEMO_PASSWORD,DEMO_USERS} from '../../packages/testing/seed.js';

const path='/development/skills/social-post';
const original='https://github.com/Hao0321/claude-skill-social-post';
const social=(page:Page)=>page.locator('[data-skill-social="social-post"]');
const guestChunk=(url:string)=>/\/assets\/skill-social-guest-[^/]+\.js$/.test(new URL(url).pathname);
async function entryReady(page:Page){
  // Importing the same module awaits its existing evaluation; it does not run it twice.
  await page.evaluate(async href=>{await import(href);await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));},'/assets/skill-social.js');
}
const metrics={book_id:'social-post',repository_url:original,stargazers_count:127,forks_count:18,open_issues_count:4,subscribers_count:6,pushed_at:'2026-09-20T10:00:00Z',language:'TypeScript',archived:false,checked_at:'2026-09-23T10:00:00Z',stale:false,error:null};
async function signInReader(page:Page,baseURL:string){
  const login=await page.request.post('/api/v1/auth/login',{headers:{Origin:baseURL},data:{email:DEMO_USERS[0].email,password:DEMO_PASSWORD}});
  expect(login.status()).toBe(200);
  await page.route('**/api/v1/me/github',route=>route.fulfill({json:{configured:true,connected:true,github_user:{id:'reader',login:'reader'}}}));
  await page.route('**/api/v1/me/github/books/social-post/star',route=>route.fulfill({json:{book_id:'social-post',connected:true,starred:false,confirmed:true}}));
}

test.describe('public book enhancement budget',()=>{
  test.use({discoveryOn:true});
  test('one session read per document, small guest scripts and full member controls',async({page,baseURL})=>{
    const scripts:string[]=[],sessions:string[]=[],sizes:Promise<number>[]=[];
    page.on('request',request=>{
      const url=new URL(request.url()).pathname;
      if(request.resourceType()==='script')scripts.push(url);
      if(/^\/api\/v1\/session(?:\/optional)?$/.test(url))sessions.push(url);
    });
    function measure(response:Response){
      if(response.request().resourceType()==='script')sizes.push(response.body().then(body=>body.length));
    }
    page.on('response',measure);
    await page.route('**/api/v1/github/books/social-post/metrics',route=>route.fulfill({json:metrics}));
    await page.goto(path);
    await expect(social(page).locator('.github-star-count')).toHaveText('127');
    await page.waitForLoadState('networkidle');
    page.off('response',measure);
    const bytes=(await Promise.all(sizes)).reduce((sum,n)=>sum+n,0);
    expect(bytes,scripts.join(' ')).toBeLessThanOrEqual(25_000);
    expect(scripts.sort()).toEqual([
      expect.stringMatching(/^\/assets\/preload-helper-[^/]+\.js$/),
      expect.stringMatching(/^\/assets\/skill-social-guest-[^/]+\.js$/),
      '/assets/skill-social.js','/development-share.js','/public-revalidation.js','/skill-acquisition.js',
    ]);
    expect(sessions).toEqual(['/api/v1/session/optional']);

    await signInReader(page,baseURL!);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect(page.locator('[data-skill-library]')).toBeVisible();
    scripts.length=sessions.length=0;
    await page.reload();
    await expect(social(page).getByRole('button',{name:'加星',exact:true})).toBeEnabled();
    await expect(page.locator('[data-skill-library]')).toBeVisible();
    expect(scripts).toContainEqual(expect.stringMatching(/\/skill-social-widget-[^/]+\.js$/));
    expect(sessions).toEqual(['/api/v1/session/optional']);
    await page.context().clearCookies();
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect(page.locator('[data-skill-login]')).toBeVisible();
  });
});

test('guest metrics retry updates the links in place and keeps details open',async({page})=>{
  let calls=0,release!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/v1/github/books/social-post/metrics',async route=>{
    if(++calls===1){await pending;await route.fulfill({status:503});}
    else await route.fulfill({json:metrics});
  });
  await page.goto(path);
  const block=social(page),retry=block.getByRole('button',{name:'重讀數據'});
  try{
    await block.getByText('更多',{exact:true}).click();
    await expect(block).toContainText('正在讀取 GitHub 數據…');
    await expect(block.locator('.github-book-metrics dd')).toHaveText(['—','—','—']);
  }finally{release();}
  await expect(retry).toBeEnabled();
  await expect(block).toContainText('GitHub 數據暫時無法讀取');
  await retry.click();
  await expect(block.locator('.github-star-count,.github-fork-count')).toHaveText(['127','18']);
  await expect(block.locator('.github-watch-link')).toBeVisible();
  await expect(block.locator('.github-watch-link')).toHaveText('6');
  await expect(retry).toHaveCount(0);
  expect(calls).toBe(2);
});

for(const width of [390,1280])test(`first-viewport GitHub controls enhance without scrolling or writing (${width}px)`,async({page})=>{
  await page.setViewportSize({width,height:844});const chunks:string[]=[],writes:string[]=[];
  page.on('request',request=>{if(guestChunk(request.url()))chunks.push(request.url());if(request.method()==='POST')writes.push(request.url());});
  await page.route('**/api/v1/github/books/social-post/metrics',route=>route.fulfill({json:metrics}));
  await page.goto(path);await entryReady(page);
  await expect(social(page)).toBeInViewport();
  await expect(social(page).locator('[data-github-book="social-post"]')).toBeVisible();
  await expect(social(page).getByRole('link',{name:'前往 GitHub 加星 ↗',exact:true})).toHaveAttribute('href',original);
  await expect(social(page).getByRole('link',{name:'複製專案 ↗',exact:true})).toHaveAttribute('href',original+'/fork');
  await expect(page.locator('.public-skill-entry [data-share-launch]')).toBeInViewport();
  await expect(page.locator('[data-skill-author]')).toBeInViewport();
  expect(chunks).toHaveLength(1);expect(writes).toEqual([]);
});

for(const width of [390,1280])test(`an offscreen GitHub section still defers its bundle until it approaches (${width}px)`,async({page})=>{
  await page.setViewportSize({width,height:844});const chunks:string[]=[],writes:string[]=[];
  page.on('request',request=>{if(guestChunk(request.url()))chunks.push(request.url());if(request.method()==='POST')writes.push(request.url());});
  // Exercise the observer's offscreen case while keeping the real SSR and entry script.
  // The product places the enhanced controls in the hero; this test-only layout moves them away.
  await page.route('**/development.css',async route=>{
    const response=await route.fetch();const css=await response.text();
    await route.fulfill({response,body:css+'\n[data-skill-social]{margin-top:1600px!important}'});
  });
  await page.route('**/api/v1/github/books/social-post/metrics',route=>route.fulfill({json:metrics}));
  await page.goto(path);await entryReady(page);
  await expect(page.getByRole('heading',{name:'Hao 社群貼文技能書',exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'免費加入，探索更多資源',exact:true})).toHaveAttribute('href',/skill_acquisition=1/);
  await expect(social(page)).not.toBeInViewport();
  expect(chunks).toEqual([]);
  await expect(social(page).locator('[data-github-book]')).toHaveCount(0);
  const fallback=social(page).getByRole('link',{name:'到 GitHub 加星 ↗',exact:true});await expect(fallback).toHaveAttribute('href',original);
  await page.locator('#skill-usage-notes > summary').click();
  await expect(page.getByRole('link',{name:'從原作開始共創 ↗',exact:true})).toHaveAttribute('href',original+'/fork');
  await social(page).scrollIntoViewIfNeeded();await expect(social(page).locator('[data-github-book="social-post"]')).toBeVisible();
  expect(chunks).toHaveLength(1);await expect(social(page).getByRole('link',{name:'前往 GitHub 加星 ↗',exact:true})).toHaveAttribute('href',original);
  await expect(social(page).getByRole('link',{name:'複製專案 ↗',exact:true})).toHaveAttribute('href',original+'/fork');
  await page.evaluate(()=>scrollTo(0,0));await social(page).scrollIntoViewIfNeeded();expect(chunks).toHaveLength(1);expect(writes).toEqual([]);
});

test('a failed enhancement chunk preserves reading, signup and native first-viewport links',async({page})=>{
  let attempts=0;await page.route(url=>guestChunk(url.href),route=>{attempts++;return route.abort();});await page.goto(path);await entryReady(page);
  await expect.poll(()=>attempts).toBe(1);
  await expect(social(page)).toBeInViewport();
  await expect(social(page).getByRole('link',{name:'到 GitHub 加星 ↗',exact:true})).toHaveAttribute('href',original);
  await page.locator('#skill-usage-notes > summary').click();
  await expect(page.getByRole('link',{name:'從原作開始共創 ↗',exact:true})).toHaveAttribute('href',original+'/fork');
  await expect(page.locator('.public-skill-entry [data-share-launch]')).toHaveAttribute('href','#share-title');
  await expect(social(page).locator('[data-github-book]')).toHaveCount(0);
  await page.getByRole('link',{name:'免費加入，探索更多資源',exact:true}).click();
  await expect(page.getByRole('heading',{name:'加入自由工坊',exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'返回技能書繼續閱讀',exact:true})).toHaveAttribute('href',path+'#skill-use-title');
});

test('a member still explicitly Stars and unstars after the public widget loads',async({page})=>{
  let starred=false;const writes:{starred:boolean;confirmed:boolean}[]=[];
  await page.route('**/api/v1/me/github',route=>route.fulfill({json:{configured:true,connected:true,github_user:{id:'synthetic-reader',login:'synthetic-reader'}}}));
  await page.route('**/api/v1/github/books/social-post/metrics',route=>route.fulfill({json:metrics}));
  await page.route('**/api/v1/me/github/books/social-post/star',route=>{
    if(route.request().method()==='POST'){
      const body=route.request().postDataJSON();writes.push(body);starred=body.starred;
      expect(route.request().headers()['x-csrf-token']).toBeTruthy();expect(route.request().headers()['idempotency-key']).toBeTruthy();
    }
    return route.fulfill({json:{book_id:'social-post',connected:true,starred,confirmed:true}});
  });
  await page.goto('/');await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();await expect(page.getByRole('button',{name:'設定',exact:true})).toBeVisible();
  await page.goto(path);await entryReady(page);expect(writes).toEqual([]);
  const star=social(page).getByRole('button',{name:'加星',exact:true});await expect(star).toBeEnabled();expect(writes).toEqual([]);
  await star.click();const unstar=social(page).getByRole('button',{name:'取消加星',exact:true});await expect(unstar).toHaveAttribute('aria-pressed','true');
  await unstar.click();await expect(star).toHaveAttribute('aria-pressed','false');
  expect(writes).toEqual([{starred:true,confirmed:true},{starred:false,confirmed:true}]);await expect(social(page).locator('.github-star-count')).toHaveText('127');
});

for(const member of [false,true])test(`loading a ${member?'member':'guest'} widget does not remove a focused public link while the reader tabs through it`,async({page,baseURL})=>{
  const chunkUrl=member?(url:string)=>/\/assets\/skill-social-widget-[^/]+\.js$/.test(new URL(url).pathname):guestChunk;
  if(member)await signInReader(page,baseURL!);
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  await page.route(url=>chunkUrl(url.href),async route=>{await gate;await route.continue();});
  try{
    const requested=page.waitForRequest(request=>chunkUrl(request.url()));
    await page.goto(path,{waitUntil:'domcontentloaded'});await entryReady(page);await requested;
    const fallback=social(page).getByRole('link',{name:'到 GitHub 加星 ↗',exact:true});await fallback.focus();
    const chunk=page.waitForResponse(response=>chunkUrl(response.url()));release();await (await chunk).finished();
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await expect(fallback).toBeFocused();await expect(social(page).locator('[data-github-book]')).toHaveCount(0);
    await page.keyboard.press('Tab');await expect(page.locator('.public-skill-entry [data-share-launch]')).toBeFocused();
    await expect(social(page).locator('[data-github-book="social-post"]')).toBeVisible();
    await expect(page.locator('.public-skill-entry [data-share-launch]')).toBeFocused();
    await page.keyboard.press('Shift+Tab');await expect(social(page).getByText('更多',{exact:true})).toBeFocused();
    await page.keyboard.press('Shift+Tab');await expect(social(page).getByRole('link',{name:'複製專案 ↗',exact:true})).toBeFocused();
  }finally{release();await page.unrouteAll({behavior:'wait'});}
});
