import { test, expect } from './fixtures.js';
import type { Page } from '@playwright/test';
import type { Pool } from 'pg';
import { DEMO_USERS, DEMO_PASSWORD } from '../../packages/testing/seed.js';
import { navigate } from './navigation.js';
import { gzipSync } from 'node:zlib';

const labelsUrl=(url:URL)=>url.pathname==='/api/v1/guilds/directory'&&url.search==='?projection=labels';

async function signIn(page: Page, index: number) {
  await page.route(url => !['127.0.0.1', 'localhost'].includes(url.hostname), route => route.abort());
  await page.goto('/#home');
  await page.getByLabel('電子郵件', { exact: true }).fill(DEMO_USERS[index].email);
  await page.getByLabel('密碼', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: '登入', exact: true }).click();
  await expect(page.getByRole('button', { name: /^(想分享什麼？|繼續編輯你的貼文…|繼續確認剛才的貼文…) 建立貼文$/ })).toBeVisible();
}

async function createObject(pool: Pool) {
  const id = crypto.randomUUID();
  await pool.query(`INSERT INTO shares(share_id,community_id,kind,canonical_key,canonical_url,title,first_sharer_user_id)
    SELECT $1,community_id,'link',$2,$3,$4,user_id FROM users WHERE user_id=$5`,
    [id, id, `https://example.com/${id}`, `合成分享 ${id}`, DEMO_USERS[0].user_id]);
  return id;
}

test('Explore reads only ordered guild labels, while the guild directory still reads full records at 390px',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await signIn(page,0);
  let fullReads=0,labelsReads=0;
  page.on('request',request=>{
    const url=new URL(request.url());if(url.pathname!=='/api/v1/guilds/directory')return;
    if(labelsUrl(url))labelsReads++;else if(!url.search)fullReads++;
  });
  const labelsResponse=page.waitForResponse(response=>labelsUrl(new URL(response.url())));
  await page.goto('/#explore');
  const res=await labelsResponse;expect(res.status()).toBe(200);
  const bytes=await res.body(),labels=JSON.parse(bytes.toString()) as {items:{guild_key:string;name:string}[]};
  for(const item of labels.items)expect(Object.keys(item).sort()).toEqual(['guild_key','name']);
  await expect(page.getByLabel('分享公會',{exact:true}).locator('option')).toHaveText(['全部',...labels.items.map(item=>item.name)]);
  expect(labelsReads).toBe(1);expect(fullReads).toBe(0);
  const fullResponse=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/api/v1/guilds/directory'&&!url.search;});
  await navigate(page,'職業公會');const full=await fullResponse;expect(full.status()).toBe(200);
  const fullBytes=await full.body(),rich=JSON.parse(fullBytes.toString()) as {items:{guild_key:string;name:string;skill_books:unknown[]}[]};
  expect(rich.items.every(item=>Array.isArray(item.skill_books))).toBe(true);
  expect(labels.items).toEqual(rich.items.map(({guild_key,name})=>({guild_key,name})));
  await expect(page.locator('.guild-card').first()).toBeVisible();
  expect(bytes.length).toBeLessThan(fullBytes.length/10);
  console.log(JSON.stringify({guildLabels:labels.items.length,fullDecoded:fullBytes.length,labelsDecoded:bytes.length,fullGzip:gzipSync(fullBytes,{level:6}).length,labelsGzip:gzipSync(bytes,{level:6}).length}));
});
test('a failed category save reloads the stored selection once', async ({ page, e2eAuthPool }) => {
  const id = await createObject(e2eAuthPool);
  await signIn(page, 0);
  let reads = 0;
  await page.route(`**/shares/${id}/community`, route => { reads++; return route.continue(); });
  await page.route(`**/shares/${id}/category`, route => route.fulfill({ status: 403, contentType: 'application/problem+json',
    json: { status: 403, code: 'object_leader_required', detail: '只有這個分享的公會長可以調整分類。' } }));
  await page.goto('/#shares/' + id);
  const control = page.getByLabel('分享分類', { exact: true });
  await control.selectOption('guild_marketing');
  await page.getByRole('button', { name: '儲存分類', exact: true }).click();
  await expect(control).toHaveValue('');
  expect(reads).toBe(2);
});

