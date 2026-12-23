import { fillSkillPageContent, syntheticSkillPage } from './skill-page-content-fixture.js';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { test, expect, type Page } from './fixtures.js';
import { navigate, signOut } from './navigation.js';
import { openWorkForm } from './sharing-authoring-fixture.js';

async function login(page: Page, email = 'maker@local.test') {
  await page.goto('/');
  await page.getByLabel('電子郵件', { exact: true }).fill(email);
  await page.getByLabel('密碼', { exact: true }).fill('freedom-local-demo');
  await page.getByRole('button', { name: '登入', exact: true }).click();
  await expect(page.getByRole('heading', { name: '動態', exact: true })).toBeVisible();
}
async function fillTool(page: Page, title: string) {
  await page.getByLabel('GitHub 專案網址', { exact: true }).fill('https://github.com/freetwai-test/simple-work');
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await page.getByRole('button', { name: '我自己填', exact: true }).click();
  await page.getByLabel('作品名稱', { exact: true }).fill(title);
  await page.getByLabel('一句話介紹', { exact: true }).fill('幫創作者把零散想法整理成合作提案。');
  await fillSkillPageContent(page);
}

// Save-only cases keep private drafts intentionally; each owns a member so
// they cannot change the seeded maker's later upgrade/callout expectations.
async function privateSkillMember(pool: Pool) {
  const id = randomUUID(), email = `private-skill-${id}@local.test`;
  await pool.query(`INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,onboarding_required,onboarding_completed_at)
    SELECT $1,community_id,$2,'Private skill member',password_hash,$3,onboarding_required,onboarding_completed_at
    FROM users WHERE email='maker@local.test'`, [id, email, randomUUID()]);
  return email;
}

test('My Content saves a real private draft, isolates another member and resumes after re-login', async ({ page }) => {
  const title = '本人內容重新登入草稿';
  await login(page); await navigate(page, '我的內容');
  await page.getByRole('link', { name: '新增作品草稿' }).click();
  await page.getByLabel('作品標題', { exact: true }).fill(title);
  await page.getByLabel('一句話介紹', { exact: true }).fill('這份未發布的私人作品只供本人續寫。');
  await page.getByRole('button', { name: '儲存私人草稿', exact: true }).click();
  await expect(page.getByRole('region', { name: '私人作品編輯' }).getByRole('status')).toContainText('私人草稿已儲存');
  await page.getByRole('button', { name: '回到內容清單' }).click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await signOut(page); await login(page, 'client@local.test'); await navigate(page, '我的內容');
  await expect(page.getByText('載入我的內容…', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: title, exact: true })).toHaveCount(0);
  const otherInventory = await page.request.get('/api/v1/me/content');
  expect(otherInventory.status()).toBe(200); expect(await otherInventory.text()).not.toContain(title);
  await signOut(page); await login(page); await navigate(page, '我的內容');
  const own = page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await expect(own).toContainText('僅本人可見');
  await own.getByRole('link', { name: '開啟原始內容', exact: true }).click();
  await expect(page.getByLabel('作品標題', { exact: true })).toHaveValue(title);
  await expect(page.getByRole('textbox', { name: '一句話介紹', exact: true })).toHaveValue('這份未發布的私人作品只供本人續寫。');
});

for (const width of [1280, 320]) test(`${width}px member shares a real work link without an artifact code and another member can request cooperation`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  let galleryReads = 0;
  page.on('request', request => { if (request.method() === 'GET' && new URL(request.url()).pathname === '/api/v1/showcases') galleryReads++; });
  await login(page);
  await navigate(page, '作品與合作');
  await openWorkForm(page);
  const title = `共同創作範例 ${width}`;
  await expect(page.getByLabel('成果引用（例如 artifact:template-v1）')).toBeHidden();
  await page.getByLabel('作品標題', { exact: true }).fill(title);
  await page.getByLabel('一句話介紹', { exact: true }).fill('設計、影片和工具都能用同一個簡單入口分享。');
  await page.getByLabel('作品連結（選填）', { exact: true }).fill('https://example.com/portfolio');
  await page.getByLabel('我同意以社群可見方式分享這件作品').check();
  await page.getByRole('button', { name: '發布作品', exact: true }).click();
  await expect(page.getByRole('region', { name: '作品發布成功' })).toBeFocused();
  expect(galleryReads).toBe(1); // The POST result updates the gallery without another round trip.
  await page.getByRole('button', { name: '查看剛分享的作品' }).click();
  const own = page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await expect(own).toBeFocused();
  await expect(own.getByRole('link', { name: '查看作品 ↗' })).toHaveAttribute('href', 'https://example.com/portfolio');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `test-results/simple-work-sharing/showcase-${width}.png`, fullPage: true });
  await signOut(page); await login(page, 'client@local.test'); await navigate(page, '作品與合作');
  const other = page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await other.getByRole('button', { name: '我想找你合作' }).click();
  const need = `一起完成一支產品介紹影片 ${width}。`;
  await other.getByLabel('你的需求', { exact: true }).fill(need);
  await other.getByRole('button', { name: '送出合作需求' }).click();
  await expect(page.getByRole('paragraph').filter({ hasText: need })).toBeVisible();
});

