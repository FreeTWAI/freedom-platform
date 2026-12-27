import {randomUUID} from 'node:crypto';
import {listedLinks} from '../runtime/public-wall-fixture.js';
import {test} from './discovery-fixture.js';
import {expect,type Page} from './fixtures.js';
import {DEMO_COMMUNITY,DEMO_USERS} from '../../packages/testing/seed.js';

async function fits(page:Page){
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
}

test('OFF keeps the landing and requests no wall',async({page})=>{
  let requests=0;
  page.on('request',r=>{if(r.url().includes('/community-discovery/wall'))requests++;});
  await page.goto('/');
  await expect(page.locator('.login-layout form')).toBeVisible();
  await expect(page.locator('.guest-wall')).toHaveCount(0);
  expect(requests).toBe(0);
});

test.describe('discovery wall',()=>{
  test.use({discoveryOn:true,timezoneId:'America/New_York'});
  for(const width of [1280,390,320])test(`guest wall, return links, focus and pagination at ${width}px`,async({page,e2eAuthPool:db})=>{
    const organizer=DEMO_USERS[0].user_id;
    const event=randomUUID();
    await db.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,state,visibility,event_kind)
      VALUES($1,$2,$3,'公開作品交流會','合成活動','2099-01-10T15:00:00Z','2099-01-10T16:00:00Z','online','線上','published','open','other')`,[event,DEMO_COMMUNITY,organizer]);
    const ids=await listedLinks(db,13);
    try{
      await page.setViewportSize({width,height:844});
      await page.goto('/');
      const home=page.locator('.guest-wall'),auth=home.locator('.wall-auth');
      await expect(home.locator('h1')).toHaveText('讓你的商品、作品和技術，找到合作夥伴。');
      await expect(home.locator('.login-entry-logo')).toBeVisible();
      await expect(home.locator('form')).toHaveCount(0);
      await expect(home.locator(`a[href="/events/${event}"]`)).toBeVisible();
      await expect(home.locator('time[datetime="2099-01-10T15:00:00.000Z"]')).toHaveText('台灣時間 2099/01/10 23:00（你的時間：2099/01/10 10:00）');
      await expect(home.locator('a[href^="/development/skills/"]').first()).toBeVisible();
      const cards=home.locator('a[href^="/s/"]');
      await expect(cards).toHaveCount(12);
      await expect(home.getByText(/^公會長（首位分享者）· 分享者 \d+$/)).toHaveCount(12);
      const target=await cards.first().getAttribute('href');
      await expect(home.getByRole('link',{name:'登入參與'}).first()).toHaveAttribute('href','/#shares/'+target!.slice(3));
      await expect(home.locator('a[href="/rules"]')).toBeVisible();
      await expect(home.locator('a[href="/privacy"]')).toBeVisible();
      await fits(page);
      await page.screenshot({path:`test-results/wall-${width}.png`});
      for(const name of ['登入','免費加入']){
        const button=auth.getByRole('button',{name,exact:true});
        await button.focus();
        await page.keyboard.press('Enter');
        await expect(home.getByLabel('電子郵件',{exact:true})).toBeFocused();
        await expect(button).toHaveAttribute('aria-expanded','true');
        await fits(page);
        await page.keyboard.press('Escape');
        await expect(button).toBeFocused();
        await expect(home.locator('form')).toHaveCount(0);
      }
      await home.getByRole('button',{name:'下一頁'}).click();
      await expect(cards).toHaveCount(1);
      await expect(home.getByRole('button',{name:'下一頁'})).toHaveCount(0);
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await expect(cards).toHaveCount(12);
      await home.getByRole('link',{name:'登入參與'}).first().click();
      await expect(page.locator('.login-card form')).toBeVisible();
      await expect(page).toHaveURL(/#shares\/[a-f0-9-]+$/);
      await page.goto(target!);
      await expect(page.getByText(/^公會長（首位分享者）：分享者 \d+ · 1 位成員 · 0 個主題$/)).toBeVisible();
      await expect(page.locator('main .btn-primary')).toHaveCount(1);
      await fits(page);
    }finally{
      await db.query('UPDATE share_endorsements SET withdrawn_at=now() WHERE share_id=ANY($1::uuid[])',[ids]);
      await db.query("UPDATE shares SET state='retracted',public_listed_at=NULL,listing_prompt_eligible=false WHERE share_id=ANY($1::uuid[])",[ids]);
      await db.query('DELETE FROM community_events WHERE event_id=$1',[event]);
    }
  });
  test('registration disabled keeps sign-in and hides join',async({page})=>{
    await page.route('**/api/v1/site',async route=>{
      const response=await route.fetch();
      await route.fulfill({response,json:{...await response.json(),registration_enabled:false}});
    });
    await page.goto('/');
    await expect(page.locator('.wall-auth')).toBeVisible();
    await expect(page.getByRole('button',{name:'免費加入'})).toHaveCount(0);
    await page.locator('.wall-auth button').click();
    await expect(page.locator('.login-card form')).toBeVisible();
  });
});
