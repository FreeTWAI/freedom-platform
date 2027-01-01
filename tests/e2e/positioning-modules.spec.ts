import { DEMO_PASSWORD, DEMO_USERS } from '../../packages/testing/seed.js';
import { navigate } from './navigation.js';
import { test,expect,type Page } from './fixtures.js';
async function login(page:Page){await page.goto('/');await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');await page.getByRole('button',{name:'登入',exact:true}).click();await expect(page.getByRole('button',{name:'設定',exact:true})).toBeVisible();}
async function expectSinglePositioningFlow(page:Page){
  await expect(page.getByRole('heading',{name:'我的定位結果',exact:true})).toBeVisible();
  await expect(page.locator('.positioning-panel form:visible')).toHaveCount(0);
  await expect(page.getByText(/合作偏好|想探索的職業方向/)).toHaveCount(0);
  await expect(page.getByLabel('搜尋職業方向')).toHaveCount(0);
  await expect(page.getByLabel('我現在想完成的事')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'保存合作偏好',exact:true})).toHaveCount(0);
}

const assessmentHash='#guilds/guild_talent_direction/tools/assessment';
async function signInForDirectVisit(page:Page,baseURL:string){
  const user=DEMO_USERS[0];
  const response=await page.request.post('/api/v1/auth/login',{
    headers:{Origin:new URL(baseURL).origin},data:{email:user.email,password:DEMO_PASSWORD},
  });
  expect(response.status()).toBe(200);
  return user;
}

type MeasuredWindow = typeof window & {shift: number};

function observeShifts(){
  const measured=window as MeasuredWindow;
  measured.shift=0;
  new PerformanceObserver(list=>{
    for(const entry of list.getEntries()){
      const shift=entry as PerformanceEntry & {hadRecentInput:boolean;value:number};
      if(!shift.hadRecentInput)measured.shift+=shift.value;
    }
  }).observe({type:'layout-shift',buffered:true});
}

async function paint(page:Page){
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
}

for(const [title,hash,read,ready] of [
  ['職業公會','#guilds','guilds/directory?projection=cards','.guild-card'],
  ['我的定位',assessmentHash,'assessment-definition?projection=labels','.positioning-result'],
] as const){
  test(`${title} stays still on a cold phone visit`,async({page,baseURL})=>{
    await page.setViewportSize({width:390,height:844});
    const user=await signInForDirectVisit(page,baseURL!);
    await page.addInitScript(observeShifts);
    await page.route('**/api/v1/site?projection=flags',async route=>{
      const response=await route.fetch();
      await route.fulfill({response,json:{...await response.json(),demo_accounts_enabled:false}});
    });
    let cards=0,assessments=0;
    page.on('request',request=>{
      const path=new URL(request.url()).pathname;
      if(path===`/api/v1/members/${user.user_id}`)cards++;
      if(path==='/api/v1/me/onboarding')assessments++;
    });
    // Paint the loading state even on loopback, then let the result replace it.
    let release!:()=>void;
    const held=new Promise<void>(resolve=>{release=resolve;});
    await page.route(`**/api/v1/${read}`,async route=>{await held;await route.continue();});
    await page.goto(`/${hash}`);
    await expect(page.getByText(`正在載入${title==='我的定位'?'你的定位結果':title}…`)).toBeVisible();
    if(title==='我的定位')await expect(page.getByRole('button',{name:'更新題目與已儲存答案'})).toBeEnabled();
    await paint(page);
    release();
    await expect(page.locator(ready).first()).toBeVisible();
    if(title==='我的定位'){
      expect.soft(cards).toBe(1);
      expect.soft(assessments).toBe(1);
    }
    await paint(page);
    expect(await page.evaluate(()=>(window as MeasuredWindow).shift)).toBeLessThan(0.05);
  });
}

test('positioning actions stay in place when skill badges arrive late on a phone',async({page,baseURL})=>{
  await page.setViewportSize({width:390,height:844});
  const user=await signInForDirectVisit(page,baseURL!);
  const guild={guild_key:'guild_marketing',name:'成長與行銷公會'};
  const book={book_id:'positioning-example',title:'測試技能書',guild_keys:[guild.guild_key]};
  await page.route(`**/api/v1/members/${user.user_id}`,async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),primary_guild:guild}});
  });
  await page.route('**/api/v1/me/onboarding',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),skill_books:[book]}});
  });
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/v1/skills/discovery',async route=>{
    const response=await route.fetch();
    await held;
    await route.fulfill({response,json:{...await response.json(),books:[{
      book_id:book.book_id,published_at:null,official_guild_keys:book.guild_keys,official_guilds:[guild],
      is_new_today:false,week_rank:2,month_rank:1,week_stars:2,month_stars:7,
    }]}});
  });
  await page.goto(`/${assessmentHash}`);
  const actions=page.locator('.positioning-result-next');
  const buttons=actions.getByRole('button');
  const positions=()=>buttons.evaluateAll(nodes=>nodes.map(node=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return {x,y,width,height};
  }));
  await expect(buttons).toHaveText(['前往我的公會','閱讀我的技能書']);
  await expect(actions.locator('.skill-badge')).toHaveCount(0);
  await paint(page);
  const before=await positions();
  release();
  await expect(actions.locator('.skill-badge')).toHaveCount(3);
  await paint(page);
  expect(await positions()).toEqual(before);
  await page.setViewportSize({width:320,height:844});
  expect(await actions.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
});

