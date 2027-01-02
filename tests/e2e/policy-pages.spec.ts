import {test,expect} from './fixtures.js';
import {loginToHome,navigate,openAccountSettings} from './navigation.js';

test.describe('policy documents without JavaScript',()=>{
  test.use({javaScriptEnabled:false});
  for(const width of [320,390,1280])test(`redirect and keyboard navigation at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:844});
    const response=await page.goto('/terms?return=ignore');
    expect((await response?.request().redirectedFrom()?.response())?.status()).toBe(301);
    await expect(page).toHaveURL(/\/rules$/);
    for(const title of ['社群規則','隱私說明']){
      await expect(page.getByRole('heading',{level:1})).toHaveText(title);
      await expect(page.locator('time')).toHaveAttribute('datetime','2026-12-27');
      await expect(page.getByText(/尚未經法律專業審閱/)).toBeVisible();
      await expect(page.locator('script,form,#root')).toHaveCount(0);
      expect(await page.locator('.logo').evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBeGreaterThan(0);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const nav=page.getByRole('navigation',{name:'自由工坊'});
      await nav.getByRole('link',{name:'自由工坊首頁'}).focus();
      await page.keyboard.press('Tab');
      await expect(nav.getByRole('link',{name:title==='社群規則'?'隱私說明':'社群規則'})).toBeFocused();
      await page.keyboard.press('Enter');
    }
    await expect(page).toHaveURL(/\/rules$/);
  });
});

for(const [width,theme] of [[320,'versefolk'],[390,'dark'],[1280,'light']] as const){
  test(`guest policy links preserve registration input in ${theme}`,async({page})=>{
    await page.setViewportSize({width,height:844});
    await page.addInitScript(value=>localStorage.setItem('freedom-theme',value),theme);
    await page.route('**/api/v1/auth/google/config',route=>route.fulfill({json:{enabled:true}}));
    await page.goto('/');
    const footer=page.locator('.login-layout > footer');
    await expect(footer.getByRole('link',{name:'社群規則'})).toBeVisible();
    await footer.getByRole('link',{name:'隱私說明'}).press('Enter');
    await expect(page).toHaveURL(/\/privacy$/);
    await page.goBack();
    const notice='加入即表示同意《社群規則》與《隱私說明》';
    await expect(page.locator('.google-sign-in')).toContainText(notice);
    await page.getByRole('button',{name:'免費加入',exact:true}).click();
    const form=page.locator('.login-card form');
    await expect(page.getByText(notice,{exact:true})).toHaveCount(1);
    const email=form.getByLabel('電子郵件',{exact:true});
    await email.fill('test@example.test');
    for(const title of ['社群規則','隱私說明']){
      const link=form.getByRole('link',{name:title+'（在新分頁開啟）'});
      await expect(link).toHaveAttribute('rel','noopener noreferrer');
      const [tab]=await Promise.all([page.waitForEvent('popup'),link.press('Enter')]);
      await expect(tab.getByRole('heading',{level:1})).toHaveText(title);
      await tab.close();
      await expect(email).toHaveValue('test@example.test');
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('member reporting opens rules in a new tab and keeps the case list open',async({page})=>{
  await page.route('**/api/v1/site?projection=flags',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),member_reporting_enabled:true}});
  });
  await page.route('**/api/v1/me/reports',route=>route.fulfill({json:{items:[],next_cursor:null}}));
  await loginToHome(page);
  await navigate(page,'我的名片');
  await openAccountSettings(page,'帳號與安全');
  const cases=page.getByRole('button',{name:'我的檢舉案件',exact:true});
  await cases.click();
  const panel=page.locator('.account-panel');
  const link=panel.getByRole('link',{name:'社群規則（在新分頁開啟）'});
  const [tab]=await Promise.all([page.waitForEvent('popup'),link.press('Enter')]);
  await expect(tab).toHaveURL(/\/rules$/);
  await tab.close();
  await expect(cases).toHaveAttribute('aria-expanded','true');
  await expect(panel.getByText(/保留期限與人工申訴管道尚未提供/)).toBeVisible();
});
