import {test,expect,type Page} from './fixtures.js';
import {test as featureTest} from './member-feature-fixture.js';
import {openAccountSettings} from './navigation.js';

async function login(page:Page){
  await page.goto('/#account');
  await page.getByLabel('電子郵件',{exact:true}).fill('client@local.test');
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.getByLabel('社群顯示名稱',{exact:true})).toBeVisible();
}

function settingsReads(page:Page){
  const reads:string[]=[];
  page.on('request',request=>{
    if(request.method()!=='GET')return;
    const {pathname,searchParams}=new URL(request.url());
    const path=pathname.replace(/^\/api\/v1/,'');
    if(/^\/members\/[^/]+\/social-links$/.test(path))reads.push('card-links');
    if(path==='/assessment-definition')reads.push('labels');
    if(path==='/me/channels'&&searchParams.get('kind')==='guild')reads.push('channels');
    if(/^\/me\/(social-links|member-card-share|sessions|google|totp|notification-preferences|github)$/.test(path))reads.push(path.slice(4));
  });
  return reads;
}

featureTest.describe('settings section reads',()=>{
  featureTest.use({memberFeatures:{notificationPreferencesEnabled:true}});
  featureTest('only the first open of each disclosure reads its settings',async({page})=>{
    const reads=settingsReads(page);
    await login(page);
    expect(reads).toEqual([]);
    const expected:string[]=[];
    for(const [label,...paths] of [
      ['個人網站與社群連結','social-links'],['查看目前的會員名片','card-links','labels'],
      ['分享名片設定（免登入）','member-card-share'],['帳號與安全','sessions','google'],
      ['兩步驟驗證','totp'],['連結 GitHub 與其他工具','github'],
      ['通知設定','notification-preferences','channels'],
    ]){
      await openAccountSettings(page,label);
      expected.push(...paths);
      await expect.poll(()=>reads.slice().sort()).toEqual(expected.sort());
      const summary=page.locator('.account-panel summary').filter({hasText:label}).first();
      await summary.click();
      await summary.press('Enter');
      await expect(summary.locator('..')).toHaveJSProperty('open',true);
    }
    await expect(page.getByLabel('好友邀請與結果')).toBeVisible();
    expect(reads.slice().sort()).toEqual(expected.sort());
  });
});

