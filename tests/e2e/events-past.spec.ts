import {randomUUID} from 'node:crypto';
import {test,expect,type Page} from './fixtures.js';
import {navigate,eventAppPath} from './navigation.js';

const widths=[{width:390,height:844},{width:820,height:1100},{width:1280,height:800}] as const;
const fits=(page:Page)=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);

test('members can open an ended event from the past list and the calendar',async({page,browser,e2eAuthPool,baseURL})=>{
  test.setTimeout(90_000);
  const id=randomUUID(),title=`過去共學 ${id.slice(0,8)}`,description='這場活動已經結束，仍可回來看說明。';
  const starts=new Date(Date.now()-45*24*60*60*1000),ends=new Date(starts.getTime()+2*60*60*1000);
  const months=(new Date().getFullYear()-starts.getFullYear())*12+(new Date().getMonth()-starts.getMonth());
  const monthLabel=starts.toLocaleDateString('zh-TW',{year:'numeric',month:'long'});
  await e2eAuthPool.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,state,visibility,event_kind)
    SELECT $1,community_id,user_id,$2,$3,$4,$5,'online','線上教室','published','open','other' FROM users WHERE email='maker@local.test'`,
  [id,title,description,starts.toISOString(),ends.toISOString()]);
  const anon=await browser.newContext({baseURL});
  try{
    await page.goto('/');
    await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
    await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
    await page.getByRole('button',{name:'登入',exact:true}).click();
    const eventsLoaded=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/events'&&!new URL(response.url()).search&&response.request().method()==='GET'&&response.status()===200);
    await navigate(page,'社群活動');
    // The shared harness also contains ended events from other feature specs.
    // Match this member's actual visible collection while retaining the owned event assertions.
    const visible=await (await eventsLoaded).json() as {items:{event_id:string;state:string;ends_at:string}[]};
    const ended=visible.items.filter(item=>item.state==='published'&&Date.parse(item.ends_at)<=Date.now());
    expect(ended.map(item=>item.event_id)).toContain(id);
    await expect(page.getByRole('heading',{name:'活動行事曆'})).toBeVisible();
    await expect(page.getByRole('table',{name:new Date().toLocaleDateString('zh-TW',{year:'numeric',month:'long'})})).toBeVisible();
    for(const size of widths){
      await page.setViewportSize(size);
      const past=page.getByRole('region',{name:'過去的活動'});
      await expect(past).toBeVisible();
      await expect(past.locator('summary')).toHaveCount(0);
      await expect(past.locator('.experience-heading span')).toHaveText(`${ended.length} 場`);
      await expect(past.getByRole('heading',{name:title})).toBeVisible();
      await expect(past.getByText('已結束').first()).toBeVisible();
      await expect(past.getByRole('button',{name:'我要參加',exact:true})).toHaveCount(0);
      await expect(past.getByRole('button',{name:'分享活動',exact:true})).toHaveCount(0);
      await expect(past.getByRole('button',{name:'報名',exact:true})).toHaveCount(0);
      const back=page.getByRole('button',{name:'上個月'});
      await expect(back).toBeEnabled();
      for(let step=0;step<months;step++)await back.click();
      const chip=page.getByRole('table',{name:monthLabel}).getByRole('button',{name:`${title}，已結束`});
      await expect(chip).toBeVisible();
      await expect(chip).toHaveAttribute('data-ended','true');
      expect(await chip.evaluate(element=>{
        const probe=document.createElement('span');
        probe.style.color=getComputedStyle(document.documentElement).getPropertyValue('--muted').trim();
        document.body.append(probe);
        const muted=getComputedStyle(probe).color;
        probe.remove();
        return getComputedStyle(element).color===muted;
      })).toBe(true);
      expect(await fits(page)).toBe(true);
      for(let step=0;step<months;step++)await page.getByRole('button',{name:'下個月'}).click();
    }
    await page.setViewportSize(widths[2]);
    let monthsBack=0;
    while(await page.getByRole('button',{name:'上個月'}).isEnabled()){
      await page.getByRole('button',{name:'上個月'}).click();
      monthsBack+=1;
      expect(monthsBack).toBeLessThanOrEqual(12);
    }
    expect(monthsBack).toBe(12);
    await expect(page.getByRole('button',{name:'上個月'})).toBeDisabled();
    for(let step=0;step<monthsBack;step++)await page.getByRole('button',{name:'下個月'}).click();
    for(let step=0;step<months;step++)await page.getByRole('button',{name:'上個月'}).click();
    await page.getByRole('table',{name:monthLabel}).getByRole('button',{name:`${title}，已結束`}).click();
    await expect(page).toHaveURL(new RegExp(`#explore/events/${id}$`));
    const detail=page.getByRole('region',{name:'活動專頁'});
    for(const size of widths){
      await page.setViewportSize(size);
      await expect(detail.getByRole('heading',{name:title})).toBeVisible();
      await expect(detail.getByText('已結束').first()).toBeVisible();
      await expect(detail.getByText(description)).toBeVisible();
      await expect(detail).toContainText('人報名');
      await expect(detail.getByRole('button',{name:'我要參加',exact:true})).toHaveCount(0);
      await expect(detail.getByRole('button',{name:'分享活動',exact:true})).toHaveCount(0);
      await expect(detail.getByRole('alert')).toHaveCount(0);
      expect(await fits(page)).toBe(true);
    }
    const publicPage=await anon.newPage();
    await publicPage.goto(eventAppPath(`/events/${id}`));
    for(const size of widths){
      await publicPage.setViewportSize(size);
      await expect(publicPage.getByRole('heading',{name:title})).toBeVisible();
      await expect(publicPage.getByText('已結束').first()).toBeVisible();
      await expect(publicPage.getByText(description)).toBeVisible();
      await expect(publicPage.getByText(/人已報名/)).toBeVisible();
      await expect(publicPage.getByRole('button',{name:'報名並寄送參與資料'})).toHaveCount(0);
      await expect(publicPage.getByRole('heading',{name:'報名活動'})).toHaveCount(0);
      await expect(publicPage.getByRole('alert')).toHaveCount(0);
      await expect(publicPage.getByText('活動目前無法公開查看')).toHaveCount(0);
      expect(await fits(publicPage)).toBe(true);
    }
  }finally{
    await anon.close();
    await e2eAuthPool.query('DELETE FROM community_events WHERE event_id=$1',[id]);
  }
});