test('positioning refreshes both reads on return without a profile event, and on profile updates',async({page,baseURL})=>{
  const user=await signInForDirectVisit(page,baseURL!);
  let title='首次載入',assessments=0;
  await page.route(`**/api/v1/members/${user.user_id}`,async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),positioning_title:title}});
  });
  await page.route('**/api/v1/me/onboarding',async route=>{
    assessments++;
    await route.continue();
  });
  const role=page.locator('.positioning-result-role');
  await page.goto(`/${assessmentHash}`);
  await expect(role).toHaveText(title);
  expect(assessments).toBe(1);
  await page.evaluate(()=>{location.hash='guilds';});
  await expect(page.locator('.guild-card').first()).toBeVisible();
  title='其他分頁已修改';
  await page.goBack();
  await expect(role).toHaveText(title);
  expect(assessments).toBe(2);
  title='名片已更新';
  await page.evaluate(()=>window.dispatchEvent(new Event('freedom-profile-updated')));
  await expect(role).toHaveText(title);
  expect(assessments).toBe(3);
});

test('a failed header card is shared once and positioning retries both reads',async({page,baseURL})=>{
  const user=await signInForDirectVisit(page,baseURL!);
  let cards=0,assessments=0;
  await page.route(`**/api/v1/members/${user.user_id}`,route=>++cards===1?route.abort():route.continue());
  await page.route('**/api/v1/me/onboarding',route=>{assessments++;return route.continue();});
  await page.goto(`/${assessmentHash}`);
  await expect(page.getByRole('button',{name:'重新載入定位結果'})).toBeVisible();
  expect([cards,assessments]).toEqual([1,1]);
  await page.getByRole('button',{name:'重新載入定位結果'}).click();
  await expectSinglePositioningFlow(page);
  expect([cards,assessments]).toEqual([2,2]);
});

test('positioning has one assessment entry and guild membership remains independently editable',async({page})=>{
  await login(page);await navigate(page, '我的定位');
  await expectSinglePositioningFlow(page);
  await expect(page.locator('.positioning-panel form')).toHaveCount(0);
  const assessment=await (await page.request.get('/api/v1/me/onboarding')).json();
  const start=page.getByRole('button',{name:assessment.completed?'重新探索定位':'開始探索我的定位',exact:true});
  await expect(start).toHaveCount(1);await start.click();
  await expect(page.getByRole('heading',{name:'你喜歡怎麼做事？',exact:true})).toBeVisible();
  await expect(page.getByRole('list',{name:'定位進度',exact:true}).getByRole('listitem')).toHaveCount(5);
  await page.getByRole('button',{name:'返回我的定位',exact:true}).click();
  await expectSinglePositioningFlow(page);
  await expect(page.locator('.positioning-panel form')).toHaveCount(1);
  await expect(page.locator('.positioning-panel form')).toBeHidden();
  const resume=page.getByRole('button',{name:'繼續本頁的定位草稿',exact:true});
  await expect(resume).toBeFocused();await resume.click();
  await expect(page.getByRole('heading',{name:'你喜歡怎麼做事？',exact:true})).toBeVisible();
  await expect(page.locator('.positioning-panel form:visible')).toHaveCount(1);
  await page.getByRole('button',{name:'返回我的定位',exact:true}).click();
  await expectSinglePositioningFlow(page);
  await navigate(page, '職業公會');
  const card=page.locator('.guild-card').filter({has:page.getByRole('button',{name:/^加入/})}).first();
  const guildName=await card.getByRole('heading').innerText();
  await card.getByRole('button',{name:`加入${guildName}`,exact:true}).click();
  const joinedCard=page.getByRole('article',{name:guildName,exact:true});
  const settings=joinedCard.locator('.guild-membership-settings');
  const summary=settings.locator('summary');
  const leave=joinedCard.getByRole('button',{name:`退出${guildName}`,exact:true});
  await expect(summary).toBeVisible();
  await expect(settings).toHaveJSProperty('open',false);
  await expect(leave).toBeHidden();
  await summary.click();
  await expect(leave).toBeVisible();
  await expect(leave).toBeEnabled();
  await page.reload();
  await expect(summary).toBeVisible();
  await expect(settings).toHaveJSProperty('open',false);
  await summary.click();
  await leave.click();
  await expect(page.getByRole('button',{name:`加入${guildName}`,exact:true})).toBeVisible();
  await page.screenshot({path:'test-results/guilds-desktop.png',fullPage:true});
});

test('result-only positioning fits a phone and retries its authoritative assessment',async({page})=>{
  await page.setViewportSize({width:390,height:844});await login(page);
  await page.route('**/api/v1/me/onboarding',route=>route.abort());
  await navigate(page, '我的定位');
  await expect(page.getByRole('alert')).toContainText('定位結果暫時無法載入');
  await expect(page.locator('.positioning-panel form')).toHaveCount(0);
  await page.unroute('**/api/v1/me/onboarding');
  await page.getByRole('button',{name:'重新載入定位結果',exact:true}).click();
  await expectSinglePositioningFlow(page);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'test-results/positioning-phone.png',fullPage:true});
  await page.route('**/api/v1/guilds/directory?projection=cards',route=>route.abort());
  await navigate(page, '職業公會');
  await expect(page.getByRole('alert')).toContainText('無法連線');
});