test('a nested account link opens immediately and a collapsed social draft still guards navigation',async({page})=>{
  const reads=settingsReads(page);
  await login(page);
  await page.goto('/#account?view=twoFactor');
  const factor=page.locator('[data-settings-view="twoFactor"]');
  await expect(factor.locator('summary')).toBeFocused();
  await expect(factor.getByRole('button',{name:'設定驗證器'})).toBeVisible();
  expect(reads.sort()).toEqual(['google','sessions','totp']);
  await page.goto('/#me/settings?view=socialLinks');
  const links=page.locator('[data-settings-view="socialLinks"]');
  await links.getByRole('button',{name:'＋ 新增連結'}).click();
  const name=links.getByLabel('連結名稱');
  await name.fill('保留中的連結');
  await links.locator('summary').click();
  page.once('dialog',dialog=>dialog.dismiss());
  await page.getByRole('combobox',{name:'我的檢視',exact:true}).selectOption('#me');
  await expect(page).toHaveURL(/#me\/settings\?view=socialLinks$/);
  await links.locator('summary').click();
  await expect(name).toHaveValue('保留中的連結');
  expect(reads.filter(path=>path==='social-links')).toHaveLength(1);
});

test('account puts profile and public page first, keeps existing account groups, and disclosures preserve drafts without writes',async({page})=>{
  const recommendations:string[]=[],writes:string[]=[];
  page.on('request',request=>{if(request.url().includes('/members/recommendations'))recommendations.push(request.url());if(request.method()==='POST'&&request.url().includes('/api/v1/me/'))writes.push(request.url());});
  await login(page);
  const sections=page.locator('.account-settings-section');
  await expect(sections.locator(':scope > summary strong')).toHaveText(['個人資料','公開個人頁','分享名片設定（免登入）','誰能看到我','帳號與安全']);
  const section=(label:string)=>sections.getByText(label,{exact:true}).locator('xpath=ancestor::details[1]');
  const share=section('分享名片設定（免登入）'),personal=section('個人資料'),privacy=section('誰能看到我'),securitySection=section('帳號與安全');
  await expect(share).toHaveJSProperty('open',false);
  await expect(personal).toHaveJSProperty('open',true);
  await expect(privacy).toHaveJSProperty('open',false);
  await expect(securitySection).toHaveJSProperty('open',false);
  const shareToggle=share.locator(':scope > summary');
  await expect(shareToggle).toBeVisible();await shareToggle.focus();await page.keyboard.press('Enter');
  await expect(share).toHaveJSProperty('open',true);await expect(shareToggle).toBeFocused();
  await expect(privacy).toHaveJSProperty('open',false);
  await page.keyboard.press('Enter');await expect(share).toHaveJSProperty('open',false);
  await expect(page.getByRole('region',{name:'認識一位工坊夥伴'})).toHaveCount(0);
  await openAccountSettings(page,'個人資料');
  const name=page.getByLabel('社群顯示名稱',{exact:true});await name.fill('尚未儲存的測試名字');
  await personal.locator(':scope > summary').click();
  await openAccountSettings(page,'個人資料');await expect(name).toHaveValue('尚未儲存的測試名字');
  page.once('dialog',dialog=>dialog.accept());
  await openAccountSettings(page,'誰能看到我');
  await page.getByRole('group',{name:'聯絡 E-mail可見範圍',exact:true}).getByRole('checkbox',{name:'不公開',exact:true}).check();
  await page.getByRole('group',{name:'聯絡 E-mail可見範圍',exact:true}).getByRole('checkbox',{name:'平台好友',exact:true}).check();
  await privacy.locator(':scope > summary').click();
  await openAccountSettings(page,'誰能看到我');
  await expect(page.getByRole('group',{name:'聯絡 E-mail可見範圍',exact:true}).getByRole('checkbox',{name:'平台好友',exact:true})).toBeChecked();
  expect(recommendations).toEqual([]);expect(writes).toEqual([]);
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    for(const summary of await sections.locator(':scope > summary').all())expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  page.once('dialog',dialog=>dialog.accept());
  const security=securitySection.locator(':scope > summary');await security.focus();await page.keyboard.press('Enter');
  await expect(securitySection).toHaveJSProperty('open',true);await expect(security).toBeFocused();
  await expect(page.getByRole('heading',{name:'登入與安全',exact:true})).toBeVisible();
  expect(writes).toEqual([]);
});

test('cancelled navigation keeps account edits and accepted back discards only local drafts',async({page})=>{
  await login(page);
  // Establish a real prior history entry without changing account settings.
  await page.getByRole('combobox',{name:'我的檢視',exact:true}).selectOption('#me');
  await page.goto('/#account');
  const name=page.getByLabel('社群顯示名稱',{exact:true});await name.fill('保留中的草稿');
  page.once('dialog',dialog=>dialog.dismiss());
  await page.getByRole('combobox',{name:'我的檢視',exact:true}).selectOption('#me');
  await expect(page).toHaveURL(/#me\/settings$/);await expect(name).toHaveValue('保留中的草稿');
  page.once('dialog',dialog=>dialog.dismiss());await page.goBack();
  await expect(page).toHaveURL(/#me\/settings$/);await expect(name).toHaveValue('保留中的草稿');
  page.once('dialog',dialog=>dialog.accept());await page.getByRole('combobox',{name:'我的檢視',exact:true}).selectOption('#me');
  await expect(page).toHaveURL(/#me$/);
});

test('uncertain profile save locks edits and retries the exact body, version and idempotency key',async({page})=>{
  await login(page);
  await page.getByRole('combobox',{name:'我的檢視',exact:true}).selectOption('#me');
  await page.goto('/#account');
  await expect(page.getByLabel('社群顯示名稱',{exact:true})).toBeVisible();
  const original=await (await page.request.get('/api/v1/me/account')).json();
  const requests:{body:unknown;key:string;version:string}[]=[];
  // All writes in this case are intercepted; no actual member setting is changed.
  await page.route('**/api/v1/me/account',async route=>{
    if(route.request().method()!=='POST'){await route.fulfill({json:original});return;}
    const request=route.request();requests.push({body:request.postDataJSON(),key:request.headers()['idempotency-key'],version:request.headers()['if-match']});
    if(requests.length===1)await route.abort('failed');
    else await route.fulfill({json:{...original,nickname:'測試儲存'}});
  });
  await page.getByLabel('社群顯示名稱',{exact:true}).fill('測試儲存');
  await page.getByRole('button',{name:'儲存修改',exact:true}).click();
  await expect(page.getByRole('button',{name:'確認儲存結果',exact:true})).toBeVisible();
  await expect(page.getByLabel('社群顯示名稱',{exact:true})).toBeDisabled();
  await page.getByRole('combobox',{name:'我的檢視',exact:true}).selectOption('#me');await expect(page).toHaveURL(/#me\/settings$/);
  await page.goBack();await expect(page).toHaveURL(/#me\/settings$/);
  await page.getByRole('button',{name:'確認儲存結果',exact:true}).click();
  await expect(page.getByText('修改已儲存。',{exact:true})).toBeVisible();
  expect(requests).toHaveLength(2);expect(requests[1]).toEqual(requests[0]);
  await expect(page.getByLabel('社群顯示名稱',{exact:true})).toBeEnabled();
});