test('simple tool submission previews without writes, edits freely, then publishes a real public page and shelf entry', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const writes: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname.includes('skill-submissions')) writes.push(new URL(request.url()).pathname); });
  await login(page); await navigate(page, '技能書架');
  await page.getByRole('button', { name: '投稿開源工具', exact: true }).click();
  await expect(page).toHaveURL(/#home\/share\/resource$/);
  await expect(page.getByRole('button', { name: '上傳技能' })).toBeHidden();
  await fillTool(page, '想法整理工具');
  await page.getByRole('button', { name: '預覽投稿' }).click();
  await expect(page.getByRole('heading', { name: '確認這樣分享，好嗎？' })).toBeFocused();
  expect(writes).toEqual([]);
  const frame=page.frameLocator('iframe.skill-submission-page-preview');
  await expect(page.locator('iframe.skill-submission-page-preview')).toHaveAttribute('sandbox','');
  await expect(frame.locator('.sp-receipt')).toHaveCSS('background-color','rgb(17, 29, 25)');
  await expect(frame.locator('.sp-hero')).toHaveCSS('display','grid');
  await expect(frame.locator('#skill-problem')).toContainText(syntheticSkillPage.problem);
  await expect(frame.locator('.sp-flow-band')).toContainText(syntheticSkillPage.mechanism);
  for(const step of syntheticSkillPage.flow.steps) await expect(frame.locator('.sf-legend')).toContainText(step.note);
  await expect(page.getByRole('button', { name: '確認並公開' })).toBeDisabled();
  await page.getByRole('button', { name: '修改內容' }).click();
  await expect(page.getByLabel('作品名稱', { exact: true })).toHaveValue('想法整理工具');
  await page.getByLabel('作品名稱', { exact: true }).fill('一起完成作品');
  await page.getByRole('button', { name: '預覽投稿' }).click();
  await page.getByLabel('我同意公開這份作品介紹與來源關係', { exact: true }).check();
  await page.getByRole('button', { name: '確認並公開' }).click();
  const completed = page.getByRole('region', { name: '投稿完成' });
  await expect(completed).toBeFocused();
  expect(writes).toHaveLength(2);
  const path = await completed.getByRole('link', { name: '閱讀已公開技能書 ↗' }).getAttribute('href');
  const response = await page.request.get(path!);
  expect(response.status()).toBe(200); const markup=await response.text();expect(markup).toContain('一起完成作品');
  expect(markup).toContain(syntheticSkillPage.problem);expect(markup).toContain(syntheticSkillPage.mechanism);
  expect(markup).toContain(syntheticSkillPage.flow.lead);
  await completed.getByRole('button', { name: '複製作品連結' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL(path!, page.url()).href);
  await navigate(page, '技能書架');
  await expect(page.locator('.community-skill-library').getByRole('heading', { name: '一起完成作品', exact: true })).toBeVisible();
});

