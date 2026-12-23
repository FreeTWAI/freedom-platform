import { test, expect } from './fixtures.js';
import type { Page } from '@playwright/test';
import { DEMO_USERS, DEMO_PASSWORD } from '../../packages/testing/seed.js';

async function signIn(page: Page, index: number) {
  await page.route(url => !['127.0.0.1', 'localhost'].includes(url.hostname), route => route.abort());
  await page.goto('/#home');
  await page.getByLabel('電子郵件', { exact: true }).fill(DEMO_USERS[index].email);
  await page.getByLabel('密碼', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: '登入', exact: true }).click();
  await expect(page.getByRole('button', { name: '建立貼文', exact: true })).toBeVisible();
}

test('shared object leader, group and forum work for two members on mobile and desktop', async ({ page, browser }) => {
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
    await group.getByRole('button', { name: '加入', exact: true }).click();
    await expect(group.getByRole('button', { name: '退出', exact: true })).toBeVisible();
    await expect(group.getByText('成員 2 人', { exact: true })).toBeVisible();
    await group.getByRole('button', { name: '查看成員', exact: true }).click();
    await expect(group.locator('li')).toHaveText([`${DEMO_USERS[0].display_name} · 公會長`, DEMO_USERS[1].display_name]);
    const forum = second.getByRole('region', { name: '分享討論區', exact: true });
    await forum.getByRole('button', { name: '新增討論', exact: true }).click();
    await forum.getByLabel('討論標題', { exact: true }).fill('一起討論這個分享');
    await forum.getByLabel('討論內容', { exact: true }).fill('純文字 <b>不執行 HTML</b>');
    await forum.getByRole('button', { name: '建立討論', exact: true }).click();
    await expect(forum.getByRole('article', { name: '討論內容', exact: true })).toContainText('純文字 <b>不執行 HTML</b>');
    expect(await forum.locator('.object-forum-body b').count()).toBe(0);
    await page.getByRole('button', { name: '重讀討論', exact: true }).click();
    await community.getByRole('button', { name: '一起討論這個分享', exact: true }).click();
    await community.getByLabel('回覆討論', { exact: true }).fill('公會長的合成回覆');
    await community.getByRole('button', { name: '送出回覆', exact: true }).click();
    const reply = community.getByRole('region', { name: '討論回覆', exact: true });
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
    await page.getByRole('button', { name: '重讀討論', exact: true }).click();
    await expect(reply).toContainText('會員的合成回覆');
    page.once('dialog', dialog => dialog.accept());
    await reply.getByRole('button', { name: '移除回覆', exact: true }).click();
    await expect(reply).toHaveCount(0);
    await second.getByRole('button', { name: '重讀討論', exact: true }).click();
    await expect(second.getByRole('region', { name: '討論回覆', exact: true })).toHaveCount(0);
    await group.getByRole('button', { name: '退出', exact: true }).click();
    await expect(group.getByRole('button', { name: '加入', exact: true })).toBeVisible();
    await expect(group.getByText('成員 1 人', { exact: true })).toBeVisible();
    expect(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await secondContext.close(); }
});