test('object list shows bare guild keys when the directory fails and retries on the next read', async ({ page }) => {
  await signIn(page, 0);
  const item = { share_id: crypto.randomUUID(), title: '合成分類遊戲', guild_key: 'guild_marketing', object_type: 'game' };
  await page.route(url => url.pathname === '/api/v1/shares', route => route.fulfill({ json: { items: [item], next_offset: null } }));
  await page.route(labelsUrl, route => route.fulfill({ status: 500, json: {} }), { times: 1 });
  await page.goto('/#explore');
  const list = page.getByRole('region', { name: '大家的分享', exact: true });
  await expect(list.getByRole('link', { name: item.title })).toBeVisible();
  await expect(list.getByText(item.guild_key, { exact: true })).toBeVisible();
  await expect(list.getByRole('alert')).toHaveCount(0);
  await list.getByLabel('分享類型', { exact: true }).selectOption('game');
  await expect(list.locator('a[href="#guilds/guild_marketing/start"]')).toBeVisible();
});

test('object list rejects a malformed item with its read error', async ({ page }) => {
  await signIn(page, 0);
  const item = { share_id: crypto.randomUUID(), title: {}, guild_key: null, object_type: 'game' };
  await page.route(url => url.pathname === '/api/v1/shares', route => route.fulfill({ json: { items: [item], next_offset: null } }));
  await page.goto('/#explore');
  const list = page.getByRole('region', { name: '大家的分享', exact: true });
  await expect(list.getByRole('alert')).toHaveText('暫時無法載入分享。');
});

test('object community rejects a malformed overview with its read error', async ({ page, e2eAuthPool }) => {
  const id = await createObject(e2eAuthPool);
  await signIn(page, 0);
  await page.route(`**/shares/${id}/community`, async route => {
    const response = await route.fetch(), info = await response.json();
    info.group.member_count = {};
    await route.fulfill({ response, json: info });
  });
  await page.goto('/#shares/' + id);
  const community = page.getByRole('region', { name: '分享社群', exact: true });
  await expect(community.getByRole('alert')).toHaveText('暫時無法載入討論。');
});

test('object community rejects a directory key that cannot form a guild link', async ({ page, e2eAuthPool }) => {
  const id = await createObject(e2eAuthPool);
  await signIn(page, 0);
  const guild_key = 'invalid/key';
  await page.route(labelsUrl, route =>
    route.fulfill({ json: { items: [{ guild_key, name: '合成公會' }] } }));
  await page.route(`**/shares/${id}/community`, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), guild_key } });
  });
  await page.goto('/#shares/' + id);
  const community = page.getByRole('region', { name: '分享社群', exact: true });
  await expect(community.locator('span.muted').filter({ hasText: guild_key })).toHaveText(guild_key);
  await expect(community.getByLabel('分享分類', { exact: true })).toHaveValue(guild_key);
  await expect(community.getByRole('link', { name: '合成公會' })).toHaveCount(0);
  await expect(community.locator('a[href*="#guilds/"]')).toHaveCount(0);
  await expect(community.getByRole('alert')).toHaveCount(0);
});

test('two object communities and the list share a single directory read', async ({ page, e2eAuthPool }) => {
  const ids = [await createObject(e2eAuthPool), await createObject(e2eAuthPool)];
  await signIn(page, 0);
  let reads = 0;
  await page.route(labelsUrl, route => { reads++; return route.continue(); });
  for (const id of ids) {
    await page.goto('/#shares/' + id);
    await expect(page.getByRole('heading', { name: `合成分享 ${id}` })).toBeVisible();
    await expect(page.getByLabel('分享分類', { exact: true })).toBeVisible();
  }
  expect(reads).toBe(1);
  await page.goto('/#explore');
  await expect(page.getByLabel('分享公會', { exact: true }).locator('option[value="guild_marketing"]')).toHaveCount(1);
  expect(reads).toBe(1);
});

