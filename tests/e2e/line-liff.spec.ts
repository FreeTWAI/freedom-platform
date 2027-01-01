import {test,expect,type Page} from './fixtures.js';
import {DEMO_USERS,DEMO_PASSWORD} from '../../packages/testing/seed.js';
const enabled=process.env.FREEDOM_E2E_LINE_FIXTURE==='1';
async function sdk(page:Page,token='line-e2e-a',inside=true,fail=false,delay=false){
 await page.addInitScript(({token,inside,fail,delay})=>{
  window.liff={init:async()=>{(window as any).__lineInitUrl=location.href;if(delay)await new Promise<void>(resolve=>{(window as any).__resolveLineInit=resolve;});if(fail)throw Error('synthetic init failure');},isInClient:()=>inside,getIDToken:()=>token};
 },{token,inside,fail,delay});
 await page.route('https://static.line-scdn.net/**',route=>route.abort());
}
test('flag off shows inactive entry without loading the LINE SDK',async({page})=>{
 test.skip(enabled,'Dedicated OFF pass');let sdkRequests=0;page.on('request',request=>{if(request.url().startsWith('https://static.line-scdn.net/'))sdkRequests++;});
 const response=await page.goto('/liff');await expect(page.getByText('LINE 入口尚未啟用。',{exact:true})).toBeVisible();await expect(page.getByRole('link',{name:'用瀏覽器開啟自由工坊'})).toHaveAttribute('href','/');expect(sdkRequests).toBe(0);expect(response?.headers()['content-security-policy']).not.toContain('line-scdn.net');
});
test.describe('LINE fixture',()=>{
 test.skip(!enabled,'Requires FREEDOM_E2E_LINE_FIXTURE=1');
 test.beforeEach(async({e2eAuthPool})=>{await e2eAuthPool.query("DELETE FROM member_login_identities WHERE provider='line'");});
 test('linked member lands signed in at requested place and restores strict document CSP',async({page,e2eAuthPool})=>{
  await e2eAuthPool.query("INSERT INTO member_login_identities(provider,subject,user_id,community_id) SELECT 'line',$1,user_id,community_id FROM users WHERE user_id=$2",['U'+'a'.repeat(32),DEMO_USERS[0].user_id]);await sdk(page);
  const response=await page.goto('/liff?liff.state=%3Fto%3Dguilds');expect(response?.headers()['content-security-policy']).toContain('https://static.line-scdn.net');await expect(page).toHaveURL(/\/#guilds$/);await expect(page.locator('.nav-primary [aria-current]')).toHaveText('公會');expect((await page.request.get('/api/v1/session')).status()).toBe(200);
  expect((await page.request.get('/')).headers()['content-security-policy']).not.toContain('line-scdn.net');
 });
 test('not-linked visitor uses demo password, links, lands and can unlink in account settings',async({page,e2eAuthPool})=>{
  await sdk(page,'line-e2e-b');await page.goto('/liff?to=me');await expect(page.getByRole('link',{name:'還沒有帳號？開啟自由工坊'})).toHaveAttribute('href','/');await page.getByLabel('Email',{exact:true}).fill(DEMO_USERS[0].email);await page.getByLabel('密碼',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'登入並連結 LINE'}).click();await expect(page).toHaveURL(/\/#me$/);expect((await e2eAuthPool.query("SELECT 1 FROM member_login_identities WHERE provider='line' AND subject=$1 AND user_id=$2 AND revoked_at IS NULL",['U'+'b'.repeat(32),DEMO_USERS[0].user_id])).rowCount).toBe(1);
  await expect(page.locator('.nav-primary [aria-current]')).toBeVisible();
  const lineStatus=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/me/line');
  const siteRequests:string[]=[];
  page.on('request',request=>{if(request.url().endsWith('/api/v1/site?projection=flags'))siteRequests.push(request.url());});
  await page.goto('/#me/settings?view=connections');const section=page.getByRole('region',{name:'LINE 登入'});await expect(section.getByText('已連結 LINE',{exact:true})).toBeVisible();expect(siteRequests).toEqual([]);
  const {identity_id}=await (await lineStatus).json();
  const unlink=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/v1/me/line/unlink');
  await section.getByLabel('目前工坊密碼').fill(DEMO_PASSWORD);await section.getByRole('button',{name:'解除連結',exact:true}).click();await expect(section.getByText('尚未連結 LINE，請從 LINE 的自由工坊入口登入並連結。',{exact:true})).toBeVisible();
  expect((await unlink).postDataJSON().identity_id).toBe(identity_id);
 });
 test('entry does not alter URL before init resolves and rejects arbitrary destinations',async({page,e2eAuthPool})=>{
  await e2eAuthPool.query("INSERT INTO member_login_identities(provider,subject,user_id,community_id) SELECT 'line',$1,user_id,community_id FROM users WHERE user_id=$2",['U'+'a'.repeat(32),DEMO_USERS[0].user_id]);await sdk(page,'line-e2e-a',true,false,true);
  await page.goto('/liff?to=https%3A%2F%2Fevil.example&game-console=popout#social');await expect.poll(()=>page.evaluate(()=>typeof (window as any).__resolveLineInit)).toBe('function');expect(new URL(page.url()).search).toContain('game-console=popout');expect(new URL(page.url()).hash).toBe('#social');await page.evaluate(()=>(window as any).__resolveLineInit());await expect(page).toHaveURL(/\/#home$/);
 });
 for(const [name,inside,fail] of [['outside LINE',false,false],['SDK init failure',true,true]] as const)test(name+' offers browser entry',async({page})=>{
  await sdk(page,'line-e2e-a',inside,fail);await page.goto('/liff');await expect(page.getByRole('link',{name:'用瀏覽器開啟自由工坊'})).toBeVisible();await expect(page.getByLabel('密碼',{exact:true})).toHaveCount(0);
 });
 test('rich-menu share destination opens the existing native composer',async({page,e2eAuthPool})=>{
  await e2eAuthPool.query("INSERT INTO member_login_identities(provider,subject,user_id,community_id) SELECT 'line',$1,user_id,community_id FROM users WHERE user_id=$2",['U'+'a'.repeat(32),DEMO_USERS[0].user_id]);await sdk(page);await page.goto('/liff?to=share');await expect(page).toHaveURL(/\/#home\?line-share=1$/);await expect(page.getByRole('dialog',{name:'分享',exact:true})).toBeVisible();
 });
 test('TOTP prompt repeats the verified session request and sends no secrets to storage',async({page})=>{
  await sdk(page);let attempts=0;
  await page.route('**/api/v1/auth/line/session',async route=>{attempts++;expect(route.request().postDataJSON()).toEqual(attempts===1?{id_token:'line-e2e-a'}:{id_token:'line-e2e-a',code:'123456'});await route.fulfill({status:401,json:{code:attempts===1?'totp_required':'invalid_totp',detail:attempts===1?'請輸入驗證器的一次性驗證碼或備援碼。':'驗證碼不正確或已使用。'}});});
  await page.goto('/liff');await page.getByLabel('驗證碼或備援碼').fill('123456');await page.getByRole('button',{name:'驗證並繼續'}).click();await expect(page.getByRole('alert')).toContainText('不正確');expect(attempts).toBe(2);expect(await page.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}))).not.toContain('line-e2e-a');
 });
});
