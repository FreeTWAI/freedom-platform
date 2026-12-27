import {randomUUID} from 'node:crypto';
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
  test.use({discoveryOn:true});
  for(const width of [1280,390,320])test(`guest wall, return links, focus and pagination at ${width}px`,async({page,e2eAuthPool:db})=>{
    const organizer=DEMO_USERS[0].user_id;
    const event=randomUUID();
    await db.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,state,visibility,event_kind)
      VALUES($1,$2,$3,'公開作品交流會','合成活動',now()+interval '1 hour',now()+interval '2 hours','online','線上','published','open','other')`,[event,DEMO_COMMUNITY,organizer]);
    const ids=(await db.query(`WITH added AS (
      INSERT INTO shares(community_id,kind,canonical_key,canonical_url,title,first_sharer_user_id,created_at,public_listed_at,listing_prompt_eligible)
      SELECT $1,'link','url:'||md5(gen_random_uuid()::text)||md5(i::text),'https://example.org/'||i,'公開分享 '||i,$2,now()-interval '2 days',now(),false
      FROM generate_series(1,13) i RETURNING share_id
    ) INSERT INTO share_endorsements(share_id,user_id) SELECT share_id,$2 FROM added RETURNING share_id`,[DEMO_COMMUNITY,organizer])).rows.map(r=>r.share_id);
    try{
      await page.setViewportSize({width,height:844});
      await page.goto('/');
      const home=page.locator('.guest-wall'),auth=home.locator('.wall-auth');
      await expect(home.locator('h1')).toHaveText('讓你的商品、作品和技術，找到合作夥伴。');
      await expect(home.locator('.login-entry-logo')).toBeVisible();
      await expect(home.locator('form')).toHaveCount(0);
      await expect(home.locator(`a[href="/events/${event}"]`)).toBeVisible();
      await expect(home.locator('a[href^="/development/skills/"]').first()).toBeVisible();
      const cards=home.locator('a[href^="/s/"]');
      await expect(cards).toHaveCount(12);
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
