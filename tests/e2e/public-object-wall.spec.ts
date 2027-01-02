import {randomUUID} from 'node:crypto';
import type {PublicObjectWall as WallData} from '../../packages/shared/community-discovery.js';
import {listedLinks,wall} from '../runtime/public-wall-fixture.js';
import {test} from './discovery-fixture.js';
import {expect,type Page,type Route} from './fixtures.js';
import {DEMO_COMMUNITY,DEMO_USERS} from '../../packages/testing/seed.js';

function wallPage(title:string,next_cursor:string|null=null):WallData{
  return {
    events:{state:'ready',items:[]},repositories:{state:'ready',items:[]},
    shares:{state:'ready',next_cursor,items:[{
      path:'/s/'+randomUUID(),title,domain:'github.com',object_type:'repository',leader_name:'Demo Owner',
      member_count:1,topic_count:0,reshare_count:0,created_at:'2026-12-24T05:52:00.000000Z',preview_image_url:null,
    }]},
  };
}

async function holdWall(page:Page,suffix=''){
  let hold!:(route:Route)=>void;
  const pending=new Promise<Route>(resolve=>{hold=resolve;});
  await page.route('**'+wall+suffix,route=>hold(route),{times:1});
  return {pending};
}

async function paint(page:Page){
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}

async function fits(page:Page){
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
}

// Sum of the layout shifts since navigation that no recent input explains.
async function shifted(page:Page){
  return page.evaluate(async()=>{
    let score=0;
    const observer=new PerformanceObserver(list=>{
      for(const entry of list.getEntries() as (PerformanceEntry & {hadRecentInput:boolean;value:number})[])
        if(!entry.hadRecentInput)score+=entry.value;
    });
    observer.observe({type:'layout-shift',buffered:true});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    observer.disconnect();
    return score;
  });
}