test('a failed publish keeps one private draft and resumes after reload without duplicate posting', async ({ page }) => {
  let fail = true, manualWrites = 0;
  page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/skill-submissions/manual')) manualWrites++; });
  await page.route('**/api/v1/me/skill-submissions/*/publish', route => fail ? route.fulfill({ status: 422, json: { type: 'about:blank', status: 422, code: 'validation_failed', title: 'Validation failed', detail: '請稍後重試。' } }) : route.fallback());
  await login(page); await navigate(page, '開源投稿');
  await fillTool(page, '保留草稿範例');
  await page.getByRole('button', { name: '預覽投稿' }).click();
  await page.getByLabel('我同意公開這份作品介紹與來源關係', { exact: true }).check();
  await page.getByRole('button', { name: '確認並公開' }).click();
  await expect(page.getByRole('alert')).toContainText('請稍後重試');
  await expect(page.getByText(/已保存私人草稿/)).toBeVisible();
  await page.reload();
  await page.getByRole('region', { name: '我的投稿草稿' }).getByRole('button', { name: '預覽並公開：保留草稿範例', exact: true }).click();
  await page.getByRole('button', { name: '修改內容' }).click();
  await page.getByLabel('作品名稱', { exact: true }).fill('同一份草稿修正版');
  await page.getByRole('button', { name: '預覽投稿' }).click();
  fail = false;
  await page.getByLabel('我同意公開這份作品介紹與來源關係', { exact: true }).check();
  await page.getByRole('button', { name: '重試公開投稿' }).click();
  await expect(page.getByRole('region', { name: '投稿完成' })).toBeVisible();
  const ownDrafts = (await (await page.request.get('/api/v1/me/skill-submissions')).json()).items;
  expect(ownDrafts.filter((item: any) => item.payload?.title === '同一份草稿修正版')).toHaveLength(1);
  expect(manualWrites).toBe(1);
});

test('320px tool form and review remain readable in all three themes with optional fields collapsed', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 }); await login(page); await navigate(page, '開源投稿');
  await fillTool(page, '讓不同專業的夥伴一起完成可分享的作品');
  for (const theme of ['light', 'dark', 'versefolk']) {
    await page.evaluate(value => { localStorage.setItem('freedom-theme', value); document.documentElement.dataset.theme = value; window.dispatchEvent(new Event('freedom-theme-changed')); }, theme);
    await expect(page.getByLabel('如何開始使用', { exact: true })).toBeVisible();
    await expect(page.getByLabel('展示網址（選填）', { exact: true })).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const sizes = await page.locator('.work-sharing-form input, .work-sharing-form textarea').evaluateAll(nodes => nodes.filter(node => (node as HTMLElement).offsetParent).map(node => parseFloat(getComputedStyle(node).fontSize)));
    expect(sizes.every(size => size >= 16)).toBe(true);
    await page.screenshot({ path: `test-results/simple-work-sharing/tool-${theme}-320.png`, fullPage: true });
  }
  await page.getByRole('button', { name: '預覽投稿' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const preview=page.frameLocator('iframe.skill-submission-page-preview');
  await expect(preview.locator('.sp-hero')).toHaveCSS('display','grid');
  expect(await preview.locator('html').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/simple-work-sharing/review-320.png', fullPage: true });
});

test('member returns to manage a shared tool, withdraws it privately and publishes the edited work again', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await login(page);await navigate(page,'開源投稿');
  await fillTool(page,'可持續管理的工具');
  await page.getByLabel('GitHub 專案網址',{exact:true}).fill('https://github.com/freetwai-test/managed-work');
  await page.getByRole('button',{name:'預覽投稿',exact:true}).click();
  await page.getByLabel('我同意公開這份作品介紹與來源關係',{exact:true}).check();
  await page.getByRole('button',{name:'確認並公開',exact:true}).click();
  const completed=page.getByRole('region',{name:'投稿完成'});
  const oldPath=await completed.getByRole('link',{name:'閱讀已公開技能書 ↗'}).getAttribute('href');
  await completed.getByRole('link',{name:'管理這份作品',exact:true}).click();
  let card=page.getByRole('article',{name:'開源作品：可持續管理的工具',exact:true});
  await expect(card).toBeFocused();
  await card.getByRole('button',{name:'編輯作品介紹',exact:true}).click();
  await card.getByLabel('作品名稱',{exact:true}).fill('重新整理的工具');
  await card.getByRole('button',{name:'儲存作品介紹',exact:true}).click();
  card=page.getByRole('article',{name:'開源作品：重新整理的工具',exact:true});
  await expect(card).toContainText('使用說明已更新');
  expect(await (await page.request.get(oldPath!)).text()).toContain('重新整理的工具');
  const logout=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/api/v1/auth/logout');
  await signOut(page);await (await logout).finished();await login(page);await navigate(page,'我的內容');
  const own=page.getByRole('article').filter({has:page.getByRole('heading',{name:'重新整理的工具',exact:true})});
  // Simulate a collection page that does not contain this older work. The
  // management detail and every mutation still use the real authorized API.
  await page.route('**/api/v1/opensource/projects',route=>route.fulfill({json:{items:[]}}));
  const managed=page.waitForResponse(response=>response.request().method()==='GET'&&/\/api\/v1\/opensource\/projects\/[0-9a-f-]+$/.test(new URL(response.url()).pathname));
  await own.locator('.personal-space-more > summary').click();await own.getByRole('link',{name:'管理作品',exact:true}).click();
  card=page.getByRole('article',{name:'開源作品：重新整理的工具',exact:true});
  expect((await managed).status()).toBe(200);await expect(card).toBeFocused();
  await page.unroute('**/api/v1/opensource/projects');
  await card.getByRole('button',{name:'撤下作品分享',exact:true}).click();
  await expect(card.getByRole('button',{name:'確認撤下作品分享',exact:true})).toBeDisabled();
  await card.getByLabel('我了解這件作品的所有分享版本都會撤下',{exact:true}).check();
  await card.getByRole('button',{name:'確認撤下作品分享',exact:true}).click();
  await expect(card).toContainText('已撤下分享・僅本人可見');
  expect((await page.request.get(oldPath!)).status()).toBe(404);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'test-results/simple-work-sharing/withdrawn-tool-390.png',fullPage:true});
  await page.reload();card=page.getByRole('article',{name:'開源作品：重新整理的工具',exact:true});
  await expect(card).toContainText('已撤下分享・僅本人可見');
  await card.getByRole('button',{name:'重新預覽並公開',exact:true}).click();
  await expect(page.getByRole('heading',{name:'確認這樣分享，好嗎？',exact:true})).toBeVisible();
  expect((await page.request.get(oldPath!)).status()).toBe(404);
  await page.getByLabel('我同意公開這份作品介紹與來源關係',{exact:true}).check();
  await page.getByRole('button',{name:'重試公開投稿',exact:true}).click();
  const republished=page.getByRole('region',{name:'投稿完成'});
  await expect(republished).toBeVisible();
  await expect(republished.getByRole('link',{name:'閱讀已公開技能書 ↗'})).toBeVisible();
  await expect(card).toContainText('已公開社群技能書');
  const newPath=await card.getByRole('link',{name:'閱讀已公開技能書 ↗'}).getAttribute('href');
  expect(newPath).not.toBe(oldPath);expect((await page.request.get(newPath!)).status()).toBe(200);
  expect((await page.request.get(oldPath!)).status()).toBe(404);
});

