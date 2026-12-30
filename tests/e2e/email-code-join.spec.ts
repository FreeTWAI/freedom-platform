import {randomBytes,randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {test,expect,type Page} from './member-feature-fixture.js';
import {quickJoin} from './quick-join.js';
import {DEMO_COMMUNITY,DEMO_USERS,DEMO_PASSWORD} from '../../packages/testing/seed.js';
import {totpCode} from '../../modules/identity-membership/totp.js';

const inbox=new Map<string,string>(),resetLinks=new Map<string,string>();
test.use({trace:'off',screenshot:'off',video:'off',memberFeatures:{
  emailCodeLoginEnabled:true,totpEncryptionKey:randomBytes(32).toString('base64'),
  emailCodeSender:async(to,subject)=>{const digits=/([0-9]{6})$/.exec(subject)?.[1];if(digits)inbox.set(to,digits);},
  eventParticipationEnabled:true,eventEmailSender:async()=>{},passwordEmailSender:async(to,url)=>{resetLinks.set(to,url);}
}});
test.afterEach(()=>{inbox.clear();resetLinks.clear();});
const banner='選一個主要公會，解鎖全部功能';
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});
async function fits(page:Page){
  for(const width of [1280,390,320]){
    await page.setViewportSize({width,height:844});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
}
async function requestCode(page:Page,email:string){
  await expect(button(page,'傳送驗證碼')).toBeVisible();
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await page.getByLabel('電子郵件',{exact:true}).fill(email);
  await button(page,'傳送驗證碼').click();
  await expect(page.getByLabel('信箱驗證碼',{exact:true})).toBeFocused();
  await expect(page.getByRole('button',{name:/重新傳送（/})).toBeDisabled();
  const code=inbox.get(email);if(!code)throw Error('Expected a captured email');
  return code;
}
async function verify(page:Page,code:string){
  await page.getByLabel('信箱驗證碼',{exact:true}).fill(code);
  await button(page,'驗證並繼續').click();
}

async function seedShare(e2eAuthPool:Pool){
  const id=randomUUID();
  await e2eAuthPool.query(`INSERT INTO shares(share_id,community_id,kind,canonical_key,canonical_url,title,first_sharer_user_id)
    VALUES($1,$2,'link',$3,$4,'一起參與分享',$5)`,[id,DEMO_COMMUNITY,id,'https://example.com/'+id,DEMO_USERS[0].user_id]);
  return id;
}

test('public share → email join → profile → group, forum and reply before guild → same object after quick start',async({page,e2eAuthPool})=>{
  const id=await seedShare(e2eAuthPool),email=`share-${id}@example.test`;
  await page.goto('/s/'+id+'?via=abcdefghij');
  // The public wall rename lands independently. Both labels must use the same member route.
  const entry=page.getByRole('link',{name:/^(登入參與|登入並加入分享)$/});
  await expect(entry).toHaveAttribute('href','/#shares/'+id+'?via=abcdefghij');await entry.click();
  await expect(button(page,'傳送驗證碼')).toBeVisible();await fits(page);
  const code=await requestCode(page,email);
  await verify(page,code==='000000'?'000001':'000000');
  await expect(page.getByText('驗證碼錯誤或已過期，請重新取得。')).toBeVisible();
  await verify(page,code);
  await expect(page.getByRole('heading',{name:'你想讓大家怎麼稱呼你？'})).toBeVisible();
  await fits(page);
  await page.getByLabel('社群顯示名稱').fill('一起討論');
  await button(page,'儲存').click();
  await expect(page.getByText(banner)).toBeVisible();
  await expect(page.getByRole('heading',{level:1,name:'一起參與分享'})).toBeVisible();
  const group=page.getByRole('region',{name:'分享群組'});
  await group.getByRole('button',{name:'加入',exact:true}).click();
  await expect(group.getByRole('button',{name:'退出',exact:true})).toBeVisible();
  await fits(page);
  const forum=page.getByRole('region',{name:'分享討論區'});
  await button(page,'新增討論').click();
  await forum.getByLabel('討論標題',{exact:true}).fill('第一次討論');
  await forum.getByLabel('討論內容',{exact:true}).fill('有什麼想法？');
  await button(page,'建立討論').click();
  await forum.getByLabel('回覆討論',{exact:true}).fill('一起加入');
  await button(page,'送出回覆').click();
  await expect(forum.getByText('一起加入',{exact:true})).toBeVisible();
  await expect(forum.getByRole('button',{name:/移除/})).toHaveCount(0);
  await expect(button(page,'我也要分享')).toHaveCount(0);
  const row=async()=> (await e2eAuthPool.query(`SELECT display_name,onboarding_completed_at FROM users u
    JOIN share_group_members m USING(user_id) WHERE u.email=$1 AND m.share_id=$2`,[email,id])).rows[0];
  expect(await row()).toMatchObject({display_name:'一起討論',onboarding_completed_at:null});
  expect((await page.request.get('/api/v1/members')).status()).toBe(403);
  await page.reload();await expect(page.getByText(banner)).toBeVisible();
  await button(page,'選擇主要公會').click();await quickJoin(page);
  await expect(button(page,'我也要分享')).toBeVisible();
  await expect(group.getByRole('button',{name:'退出',exact:true})).toBeVisible();
  expect((await row()).onboarding_completed_at).toBeTruthy();
});

test('event login keeps the RSVP decision explicit, hides reminders and supports cancellation',async({page,e2eAuthPool})=>{
  const id=randomUUID(),email=`event-${id}@example.test`;
  await e2eAuthPool.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,capacity,state,visibility)
    VALUES($1,$2,$3,'合成共學','活動內容','2099-02-02T00:00Z','2099-02-02T01:00Z','online','線上',2,'published','open')`,[id,DEMO_COMMUNITY,DEMO_USERS[0].user_id]);
  const denied:string[]=[];
  page.on('request',request=>{const path=new URL(request.url()).pathname;if(/\/(reminder|bulletins|attendees|referrals)$/.test(path))denied.push(path);});
  await page.goto('/events/'+id+'?app=1');
  await button(page,'會員登入').click();
  await verify(page,await requestCode(page,email));
  await button(page,'稍後再說').click();
  await expect(page.getByText(banner)).toBeVisible();
  await expect(button(page,'我要參加')).toBeVisible();await fits(page);
  await button(page,'我要參加').click();await expect(button(page,'取消報名')).toBeVisible();
  await expect(button(page,'下載行事曆 .ics')).toBeVisible();
  await expect(button(page,'儲存提醒選擇')).toHaveCount(0);
  expect((await e2eAuthPool.query('SELECT onboarding_completed_at FROM users WHERE email=$1',[email])).rows[0].onboarding_completed_at).toBeNull();
  await button(page,'取消報名').click();await expect(button(page,'我要參加')).toBeVisible();
  expect(denied).toEqual([]);
});

async function enableTotp(page:Page,origin:string,csrf:string,password:string,secret:string){
  const counter=Math.floor(Date.now()/30000);
  const enabled=await page.request.post('/api/v1/me/totp/enable',{headers:{Origin:origin,'X-CSRF-Token':csrf,'Idempotency-Key':randomUUID()},
    data:{password,secret,code:totpCode(secret,counter)}});
  expect(enabled.status()).toBe(200);
  return counter;
}

for(const recovery of [true,false])test.describe(`unverified email with recovery ${recovery?'enabled':'disabled'}`,()=>{
  if(!recovery)test.use({memberFeatures:async({memberFeatures},use)=>use({...memberFeatures,passwordEmailSender:undefined})});
  test('a consumed proof offers the available password options',async({page,baseURL})=>{
    const email=randomUUID()+'@example.test';
    const created=await page.request.post('/api/v1/auth/register',{headers:{Origin:baseURL!},data:{email,password:randomBytes(16).toString('hex')}});
    expect(created.status()).toBe(201);
    await page.context().clearCookies();await page.goto('/');
    await verify(page,await requestCode(page,email));
    await expect(page.getByRole('alert')).toHaveText('這個 Email 的帳號還沒完成 Email 驗證。請改用密碼登入，或用「忘記密碼」重設密碼。');
    await expect(button(page,'驗證並繼續')).toHaveCount(0);
    await expect(button(page,'用密碼登入')).toBeVisible();
    await fits(page);
    if(recovery){
      await button(page,'忘記密碼？').click();
      await expect(button(page,'寄送重設連結')).toBeVisible();
    }else{
      await expect(button(page,'忘記密碼？')).toHaveCount(0);
      await button(page,'用密碼登入').click();
      await expect(page.getByLabel('密碼',{exact:true})).toBeVisible();
    }
    await expect(page.getByLabel('電子郵件',{exact:true})).toHaveValue(email);
  });
});

test('email proof waits for the authenticator and password remains available',async({page,e2eAuthPool,baseURL})=>{
  const user=DEMO_USERS[1],secret='B'.repeat(32);
  const headers={Origin:baseURL!};
  const signed=await page.request.post('/api/v1/auth/login',{headers,data:{email:user.email,password:DEMO_PASSWORD}});
  expect(signed.status()).toBe(200);
  const counter=await enableTotp(page,baseURL!,(await signed.json()).csrf_token,DEMO_PASSWORD,secret);
  try{
    await e2eAuthPool.query('UPDATE users SET email_verified_at=now() WHERE user_id=$1',[user.user_id]);
    await page.context().clearCookies();await page.goto('/');
    await button(page,'用密碼登入').click();
    await expect(page.getByLabel('密碼',{exact:true})).toBeVisible();
    await button(page,'改用信箱驗證碼').click();
    await verify(page,await requestCode(page,user.email));
    const factor=page.getByLabel('驗證器代碼或備用碼',{exact:true});await expect(factor).toBeFocused();
    await factor.fill('wrong');await button(page,'驗證並繼續').click();
    await expect(page.getByText('驗證碼不正確或已使用。')).toBeVisible();
    await factor.fill(totpCode(secret,counter+1));await button(page,'驗證並繼續').click();
    await expect(page.locator('.home-timeline')).toBeVisible();
    await expect(page.getByText(banner)).toHaveCount(0);
  }finally{
    await e2eAuthPool.query('UPDATE users SET email_verified_at=NULL WHERE user_id=$1',[user.user_id]);
    await e2eAuthPool.query('DELETE FROM member_totp_backup_codes WHERE user_id=$1',[user.user_id]);
    await e2eAuthPool.query('UPDATE member_totp SET enabled=false,secret_ciphertext=NULL,last_counter=-1,failures=0 WHERE user_id=$1',[user.user_id]);
  }
});

test('ordinary email signup without an object keeps the guild gate',async({page})=>{
  await page.goto('/?join=1');
  await verify(page,await requestCode(page,randomUUID()+'@example.test'));
  await button(page,'稍後再說').click();
  await expect(page.getByRole('region',{name:'快速加入公會'})).toBeVisible();
  await expect(page.getByText(banner)).toHaveCount(0);
});

test('password and email login both return an existing incomplete member to a typed share',async({page,baseURL,e2eAuthPool})=>{
  const id=await seedShare(e2eAuthPool),email=id+'@example.test',password=randomBytes(16).toString('hex');
  const created=await page.request.post('/api/v1/auth/register',{headers:{Origin:baseURL!},data:{email,password}});
  expect(created.status()).toBe(201);
  await e2eAuthPool.query('UPDATE users SET email_verified_at=now() WHERE email=$1',[email]);
  await page.context().clearCookies();
  await page.goto('/#shares/'+id);
  await button(page,'用密碼登入').click();
  await page.getByLabel('電子郵件',{exact:true}).fill(email);
  await page.getByLabel('密碼',{exact:true}).fill(password);
  await page.locator('form').getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.getByText(banner)).toBeVisible();
  await page.context().clearCookies();
  await page.clock.install();
  await page.reload();
  const code=await requestCode(page,email);
  // Only advance the browser timer. The server still enforces the original cooldown.
  await page.clock.fastForward(61000);
  await button(page,'重新傳送').click();
  await expect(page.getByText('操作次數過多，請稍後再試。')).toBeVisible();
  await verify(page,code);
  await expect(page.getByText(banner)).toBeVisible();
  await expect(page.getByRole('heading',{name:'你想讓大家怎麼稱呼你？'})).toHaveCount(0);
  await expect(page.getByRole('region',{name:'分享群組'})).toBeVisible();
});

test('a reset requiring MFA lands directly on the password login form with code login enabled',async({page,baseURL})=>{
  const email=randomUUID()+'@example.test',password=randomBytes(16).toString('hex');
  const headers={Origin:baseURL!};
  const created=await page.request.post('/api/v1/auth/register',{headers,data:{email,password}});
  expect(created.status()).toBe(201);
  await enableTotp(page,baseURL!,(await created.json()).csrf_token,password,'C'.repeat(32));
  await page.context().clearCookies();
  await page.goto('/');
  await button(page,'用密碼登入').click();
  await button(page,'忘記密碼？').click();
  await page.getByLabel('電子郵件',{exact:true}).fill(email);
  await button(page,'寄送重設連結').click();
  await expect.poll(()=>resetLinks.has(email)).toBe(true);
  await page.goto(resetLinks.get(email)!);
  const next=randomBytes(16).toString('hex');
  await page.getByLabel('新密碼',{exact:true}).fill(next);
  await page.getByLabel('再次輸入新密碼').fill(next);
  await button(page,'儲存新密碼').click();
  await expect(page.getByLabel('密碼',{exact:true})).toBeVisible();
  await expect(button(page,'改用信箱驗證碼')).toBeVisible();
  expect((await page.request.get('/api/v1/session')).status()).toBe(401);
});