test('shared object leader, group and forum work for two members on mobile and desktop', async ({ page, browser, e2eAuthPool }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, 0);
  await page.route('**/api/v1/shares/preview', route => route.fulfill({ status: 422, contentType: 'application/problem+json', json: { type: 'about:blank', title: 'Unprocessable Entity', status: 422, code: 'share_fetch_rejected', detail: '無法讀取這個公開網址。' } }));
  await page.getByRole('button', { name: '分享或提交', exact: true }).click();
  const box = page.getByRole('dialog', { name: '分享', exact: true });
  await box.getByLabel('貼上連結', { exact: true }).fill(`https://example.com/object-community-${Date.now()}`);
  await box.getByLabel('分享標題', { exact: true }).fill('分享社群合成連結');
  await box.getByRole('button', { name: '發布', exact: true }).click();
  const item = page.locator('.home-timeline > article').first();
  await item.getByRole('link', { name: '看分享頁', exact: true }).click();
  const hash = new URL(page.url()).hash;
  const community = page.getByRole('region', { name: '分享社群', exact: true });
  await expect(community.getByText(`公會長：${DEMO_USERS[0].display_name}`, { exact: true })).toBeVisible();
  await expect(community.getByRole('button', { name: '退出', exact: true })).toHaveCount(0);
  await expect(community.getByText('成員 1 人', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const secondContext = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 1280, height: 900 } });
  try {
    const second = await secondContext.newPage();
    await signIn(second, 1);
    await second.goto('/' + hash);
    const group = second.getByRole('region', { name: '分享群組', exact: true });
    await second.route('**/group/join',route=>route.fulfill({status:503,json:{code:'service_unavailable'}}),{times:1});
    await group.getByRole('button', { name: '加入', exact: true }).click();
    await expect(second.getByText(/尚未確認/)).toHaveCount(1);
    await second.getByRole('button', { name: '重試原操作', exact: true }).click();
    await expect(group.getByRole('button', { name: '退出', exact: true })).toBeVisible();
    await expect(group.getByText('成員 2 人', { exact: true })).toBeVisible();
    await group.getByRole('button', { name: '查看成員', exact: true }).click();
    await expect(group.locator('li')).toHaveText([`${DEMO_USERS[0].display_name} · 公會長`, DEMO_USERS[1].display_name]);
    const forum = second.getByRole('region', { name: '分享討論區', exact: true });
    await forum.getByRole('button', { name: '新增討論', exact: true }).click();
    const title = forum.getByLabel('討論標題', { exact: true });
    await expect(title).toBeFocused();
    await expect(title).toBeInViewport();
    await title.fill('一起討論這個分享');
    await forum.getByRole('button', { name: '收合，保留草稿' }).click();
    await forum.getByRole('button', { name: '新增討論' }).click();
    await expect(title).toHaveValue('一起討論這個分享');
    await forum.getByLabel('討論內容', { exact: true }).fill('純文字 <b>不執行 HTML</b>');
    await forum.getByRole('button', { name: '建立討論', exact: true }).click();
    await expect(forum.getByRole('article', { name: '討論內容', exact: true })).toContainText('純文字 <b>不執行 HTML</b>');
    const topicHeading = forum.getByRole('heading', { name: '一起討論這個分享' });
    await expect(topicHeading).toBeFocused();
    await expect(forum.getByRole('button',{name:'返回討論列表'})).toHaveCSS('align-self','flex-start');
    expect((await page.locator('.share-page > details > summary').boundingBox())!.width).toBeLessThan(150);
    await expect(topicHeading).toBeInViewport();
    expect(await forum.locator('.object-forum-body b').count()).toBe(0);
    await expect(community.getByRole('button', { name: '重讀討論', exact: true })).toHaveCount(0);
    await page.reload();
    await community.getByRole('button', { name: '一起討論這個分享', exact: true }).click();
    await expect(community.getByRole('heading', { name: '一起討論這個分享' })).toBeFocused();
    await community.getByLabel('回覆討論', { exact: true }).fill('公會長的合成回覆');
    await community.getByRole('button', { name: '送出回覆', exact: true }).click();
    const reply = community.getByRole('region', { name: '討論回覆', exact: true });
    await expect(reply).toContainText('公會長的合成回覆');
    await second.goto('/#home');
    await second.locator('.notification-bell-trigger').click();
    const notice = second.locator('.notification-bell-item', { hasText: '回覆了你的討論「一起討論這個分享」' });
    await expect(notice).toContainText('公會長的合成回覆');
    await notice.click();
    await expect.poll(() => new URL(second.url()).hash).toBe(hash);
    await expect(forum).toBeVisible();
    const pair = [DEMO_USERS[0].user_id, DEMO_USERS[1].user_id];
    await e2eAuthPool.query(`INSERT INTO member_interaction_blocks(community_id,owner_ref,target_ref,state)
      SELECT community_id,user_id,$2,'active' FROM users WHERE user_id=$1`, pair);
    try {
      await page.reload();
      await second.reload();
      await expect(community.getByText('成員 2 人', { exact: true })).toBeVisible();
      await expect(community.getByRole('button', { name: '一起討論這個分享', exact: true })).toHaveCount(0);
      await forum.getByRole('button', { name: '一起討論這個分享', exact: true }).click();
      await expect(forum.getByRole('article', { name: '討論內容' })).toBeVisible();
      await expect(forum.getByText('公會長的合成回覆')).toHaveCount(0);
    } finally {
      await e2eAuthPool.query("UPDATE member_interaction_blocks SET state='removed' WHERE owner_ref=$1 AND target_ref=$2", pair);
    }
    await page.reload();
    await community.getByRole('button', { name: '一起討論這個分享', exact: true }).click();
    await expect(reply).toContainText('公會長的合成回覆');
    page.once('dialog', dialog => dialog.dismiss());
    await reply.getByRole('button', { name: '移除回覆', exact: true }).click();
    await expect(reply).toContainText('公會長的合成回覆');
    page.once('dialog', dialog => dialog.accept());
    await reply.getByRole('button', { name: '移除回覆', exact: true }).click();
    await expect(reply).toHaveCount(0);
    // The leader can also remove a post written by the other member.
    await second.getByLabel('回覆討論', { exact: true }).fill('會員的合成回覆');
    await second.getByRole('button', { name: '送出回覆', exact: true }).click();
    await page.reload();
    await page.getByRole('button', { name: '一起討論這個分享', exact: true }).click();
    await expect(page.getByRole('article', { name: '討論內容' })).toBeVisible();
    await expect(reply).toContainText('會員的合成回覆');
    page.once('dialog', dialog => dialog.accept());
    await reply.getByRole('button', { name: '移除回覆', exact: true }).click();
    await expect(reply).toHaveCount(0);
    await second.reload();
    await second.getByRole('button', { name: '一起討論這個分享', exact: true }).click();
    await expect(second.getByRole('article', { name: '討論內容' })).toBeVisible();
    await expect(second.getByRole('region', { name: '討論回覆', exact: true })).toHaveCount(0);
    await group.getByRole('button', { name: '退出', exact: true }).click();
    await expect(group.getByRole('button', { name: '加入', exact: true })).toBeVisible();
    await expect(group.getByText('成員 1 人', { exact: true })).toBeVisible();
    expect(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await secondContext.close(); }
});