test('manual skill private save reloads and revises the same draft without publishing', async ({ page, e2eAuthPool }) => {
  const writes: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().includes('/skill-submissions')) writes.push(new URL(request.url()).pathname); });
  await login(page, await privateSkillMember(e2eAuthPool)); await navigate(page, '開源投稿');
  await fillTool(page, '僅本人續寫的技能草稿');
  await page.getByRole('button', { name: '儲存私人草稿', exact: true }).click();
  await expect(page.getByText(/已保存私人草稿，待本人預覽/)).toBeVisible();
  const first = (await (await page.request.get('/api/v1/me/skill-submissions')).json()).items.find((item: any) => item.payload?.title === '僅本人續寫的技能草稿');
  expect(first.status).toBe('ready_for_review'); expect(first.public_path).toBeNull(); expect(first.grant_expires_at).toBeNull();
  await page.reload();
  await page.getByRole('region', { name: '我的投稿草稿' }).getByRole('button', { name: '預覽並公開：僅本人續寫的技能草稿', exact: true }).click();
  await expect(page.getByRole('button', { name: '重試公開投稿', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '修改內容', exact: true }).click();
  await page.getByLabel('作品名稱', { exact: true }).fill('私人草稿修正版');
  await page.getByRole('button', { name: '儲存私人草稿', exact: true }).click();
  await expect(page.getByText(/已保存私人草稿，待本人預覽/)).toBeVisible();
  const revised = await (await page.request.get('/api/v1/me/skill-submissions/' + first.submission_id)).json();
  expect(revised.payload.title).toBe('私人草稿修正版'); expect(revised.public_path).toBeNull();
  expect(Number(revised.aggregate_version)).toBe(Number(first.aggregate_version) + 1);
  expect(writes).toEqual(['/api/v1/me/skill-submissions/manual', '/api/v1/me/skill-submissions/' + first.submission_id + '/manual']);
  await signOut(page); await login(page, 'client@local.test');
  expect((await page.request.get('/api/v1/me/skill-submissions/' + first.submission_id)).status()).toBe(404);
});