test('an event crossing its start stays accessible to a registered member through the full calendar',async({page,e2eAuthPool})=>{
  await page.setViewportSize(widths[0]);
  const id=randomUUID(),title=`開始邊界 ${id.slice(0,8)}`,joinUrl='https://example.test/synthetic-room';
  const before=new Date(),starts=new Date(+before+60000),ends=new Date(+starts+3600000);
  await e2eAuthPool.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,
    mode,location,online_url,state,visibility,event_kind)
    SELECT $1,community_id,user_id,$2,'合成活動開始時間測試',$3,$4,'online','合成場地',$5,'published','workshop','other'
    FROM users WHERE email='reviewer@local.test'`,[id,title,starts,ends,joinUrl]);
  const rsvp=await e2eAuthPool.query(`INSERT INTO community_event_rsvps(rsvp_id,event_id,user_id,state)
    SELECT gen_random_uuid(),$1,user_id,'going' FROM users WHERE email='maker@local.test'`,[id]);
  try{
    expect(rsvp.rowCount).toBe(1);
    const anonymous=await page.request.get('/api/v1/events?view=recent');
    expect(anonymous.status()).toBe(401);
    expect(await anonymous.json()).not.toHaveProperty('items');
    await page.clock.setFixedTime(before);
    let homeRead=false;
    await page.route(url=>url.pathname==='/api/v1/events',async route=>{
      if(homeRead||route.request().method()!=='GET'||new URL(route.request().url()).searchParams.get('view')!=='recent')return route.continue();
      homeRead=true;
      const response=await route.fetch();
      expect(response.status()).toBe(200);
      expect(response.headers()['cache-control']).toBe('private, no-store');
      expect(response.headers()['vary'].split(',').map(value=>value.trim().toLowerCase())).toContain('cookie');
      expect(await response.json()).toEqual({view:'recent',items:expect.arrayContaining([{event_id:id,title,starts_at:starts.toISOString()}])});
      // Move the UI clock while the successful homepage fetch is still held.
      await e2eAuthPool.query("UPDATE community_events SET starts_at=now()-interval '1 second' WHERE event_id=$1",[id]);
      await page.clock.setFixedTime(new Date(+starts+1));
      await route.fulfill({response});
    });
    await page.goto('/');
    await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
    await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
    const loaded=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/events'&&new URL(r.url()).searchParams.get('view')==='recent'&&r.ok());
    await page.getByRole('button',{name:'登入',exact:true}).click();
    await loaded;
    await expect.poll(()=>page.evaluate(()=>Date.now())).toBe(+starts+1);
    await expect(page.getByRole('region',{name:'近期活動'}).getByRole('link',{name:title,exact:true})).toHaveAttribute('href',`/events/${id}`);
    const after=await page.request.get('/api/v1/events?view=recent');
    expect(after.ok()).toBe(true);
    expect((await after.json()).items).not.toEqual(expect.arrayContaining([expect.objectContaining({event_id:id})]));
    await navigate(page,'社群活動');
    const card=page.locator('.experience-card').filter({has:page.getByRole('heading',{name:title,exact:true})});
    await expect(card.getByText('進行中',{exact:true})).toBeVisible();
    await card.getByRole('link',{name:'查看活動',exact:true}).click();
    const detail=page.getByRole('region',{name:'活動專頁'});
    await expect(detail.getByRole('heading',{name:title,exact:true})).toBeVisible();
    await expect(detail.getByRole('link',{name:'開啟線上連結 ↗'})).toHaveAttribute('href',joinUrl);
    await expect(detail.getByRole('button',{name:'我要參加',exact:true})).toHaveCount(0);
  }finally{
    await e2eAuthPool.query('DELETE FROM community_event_rsvps WHERE event_id=$1',[id]);
    await e2eAuthPool.query('DELETE FROM community_events WHERE event_id=$1',[id]);
  }
});

test('the recent card still works with an API that returns the old full event list',async({page,e2eAuthPool})=>{
  await page.setViewportSize(widths[0]);
  const ids=[randomUUID(),randomUUID(),randomUUID()],tag=ids[0].slice(0,8);
  try{
    const rows=await e2eAuthPool.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,state,visibility,event_kind)
      SELECT f.id,u.community_id,u.user_id,$4||f.label,'Synthetic legacy feed',now()+f.minutes*interval '1 minute',
        now()+interval '1 hour','online','Synthetic location',f.state,'open','other' FROM users u CROSS JOIN
      (VALUES($1::uuid,' future',5,'published'),($2::uuid,' pending',1,'pending'),($3::uuid,' ongoing',-1,'published')) f(id,label,minutes,state)
      WHERE u.email='maker@local.test'`,[...ids,tag]);
    expect(rows.rowCount).toBe(3);
    await page.route(url=>url.pathname==='/api/v1/events'&&url.searchParams.get('view')==='recent',async route=>{
      const url=new URL(route.request().url());url.search='';
      const legacy=await route.fetch({url:url.href});
      expect(legacy.ok()).toBe(true);
      expect(await legacy.json()).toEqual({items:expect.arrayContaining(ids.map(event_id=>expect.objectContaining({event_id})))});
      await route.fulfill({response:legacy});
    });
    await page.goto('/');
    await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
    await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
    await page.getByRole('button',{name:'登入',exact:true}).click();
    const recent=page.getByRole('region',{name:'近期活動'});
    await expect(recent.getByRole('link',{name:tag+' future'})).toHaveAttribute('href',`/events/${ids[0]}`);
    await expect(recent.getByText(tag+' pending')).toHaveCount(0);
    await expect(recent.getByText(tag+' ongoing')).toHaveCount(0);
  }finally{
    await e2eAuthPool.query('DELETE FROM community_events WHERE event_id=ANY($1)',[ids]);
  }
});