test('OFF keeps the landing and requests no wall',async({page})=>{
  let requests=0;
  const boot:string[]=[];
  page.on('request',r=>{
    if(r.url().includes('/community-discovery/wall'))requests++;
    const {pathname,search}=new URL(r.url());
    if(['/api/v1/site','/api/v1/community'].includes(pathname))boot.push(pathname+search);
  });
  await page.goto('/');
  await expect(page.locator('.login-layout form')).toBeVisible();
  await expect(page.locator('.guest-wall')).toHaveCount(0);
  expect(requests).toBe(0);
  expect(boot).toEqual(['/api/v1/site?projection=flags']);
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
      const last=await cards.first().getAttribute('href');
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await paint(page);
      await expect(cards).toHaveCount(1);
      await expect(cards.first()).toHaveAttribute('href',last!);
      await expect(home.getByRole('button',{name:'下一頁'})).toHaveCount(0);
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
  test('an older server returning the full site still opens the wall without retrying',async({page})=>{
    const reads:string[]=[];
    await page.route('**/api/v1/site**',async route=>{
      const url=new URL(route.request().url());
      reads.push(url.pathname+url.search);
      url.search='';
      const response=await route.fetch({url:url.href});
      expect((await response.json()).community).toBeTruthy();
      await route.fulfill({response});
    });
    await page.goto('/');
    await expect(page.locator('.guest-wall')).toBeVisible();
    await expect(page.getByRole('button',{name:'免費加入'})).toBeVisible();
    expect(reads).toEqual(['/api/v1/site?projection=flags']);
  });

  test('registration disabled keeps sign-in and hides join',async({page})=>{
    await page.route('**/api/v1/site?projection=flags',async route=>{
      const response=await route.fetch();
      await route.fulfill({response,json:{...await response.json(),registration_enabled:false}});
    });
    await page.goto('/');
    await expect(page.locator('.wall-auth')).toBeVisible();
    await expect(page.getByRole('button',{name:'免費加入'})).toHaveCount(0);
    await page.locator('.wall-auth button').click();
    await expect(page.locator('.login-card form')).toBeVisible();
  });

  for(const width of [390,1366])for(const shape of ['current','empty','long']){
    test(`stable first wall at ${width}px with ${shape} content`,async({page})=>{
      await page.setViewportSize({width,height:width===390?844:768});
      const {pending}=await holdWall(page);
      await page.goto('/');
      const route=await pending;
      const home=page.locator('.guest-wall');
      await expect(home.locator('header .login-entry-logo')).toBeVisible();
      await expect(home.getByRole('heading',{level:1})).toHaveText('讓你的商品、作品和技術，找到合作夥伴。');
      // Check actionability without creating a recent-input exemption for the shift measurement.
      for(const name of ['登入','免費加入'])await home.getByRole('button',{name,exact:true}).click({trial:true});
      await expect(home.getByRole('status')).toHaveText('載入中…');
      await expect(home.locator('.wall-section,.platform-purpose,.login-more,.wall-footer')).toHaveCount(0);
      const before=await home.boundingBox();
      expect(before?.width).toBe(Math.min(width,1200));
      const data=wallPage('demo/Workshop_sample');
      if(shape==='empty')data.shares.items=[];
      else{
        data.repositories=(await (await route.fetch()).json()).repositories;
        expect(data.repositories?.items).toHaveLength(6);
        if(shape==='long'){
          const title='自由工坊'.repeat(30);
          data.events={state:'ready',items:[{path:'/events/'+randomUUID(),title,starts_at:'2099-01-10T15:00:00.000Z'}]};
          data.repositories!.items[0].title=title;
          data.shares.items[0].title=title;
        }
      }
      await route.fulfill({json:data});
      await expect(home.locator('.wall-section')).toHaveCount(3);
      await expect(home.locator('.wall-footer')).toBeVisible();
      await expect(home.locator('.platform-purpose,.login-more')).toHaveCount(2);
      await expect(home.locator('.wall-item')).toHaveCount(shape==='empty'?0:shape==='current'?7:8);
      expect((await home.boundingBox())?.width).toBe(before!.width);
      await fits(page);
      expect(await shifted(page)).toBe(0);
    });
  }

  // The banner of a demonstration site must not arrive above a boot line that is already painted.
  for(const first of ['flags','session'] as const){
    test(`stable boot at 390px when the ${first} read answers first`,async({page})=>{
      await page.setViewportSize({width:390,height:844});
      const hold=async(path:string)=>{
        let open!:()=>void;
        const gate=new Promise<void>(resolve=>{open=resolve;});
        await page.route('**'+path,async route=>{await gate;await route.continue();});
        return async()=>{
          const answered=page.waitForResponse('**'+path);
          open();
          await (await answered).finished();
          await paint(page);
        };
      };
      const release={flags:await hold('/api/v1/site?projection=flags'),session:await hold('/api/v1/session/optional')};
      await page.goto('/');
      await expect(page.locator('.centered')).toHaveText('正在確認登入狀態…');
      await paint(page);
      await release[first]();
      await release[first==='flags'?'session':'flags']();
      await expect(page.locator('.demo-banner')).toBeVisible();
      await expect(page.locator('.guest-wall .wall-footer')).toBeVisible();
      expect(await shifted(page)).toBe(0);
    });
  }

  test('both auth actions work before the first wall response',async({page})=>{
    const {pending}=await holdWall(page);
    await page.goto('/');
    const route=await pending;
    for(const name of ['登入','免費加入']){
      await page.locator('.wall-auth').getByRole('button',{name,exact:true}).click();
      await expect(page.locator('#wall-login').getByLabel('電子郵件',{exact:true})).toBeFocused();
      await expect(page.locator('.wall-footer')).toHaveCount(0);
      if(name==='登入')await page.keyboard.press('Escape');
    }
    await route.fulfill({json:wallPage('回應完成')});
    await expect(page.locator('.wall-footer')).toBeVisible();
    await expect(page.locator('#wall-login form')).toBeVisible();
  });

  test('only a persisted pageshow starts a second wall read',async({page})=>{
    let reads=0;
    await page.route('**'+wall,route=>route.fulfill({json:wallPage('讀取 '+(++reads))}));
    await page.goto('/');
    await expect(page.getByText('讀取 1',{exact:true})).toBeVisible();
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow')));
    await paint(page);
    expect(reads).toBe(1);
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
    await expect(page.getByText('讀取 2',{exact:true})).toBeVisible();
    expect(reads).toBe(2);
  });

  test('a background read keeps content and scroll, coalesces triggers and fails silently',async({page})=>{
    await page.setViewportSize({width:390,height:600});
    let reads=0;
    page.on('request',r=>{if(r.url().endsWith(wall))reads++;});
    await page.route('**'+wall,route=>route.fulfill({status:503}));
    await page.route('**'+wall,route=>route.fulfill({json:wallPage('舊分享')}),{times:1});
    await page.goto('/');
    await expect(page.getByRole('link',{name:'舊分享',exact:true})).toBeVisible();
    const y=await page.evaluate(()=>{window.scrollTo(0,document.body.scrollHeight);return scrollY;});
    expect(y).toBeGreaterThan(0);
    const {pending}=await holdWall(page);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    const route=await pending;
    await page.evaluate(()=>{
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await paint(page);
    expect(reads).toBe(2);
    await expect(page.getByRole('link',{name:'舊分享',exact:true})).toBeVisible();
    expect(await page.evaluate(()=>scrollY)).toBe(y);
    await route.fulfill({json:wallPage('新分享')});
    await expect(page.getByRole('link',{name:'新分享',exact:true})).toBeVisible();
    await expect(page.getByRole('link',{name:'舊分享',exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>scrollY)).toBe(y);
    const failed=page.waitForResponse('**'+wall);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    expect((await failed).status()).toBe(503);
    await paint(page);
    await expect(page.getByRole('link',{name:'新分享',exact:true})).toBeVisible();
    await expect(page.locator('.guest-wall [role=status]')).toHaveCount(0);
    expect(reads).toBe(3);
  });

  test('next page supersedes a held refresh and retains its boundary on focus',async({page})=>{
    let reads=0;
    page.on('request',r=>{if(r.url().includes(wall))reads++;});
    await page.route('**'+wall,route=>route.fulfill({json:wallPage('第一筆','next')}));
    await page.route('**'+wall+'?cursor=next',route=>route.fulfill({json:wallPage('第二筆')}));
    await page.goto('/');
    const next=page.getByRole('button',{name:'下一頁'});
    await expect(next).toBeVisible();
    const {pending}=await holdWall(page);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    const held=await pending;
    await next.click();
    await expect(page.getByText('第二筆',{exact:true})).toBeVisible();
    await held.fulfill({json:wallPage('過期回應')});
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await paint(page);
    expect(reads).toBe(3);
    await expect(page.getByText('第二筆',{exact:true})).toBeVisible();
  });

  test('first load times out at ten seconds and can be retried',async({page})=>{
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now()+1000));
    await page.route('**'+wall,r=>r.fulfill({json:wallPage('重試成功')}));
    const {pending}=await holdWall(page);
    await page.goto('/');
    await pending;
    await page.clock.fastForward(9999);
    await expect(page.locator('.guest-wall [role=status]')).toHaveText('載入中…');
    await page.clock.fastForward(1);
    await expect(page.getByText('暫時無法載入。',{exact:true})).toHaveCount(3);
    await expect(page.locator('.wall-footer')).toBeVisible();
    await page.getByRole('button',{name:'再試一次'}).first().click();
    await expect(page.getByText('重試成功')).toBeVisible();
  });

  test('a background timeout is silent and a next-page timeout retries its cursor',async({page})=>{
    await page.clock.install();
    await page.route('**'+wall+'*',route=>route.fulfill({json:route.request().url().includes('?cursor=next')
      ?wallPage('下一筆'):wallPage('原本分享','next')}));
    await page.goto('/');
    await expect(page.getByText('原本分享')).toBeVisible();
    const {pending:background}=await holdWall(page);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await background;
    await page.clock.fastForward(10000);
    await paint(page);
    await expect(page.getByText('原本分享')).toBeVisible();
    await expect(page.locator('.guest-wall [role=status]')).toHaveCount(0);
    const {pending:next}=await holdWall(page,'?cursor=next');
    await page.getByRole('button',{name:'下一頁'}).click();
    await next;
    await page.clock.fastForward(10000);
    await expect(page.getByText('暫時無法載入。',{exact:true})).toHaveCount(1);
    await page.getByRole('button',{name:'再試一次'}).click();
    await expect(page.getByText('下一筆')).toBeVisible();
  });
});