test('manual skill committed save lost ACK then 429 reconciles one draft with the original key', async ({ page, e2eAuthPool }) => {
  const requests: { key: string | undefined; body: string | null }[] = [];
  await page.route('**/api/v1/me/skill-submissions/manual', async route => {
    requests.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() });
    if (requests.length === 1) {
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      await route.abort('failed');
    } else if (requests.length === 2) {
      await route.fulfill({ status: 429, json: { type: 'about:blank', status: 429, code: 'auth_rate_limited', title: 'auth_rate_limited', detail: '操作次數過多，請稍後再試。' } });
    } else await route.fallback();
  });
  await login(page, await privateSkillMember(e2eAuthPool)); await navigate(page, '開源投稿');
  await fillTool(page, '未知後限流仍只一份');
  await page.getByRole('button', { name: '儲存私人草稿', exact: true }).click();
  await page.getByRole('button', { name: '重試儲存私人草稿', exact: true }).click();
  await expect(page.getByText('操作次數過多，請稍後再試。', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '重試儲存私人草稿', exact: true }).click();
  await expect(page.getByText(/已保存私人草稿，待本人預覽/)).toBeVisible();
  expect(requests).toHaveLength(3); expect(requests[0].key).toBeTruthy();
  expect(requests[1]).toEqual(requests[0]); expect(requests[2]).toEqual(requests[0]);
  const drafts = (await (await page.request.get('/api/v1/me/skill-submissions')).json()).items.filter((item: any) => item.payload?.title === '未知後限流仍只一份');
  expect(drafts).toHaveLength(1); expect(drafts[0].status).toBe('ready_for_review'); expect(drafts[0].public_path).toBeNull();
});

test('manual skill unknown save remains retryable after My Content URL resume remount', async ({ page, e2eAuthPool }) => {
  const requests: { key: string | undefined; body: string | null }[] = [];
  let submissionId = '', individualReads = 0;
  page.on('request', request => {
    if (submissionId && request.method() === 'GET' && new URL(request.url()).pathname === '/api/v1/me/skill-submissions/' + submissionId) individualReads++;
  });
  await page.route('**/api/v1/me/skill-submissions/manual', async route => {
    requests.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() });
    if (requests.length === 1) {
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      submissionId = (await committed.json()).submission_id;
      await route.abort('failed');
    } else await route.fallback();
  });
  const title = '未知存稿從我的內容返回';
  await login(page, await privateSkillMember(e2eAuthPool)); await navigate(page, '開源投稿'); await fillTool(page, title);
  await page.getByRole('button', { name: '儲存私人草稿', exact: true }).click();
  await expect(page.getByRole('button', { name: '重試儲存私人草稿', exact: true })).toBeEnabled();
  await navigate(page, '我的內容');
  const own = page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await own.getByRole('link', { name: '開啟原始內容', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('#home/share/resource\\?submission=' + submissionId));
  await expect(page.getByRole('button', { name: '重試儲存私人草稿', exact: true })).toBeEnabled();
  await expect(page.getByLabel('作品名稱', { exact: true })).toHaveValue(title);
  await expect(page.getByLabel('作品名稱', { exact: true })).toBeDisabled();
  expect(individualReads).toBe(0); expect(requests).toHaveLength(1);
  await page.getByRole('button', { name: '重試儲存私人草稿', exact: true }).click();
  await expect(page.getByText(/已保存私人草稿，待本人預覽/)).toBeVisible();
  expect(requests).toHaveLength(2); expect(requests[0].key).toBeTruthy(); expect(requests[1]).toEqual(requests[0]);
  const drafts = (await (await page.request.get('/api/v1/me/skill-submissions')).json()).items.filter((item: any) => item.payload?.title === title);
  expect(drafts).toHaveLength(1); expect(drafts[0].submission_id).toBe(submissionId); expect(drafts[0].public_path).toBeNull();
  await expect(page.getByRole('button', { name: '重試公開投稿', exact: true })).toBeDisabled();
});

