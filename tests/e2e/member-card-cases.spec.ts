import {randomUUID} from 'node:crypto';
import {test,expect} from './fixtures.js';
import {sampleGuildAnswers} from '../../modules/positioning/guild-questions.js';

test('guest sends a real card case and owner reads, replies and closes it at desktop/mobile widths',async({page,browser,baseURL})=>{
  test.setTimeout(90000);
  const origin=baseURL!;
  const headers={Origin:origin,'Content-Type':'application/json'};
  const registered=await page.request.post('/api/v1/auth/register',{headers,data:{email:`cardcase-${randomUUID()}@example.test`,nickname:'名片講師',password:'freedom-cases-browser-password'}});
  expect(registered.status()).toBe(201);const account=await registered.json();
  const auth={...headers,'X-CSRF-Token':account.csrf_token,'Idempotency-Key':randomUUID()};
  expect((await page.request.post('/api/v1/me/onboarding/quick-start',{headers:auth,data:{guild_keys:['guild_ai_vibe'],primary_guild_key:'guild_ai_vibe',confirmed:true,guild_answers:sampleGuildAnswers('guild_ai_vibe')}})).status()).toBe(200);
  const shared=await page.request.post('/api/v1/me/member-card-share',{headers:{...auth,'Idempotency-Key':randomUUID()},data:{enabled:true,include_avatar:false}});
  expect(shared.status()).toBe(200);const card=await shared.json();
  const guest=await browser.newContext({viewport:{width:390,height:844}}),visitor=await guest.newPage();
  try{
    await visitor.goto(origin+card.share_path+'#help');
    await expect(visitor.getByRole('heading',{name:'找 名片講師 幫忙'})).toBeVisible();
    await expect(visitor.getByText(/名片收到的聯絡/)).toHaveCount(0);
    await visitor.getByLabel('稱呼',{exact:true}).fill('需要幫忙的新人');
    await visitor.getByLabel('Email',{exact:true}).fill('newcomer@example.test');
    await visitor.getByLabel('想請教的問題',{exact:true}).fill('我希望把每週手動整理報表的流程自動化，想先了解怎麼開始。');
    let dropped=false;
    await visitor.route('**/api/v1/public/member-cards/*/cases',async route=>{if(!dropped){dropped=true;await route.fetch();await route.abort('failed');}else await route.continue();});
    await visitor.getByRole('button',{name:'送出聯絡',exact:true}).click();
    await expect(visitor.getByRole('button',{name:'重試原聯絡'})).toBeVisible();
    await visitor.getByRole('button',{name:'重試原聯絡'}).click();
    await expect(visitor.getByText(/聯絡已收下，案件編號/)).toBeVisible();
    expect(await visitor.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await visitor.screenshot({path:'test-results/card-case-390.png',fullPage:true});
    await page.setViewportSize({width:1440,height:900});
    let inboxReads=0;
    page.on('request',request=>{
      if(new URL(request.url()).pathname==='/api/v1/me/member-card-cases')inboxReads++;
    });
    const inbox=page.locator('summary').filter({hasText:'名片收到的聯絡'});
    await page.goto(card.share_path+'#help');
    await expect(inbox).toBeVisible();
    await expect(page.getByText(/newcomer@example.test/)).toHaveCount(0);
    expect(inboxReads).toBe(0);
    await inbox.click();
    await expect(page.getByRole('heading',{name:'名片收到的聯絡'})).toBeVisible();
    await expect(page.getByText('我希望把每週手動整理報表的流程自動化，想先了解怎麼開始。',{exact:true})).toBeVisible();
    expect(inboxReads).toBe(1);
    await expect(page.getByRole('link',{name:'Email 回覆：newcomer@example.test'})).toHaveAttribute('href','mailto:newcomer@example.test');
    await page.getByRole('button',{name:'標為已結案'}).click();
    await expect(page.getByRole('heading',{name:'需要幫忙的新人 · 已結案'})).toBeVisible();
    await inbox.click();
    await expect(page.getByText(/newcomer@example.test/)).toHaveCount(0);
    await page.reload();
    await expect(inbox).toBeVisible();
    await expect(page.getByText(/需要幫忙的新人/)).toHaveCount(0);
    await inbox.click();
    await expect(page.getByRole('heading',{name:'需要幫忙的新人 · 已結案'})).toBeVisible();
    for(const width of [1440,768,390]){await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:`test-results/card-case-owner-${width}.png`,fullPage:true});}
    const cases=await page.request.get('/api/v1/me/member-card-cases');const rows=(await cases.json()).items;expect(rows).toHaveLength(1);expect(rows[0].state).toBe('closed');
    expect((await page.request.post('/api/v1/me/member-card-share',{headers:{...auth,'Idempotency-Key':randomUUID(),'If-Match':`"${card.aggregate_version}"`},data:{enabled:false,include_avatar:false}})).status()).toBe(200);
    await page.goto('/#account');
    await expect(page.getByText(/newcomer@example.test/)).toHaveCount(0);
    await inbox.click();
    await expect(page.getByRole('heading',{name:'需要幫忙的新人 · 已結案'})).toBeVisible();
  }finally{await guest.close();}
});
