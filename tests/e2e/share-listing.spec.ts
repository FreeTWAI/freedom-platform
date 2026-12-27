import {randomUUID} from 'node:crypto';
import {test} from './discovery-fixture.js';
import {expect,type Locator,type Page} from './fixtures.js';
import {DEMO_COMMUNITY,DEMO_USERS,DEMO_PASSWORD} from '../../packages/testing/seed.js';

test.use({discoveryOn:true});
const disclosure='訪客可在首頁與分享頁看到標題、連結和你的顯示名稱';

async function fits(page:Page,element:Locator){
  for(const width of [1280,320,390]){
    await page.setViewportSize({width,height:844});
    await expect(element).toBeVisible();
    expect(await element.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().right<=innerWidth)).toBe(true);
  }
}

async function login(page:Page,index:number){
  await page.goto('/');
  await page.locator('.wall-auth').getByRole('button',{name:'登入',exact:true}).click();
  await page.getByLabel('電子郵件',{exact:true}).fill(DEMO_USERS[index].email);
  await page.getByLabel('密碼',{exact:true}).fill(DEMO_PASSWORD);
  await page.locator('.login-card form button[type=submit]').click();
  await expect(page.locator('.home-timeline')).toBeVisible();
}

test('only link drafts show the listing choice and the first sharer can change it after publishing',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await login(page,0);
  const open=page.getByRole('button',{name:'分享或提交',exact:true});
  await open.click();
  const box=page.getByRole('dialog',{name:'分享',exact:true});
  const toggle=box.getByLabel('公開列在首頁');
  await expect(toggle).toBeChecked();
  await expect(box.locator('.listing-toggle')).toContainText(disclosure);
  await fits(page,box.locator('.listing-toggle'));
  await box.getByRole('button',{name:'貼文',exact:true}).click();
  await expect(toggle).toHaveCount(0);
  await box.getByRole('button',{name:'網址',exact:true}).click();
  await toggle.uncheck();
  await page.route('**/api/v1/shares/preview',async route=>{
    expect(route.request().postDataJSON()).not.toHaveProperty('public_listed');
    await route.fulfill({status:422,json:{code:'preview_unavailable'}});
  });
  await box.getByLabel('貼上連結').fill('https://example.org/'+randomUUID());
  await box.getByLabel('分享標題').fill('我的新分享');
  await box.getByRole('button',{name:'關閉'}).click();
  await open.click();
  await expect(toggle).not.toBeChecked();
  await expect(box.getByLabel('分享標題')).toHaveValue('我的新分享');
  const created=()=>page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/api/v1/shares');
  const publish=box.getByRole('button',{name:'發布',exact:true});
  const [unlisted]=await Promise.all([created(),publish.click()]);
  expect(unlisted.postDataJSON().public_listed).toBe(false);
  await page.getByRole('link',{name:'看分享頁',exact:true}).click();
  const control=page.locator('.share-page').getByLabel('公開列在首頁');
  await expect(control).toBeVisible();
  await expect(control).not.toBeChecked();
  await control.click();
  await expect(control).toBeChecked();
  await page.reload();
  await expect(control).toBeChecked();
  await control.click();
  await expect(control).not.toBeChecked();
  await open.click();
  await expect(toggle).toBeChecked();
  await box.getByLabel('貼上連結').fill('https://example.org/'+randomUUID());
  await box.getByLabel('分享標題').fill('公開分享');
  const [listed]=await Promise.all([created(),publish.click()]);
  expect(listed.postDataJSON().public_listed).toBe(true);
  expect((await listed.response())?.status()).toBe(200);
});

for(const [index,choice] of [[1,'全部公開列出'],[2,'先不要']] as const)test(`prompt persists ${choice}`,async({page,e2eAuthPool:db})=>{
  const user=DEMO_USERS[index].user_id,count=index===1?4:1;
  const ids=(await db.query(`WITH added AS (
    INSERT INTO shares(community_id,kind,canonical_key,canonical_url,title,first_sharer_user_id,created_at)
    SELECT $1,'link','url:'||md5(gen_random_uuid()::text)||md5(i::text),'https://example.org/legacy/'||i,
      '過去的分享 '||i,$2,now()+i*interval '1 microsecond' FROM generate_series(1,$3::int) i RETURNING share_id
  ) INSERT INTO share_endorsements(share_id,user_id) SELECT share_id,$2 FROM added RETURNING share_id`,
  [DEMO_COMMUNITY,user,count])).rows.map(row=>row.share_id);
  try{
    await login(page,index);
    const card=page.locator('.listing-prompt');
    await expect(card).toContainText(`你有 ${count} 個分享還沒公開列出`);
    await expect(card.locator('h2 + p')).toHaveText(count===1?'過去的分享 1':'過去的分享 4、過去的分享 3和過去的分享 2等 4 個');
    await fits(page,card);
    await expect(card).toContainText(disclosure);
    await card.getByRole('button',{name:choice}).click();
    await expect(card).toHaveCount(0);
    await expect(page.locator('.home-timeline')).toBeFocused();
    const result=await db.query('SELECT public_listed_at IS NOT NULL AS listed FROM shares WHERE share_id=ANY($1::uuid[])',[ids]);
    expect(result.rows.map(row=>row.listed)).toEqual(Array(count).fill(index===1));
    const read=page.waitForResponse(r=>r.url().endsWith('/me/share-listing'));
    await page.reload();
    expect(await (await read).json()).toEqual({pending_count:0,pending_titles:[],snapshot:null});
    await expect(card).toHaveCount(0);
  }finally{
    await db.query('UPDATE share_endorsements SET withdrawn_at=now() WHERE share_id=ANY($1::uuid[])',[ids]);
    await db.query("UPDATE shares SET state='retracted',public_listed_at=NULL,listing_prompt_eligible=false WHERE share_id=ANY($1::uuid[])",[ids]);
    await db.query('UPDATE users SET share_listing_prompt_decided_at=NULL WHERE user_id=$1',[user]);
  }
});