test('normalized private saves stay clean and a committed unknown publish retries without a revision', async ({ page, e2eAuthPool }) => {
  const writes: { path: string; key: string | undefined; body: string | null; version: string | undefined }[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/skill-submissions')) writes.push({
      path: new URL(request.url()).pathname, key: request.headers()['idempotency-key'], body: request.postData(), version: request.headers()['if-match'],
    });
  });
  let publishes = 0;
  await page.route('**/api/v1/me/skill-submissions/*/publish', async route => {
    if (++publishes === 1) {
      const committed = await route.fetch(); expect(committed.status()).toBe(200);
      expect((await committed.json()).status).toBe('published');
      await route.abort('failed');
    } else await route.fallback();
  });
  await login(page, await privateSkillMember(e2eAuthPool)); await navigate(page, '開源投稿'); await fillTool(page, '正規化草稿與未知公開');
  await page.getByLabel('GitHub 專案網址', { exact: true }).fill('https://github.com/freetwai-test/simple-work.git/');
  await page.getByText('補充使用說明與展示網址（選填）', { exact: true }).click();
  await page.getByLabel('展示網址（選填）', { exact: true }).fill('https://example.org');
  await page.getByRole('button', { name: '儲存私人草稿', exact: true }).click();
  await expect(page.getByText(/已保存私人草稿，待本人預覽/)).toBeVisible();
  await expect(page.getByText('目前修改尚未儲存。', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '儲存私人草稿', exact: true }).click();
  await expect(page.getByRole('button', { name: '儲存私人草稿', exact: true })).toBeEnabled();
  expect(writes).toHaveLength(1);
  await page.getByRole('button', { name: '修改內容', exact: true }).click();
  await expect(page.getByLabel('GitHub 專案網址', { exact: true })).toHaveValue('https://github.com/freetwai-test/simple-work');
  await page.getByText('補充使用說明與展示網址（選填）', { exact: true }).click();
  await expect(page.getByLabel('展示網址（選填）', { exact: true })).toHaveValue('https://example.org/');
  await page.getByLabel('GitHub 專案網址', { exact: true }).fill('https://github.com/freetwai-test/simple-work/');
  await page.getByLabel('展示網址（選填）', { exact: true }).fill('https://example.com');
  await page.getByRole('button', { name: '儲存私人草稿', exact: true }).click();
  await expect(page.getByText(/已保存私人草稿，待本人預覽/)).toBeVisible();
  await expect(page.getByText('目前修改尚未儲存。', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '儲存私人草稿', exact: true }).click();
  await expect(page.getByRole('button', { name: '儲存私人草稿', exact: true })).toBeEnabled();
  expect(writes).toHaveLength(2); expect(writes[1].path).toMatch(/\/[^/]+\/manual$/);
  await page.getByLabel('我同意公開這份作品介紹與來源關係', { exact: true }).check();
  await page.getByRole('button', { name: '確認並公開', exact: true }).click();
  await expect(page.getByText('已保存草稿；公開結果尚未確認，請先確認原公開操作。', { exact: true })).toBeVisible();
  await expect(page.getByText(/尚未送審或公開/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '修改內容', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '儲存私人草稿', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '重試公開投稿', exact: true }).click();
  await expect(page.getByRole('region', { name: '投稿完成' })).toBeVisible();
  expect(writes).toHaveLength(4); expect(writes[2].path).toMatch(/\/publish$/); expect(writes[3]).toEqual(writes[2]);
  const result = await (await page.request.get('/api/v1/me/skill-submissions/' + writes[2].path.split('/').at(-2))).json();
  expect(result.status).toBe('published'); expect(Number(result.aggregate_version)).toBe(3);
});

test('unfinished structured page saves privately, reloads intact and requires completion before preview or publication',async({page,e2eAuthPool})=>{
 await page.setViewportSize({width:390,height:844});await login(page,await privateSkillMember(e2eAuthPool));await navigate(page,'開源投稿');
 await page.getByLabel('GitHub 專案網址',{exact:true}).fill('https://github.com/freetwai-test/simple-work');
 await page.getByRole('button',{name:'下一步',exact:true}).click();
 await page.getByRole('button',{name:'我自己填',exact:true}).click();
 await page.getByLabel('作品名稱',{exact:true}).fill('逐步完成的介紹頁');await page.getByLabel('一句話介紹',{exact:true}).fill('先保存未完成的內容，再補齊介紹頁。');
 await page.getByRole('textbox',{name:/^效益主標/}).fill('先留下尚未完成的想法');
 await page.getByRole('button',{name:'儲存私人草稿',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'未完成的介紹已保存'})).toBeVisible();
 const draft=(await(await page.request.get('/api/v1/me/skill-submissions')).json()).items.find((item:any)=>item.payload?.title==='逐步完成的介紹頁');
 expect(draft.public_path).toBeNull();expect(draft.payload.page_content_draft.headline).toBe('先留下尚未完成的想法');expect(draft.payload.page_content).toBeUndefined();
 await page.reload();await page.getByRole('region',{name:'我的投稿草稿'}).getByRole('button',{name:'繼續：逐步完成的介紹頁',exact:true}).click();
 await expect(page.getByRole('textbox',{name:/^效益主標/})).toHaveValue('先留下尚未完成的想法');
 await page.getByRole('button',{name:'預覽投稿',exact:true}).click();await expect(page.getByRole('heading',{name:'確認這樣分享，好嗎？'})).toHaveCount(0);
 await fillSkillPageContent(page);await page.getByLabel('如何開始使用',{exact:true}).fill('');
 // The saved notice remains visible from the first save; await this revision's
 // response before reading the persisted draft, even when the POST is delayed.
 const [savedRevision]=await Promise.all([
  page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname===`/api/v1/me/skill-submissions/${draft.submission_id}/manual`),
  page.getByRole('button',{name:'儲存私人草稿',exact:true}).click(),
 ]);
 expect(savedRevision.status()).toBe(200);
 await expect(page.getByRole('status').filter({hasText:'未完成的介紹已保存'})).toBeVisible();
 const missingNotes=await(await page.request.get('/api/v1/me/skill-submissions/'+draft.submission_id)).json();
 expect(missingNotes.payload.use_notes).toBe('');expect(missingNotes.payload.page_content_draft.mechanism).toBe(syntheticSkillPage.mechanism);expect(missingNotes.payload.page_content).toBeUndefined();
 await page.getByLabel('如何開始使用',{exact:true}).fill('開啟範例並輸入會議筆記，再執行整理並閱讀輸出摘要。');
 await page.getByRole('button',{name:'儲存私人草稿',exact:true}).click();
 await expect(page.getByRole('heading',{name:'確認這樣分享，好嗎？'})).toBeVisible();
 const complete=await(await page.request.get('/api/v1/me/skill-submissions/'+draft.submission_id)).json();
 expect(complete.payload.page_content_draft).toBeUndefined();expect(complete.payload.page_content.mechanism).toBe(syntheticSkillPage.mechanism);expect(complete.public_path).toBeNull();
 await expect(page.getByRole('button',{name:'重試公開投稿',exact:true})).toBeDisabled();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

// Track actual JavaScript bodies, not chunk names (hashes and shared chunks
// can change). Both markers are unique to their respective entry points.
const privateEditorMarker='結果尚未確認。重試會使用同一份內容、版本與請求代號，不會另建草稿。';
const privateStateMarker='showcase:editor:new-id';
const galleryMarker='只顯示你是提出者或作品作者的商機。';
for(const first of ['private','gallery'] as const)test(`cold ${first} entry loads only its own work module; the other remains reachable`,async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const scripts:Promise<string>[]=[];
  page.on('response',response=>{if(response.request().resourceType()==='script')scripts.push(response.text());});
  const seen=async()=>{await page.waitForLoadState('networkidle');return (await Promise.all(scripts)).join('\n');};
  await login(page);
  const openPrivate=async()=>{
    await navigate(page,'我的內容');
    await page.getByRole('link',{name:'新增作品草稿'}).click();
    await expect(page.getByRole('region',{name:'私人作品編輯'})).toBeVisible();
    await expect(page.getByLabel('作品標題',{exact:true})).toBeVisible();
  };
  const openGallery=async()=>{
    await navigate(page,'作品與合作');
    await expect(page.getByRole('heading',{name:'與你相關的商機',exact:true})).toBeVisible();
  };
  await (first==='private'?openPrivate():openGallery());
  const initial=await seen();
  expect(initial.includes(first==='private'?privateEditorMarker:galleryMarker),'own entry script is loaded').toBe(true);
  expect(initial.includes(first==='private'?galleryMarker:privateEditorMarker),'unrelated entry script is not loaded').toBe(false);
  expect(initial.includes(privateStateMarker),'private editor command state is only loaded by its entry').toBe(first==='private');
  if(first==='private'){
    await page.getByRole('button',{name:'回到內容清單'}).click();
    await openGallery();
  }else await openPrivate();
  const both=await seen();
  expect(both.includes(privateEditorMarker)).toBe(true);
  expect(both.includes(privateStateMarker)).toBe(true);
  expect(both.includes(galleryMarker)).toBe(true);
});
