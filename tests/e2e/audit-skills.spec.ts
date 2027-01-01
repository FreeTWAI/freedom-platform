import { fillSkillPageContent } from './skill-page-content-fixture.js';
import {openPageTools} from './navigation.js';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { expandSkillShelf, navigate } from './navigation.js';
import { test, expect, type Locator, type Page } from './fixtures.js';

// 2026-09-24 skills / GitHub / co-creation audit: regressions found on desktop and 390px phones.
// Each case owns its data: UI-only cases stub reads explicitly; flows that write use a new synthetic member.
async function login(page: Page, email = 'maker@local.test') {
  await page.goto('/');
  await page.getByLabel('電子郵件', { exact: true }).fill(email);
  await page.getByLabel('密碼', { exact: true }).fill('freedom-local-demo');
  await page.getByRole('button', { name: '登入', exact: true }).click();
  await expect(page.getByRole('button', { name: '設定', exact: true })).toBeVisible();
}
/** A member with no guilds, copied from the seeded community; never shared between tests. */
async function syntheticMember(pool: Pool, label: string) {
  const id = randomUUID(), email = `audit-${label}-${id}@local.test`;
  await pool.query("INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref) SELECT $1,community_id,$2,'Audit member',password_hash,$3 FROM users WHERE email='maker@local.test'", [id, email, randomUUID()]);
  return email;
}
/** UI fixture: an empty grant list, independent of whatever memberships earlier specs created. */
async function emptyShelf(page: Page) {
  await page.route('**/api/v1/me/skill-books', route => route.fulfill({ json: { items: [] } }));
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}
async function summariesReachable(scope: Locator) {
  const heights = await scope.locator('summary').evaluateAll(nodes => nodes.filter(node => (node as HTMLElement).offsetParent).map(node => [node.textContent?.trim(), node.getBoundingClientRect().height] as const));
  for (const [label, height] of heights) expect(height, `summary「${label}」觸控高度`).toBeGreaterThanOrEqual(44);
}
async function readableText(scope: Locator, selector: string) {
  const sizes = await scope.locator(selector).evaluateAll(nodes => nodes.filter(node => (node as HTMLElement).offsetParent && node.textContent?.trim()).map(node => [node.textContent!.trim().slice(0, 24), parseFloat(getComputedStyle(node).fontSize)] as const));
  for (const [label, size] of sizes) expect(size, `「${label}」字級`).toBeGreaterThanOrEqual(14);
  return sizes.length;
}
async function developmentFooter(page: Page) {
  await openPageTools(page); const trigger = page.locator('.topbar').getByRole('button',{name:'參與編修'});
  await expect(trigger).toBeVisible();
  expect((await trigger.boundingBox())!.height, '共用開發入口觸控高度').toBeGreaterThanOrEqual(44);
  await trigger.focus();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(trigger).toBeFocused();
  expect(await trigger.evaluate(node => getComputedStyle(node).outlineStyle)).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog',{name:/參與編修/})).toBeVisible();
  await page.keyboard.press('Escape');
}

function trackCatalogReads(page: Page) {
  const reads: string[] = [];
  page.on('request', request => {
    const {pathname, search} = new URL(request.url());
    if (['/api/v1/community', '/api/v1/community/cards', '/api/v1/community/book-sources'].includes(pathname)) {
      reads.push(pathname + search);
    }
  });
  return reads;
}

test('the community footprint can reuse a previous shelf read', async ({page}) => {
  await login(page);
  const reads = trackCatalogReads(page);
  await navigate(page, '技能書架');
  await expect(page.locator('article[data-book-id]').first()).toBeVisible();
  await navigate(page, '自由工坊社群');
  await expect(page.locator('.community-metric').first()).toBeVisible();
  expect(reads.sort()).toEqual(['/api/v1/community/book-sources', '/api/v1/community/cards']);
});

for (const width of [1280, 390]) {
  test.describe(`${width}px`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width, height: 900 }); });

    test('an empty unlocked shelf offers guilds and the free preview instead of dead filters', async ({ page }) => {
      await emptyShelf(page);
      await login(page); await navigate(page, '技能書架');
      await expect(page.getByRole('button', { name: '已解鎖 · 0', exact: true })).toBeVisible();
      await expect(page.getByText('尚未解鎖，加入公會即可領取。', { exact: true })).toBeVisible();
      await expect(page.getByLabel('搜尋技能書', { exact: true })).toHaveCount(0);
      await expect(page.getByText('沒有符合的技能書。試試另一個關鍵字或用途。')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '選擇公會', exact: true })).toBeVisible();
      const catalog = await (await page.request.get('/api/v1/community')).json() as { skill_books: unknown[] };
      expect(catalog.skill_books).toHaveLength(62);
      await page.getByRole('button', { name: '免費預覽技能書', exact: true }).click();
      await expect(page.getByRole('button', { name: '未解鎖', exact: true })).toHaveAttribute('aria-pressed', 'true');
      // The catalog's 33 社群技能書 sit on their own shelf; the guild shelf previews the other 29.
      await expect(page.getByText('顯示 29 / 29 個原作資源', { exact: true })).toBeVisible();
      await expect(page.locator('.community-library article[data-access="locked"]')).toHaveCount(20);
      await page.locator('.community-library > .actions').getByRole('button', { name: '更多', exact: true }).click();
      await expect(page.locator('.community-library article[data-access="locked"]')).toHaveCount(29);
      expect(await readableText(page.locator('.community-library'), '.skill-library-description .field-hint')).toBeGreaterThan(0);
      await summariesReachable(page.locator('main'));
      await developmentFooter(page);
      await noOverflow(page);
      await page.screenshot({ path: `test-results/audit-skills/skills-${width}.png`, fullPage: true });
    });

    test('the skill intro keeps Star/Fork/Follow and source links without repeating them', async ({ page }) => {
      await emptyShelf(page);
      await login(page); await navigate(page, '技能書架');
      await page.getByRole('button', { name: '免費預覽技能書', exact: true }).click();
      const card = page.locator('.community-library article[data-book-id="social-post"]');
      await card.getByRole('button', { name: '預覽技能書', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Hao 社群貼文技能書', exact: true });
      const upstream = 'https://github.com/Hao0321/claude-skill-social-post';
      const primary = dialog.locator('.skill-intro-primary-actions');
      await expect(primary.getByRole('link', { name: '查看原作 Repo ↗', exact: true })).toHaveAttribute('href', upstream);
      await expect(primary.getByRole('link', { name: '複製專案 ↗', exact: true })).toHaveAttribute('href', `${upstream}/fork`);
      await expect(primary.locator('.github-star-control')).toHaveCount(0);
      const notes = dialog.locator('.skill-intro-usage-notes');
      await notes.locator(':scope > summary').click();
      await expect(notes.getByRole('link', { name: 'Fork 原作 ↗', exact: true })).toHaveAttribute('href', `${upstream}/fork`);
      await expect(notes.getByRole('link', { name: '複製專案 ↗', exact: true })).toHaveAttribute('href', `${upstream}/fork`);
      await expect(notes.getByRole('link', { name: '追蹤原作者 ↗', exact: true })).toHaveAttribute('href', 'https://github.com/Hao0321');
      await expect(notes.locator('.github-star-control')).toHaveCount(0);
      const collaboration = dialog.locator('.skill-intro-collaboration');
      await expect(collaboration.getByRole('link', { name: '查看原作 PR ↗', exact: true })).toHaveAttribute('href', `${upstream}/pulls`);
      await expect(collaboration.getByRole('link', { name: 'Agent 說明 ↗', exact: true })).toHaveAttribute('href', '/development/skills/social-post/SKILL.md');
      await expect(dialog.getByText('參與開發', { exact: true })).toHaveCount(0);
      await expect(dialog.getByRole('link', { name: '查看來源專案 ↗', exact: true })).toHaveCount(0);
      await expect(dialog.getByRole('link', { name: '工坊協作版本 ↗', exact: true })).toHaveCount(0);
      await expect(dialog).toContainText('來源 GitHub 帳號：Hao0321');
      await expect(dialog).toContainText('收錄版本：');
      // Source, status and help text in the dialog must stay readable on phones (DESIGN: body ≥ 14px).
      expect(await readableText(dialog, '.field-hint, .github-social-source a, .github-metrics-note, .github-action-status, .github-social-error, .github-book-metrics dt')).toBeGreaterThan(0);
      await noOverflow(page);
      await page.screenshot({ path: `test-results/audit-skills/skill-intro-${width}.png` });
      await page.keyboard.press('Escape');
      await expect(card.getByRole('button', { name: '預覽技能書', exact: true })).toBeFocused();
    });

    test('co-creation states the claim rule once and keeps task filters compact', async ({ page }) => {
      await login(page); await navigate(page, '一起開發');
      await page.getByRole('button', { name: '查看任務：自動剪輯共創：一起把可用的底層疊起來', exact: true }).click();
      await expect(page.getByText('到 GitHub 任務留言認領；完成程式、測試、設計或文件後提交 PR，交由維護者審查。', { exact: true })).toHaveCount(1);
      await expect(page.getByText('篩選本次載入的任務', { exact: false })).toHaveCount(0);
      const filters = page.getByRole('region', { name: '任務篩選' });
      await expect(filters).toBeVisible();
      const [type, owner] = [await filters.locator('select').nth(0).boundingBox(), await filters.locator('select').nth(1).boundingBox()];
      expect(Math.abs(type!.y - owner!.y), '類型與負責人並排').toBeLessThan(4);
      await summariesReachable(page.locator('main'));
      await developmentFooter(page);
      await noOverflow(page);
      await page.screenshot({ path: `test-results/audit-skills/cocreation-${width}.png`, fullPage: true });
    });

    test('open-source registration recovers from a failed load and keeps the self-declared relationship precise', async ({ page }) => {
      let failures = 1;
      await page.route('**/api/v1/opensource/projects', route => route.request().method() === 'GET' && failures-- > 0 ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: '開源作品暫時無法載入。' } } }) : route.fallback());
      await login(page); await navigate(page, '開源投稿');
      const failure = page.getByRole('alert').filter({ has: page.getByRole('button', { name: '重新載入', exact: true }) });
      await expect(failure).toBeVisible();
      const reloaded = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/v1/opensource/projects' && response.status() === 200);
      await failure.getByRole('button', { name: '重新載入', exact: true }).click();
      const result = await (await reloaded).json();
      expect(Array.isArray(result.items)).toBe(true);
      await expect(failure).toHaveCount(0);
      const projects = page.getByRole('region', { name: '社群開源作品' });
      await expect(projects.getByRole('status')).toHaveCount(0);
      await expect(projects.getByText(`目前顯示 ${result.items.length} 件 · 自由探索，不必先談商務合作`, { exact: true })).toBeVisible();
      await expect(projects.getByRole('article')).toHaveCount(result.items.length);
      await expect(page.getByRole('heading', { name: '投稿你的開源工具', exact: true })).toBeVisible();
      await page.getByLabel('GitHub 專案網址', { exact: true }).fill('https://untrusted.example/owner/repository');
      await page.getByRole('button', { name: '下一步', exact: true }).click();
      await page.getByRole('button', { name: '我自己填', exact: true }).click();
      await expect(page.getByText('推薦別人的工具也可以，原作者與授權都會保留。這是你的聲明，不是作者身分驗證。', { exact: true })).toBeVisible();
      await expect(page.getByText('平台目前尚未驗證你的 GitHub 身分', { exact: false })).toHaveCount(0);
      await page.getByLabel('作品名稱', { exact: true }).fill('稽核：非 GitHub 來源');
      await page.getByLabel('一句話介紹', { exact: true }).fill('確認只接受 GitHub 儲存庫。');
  await fillSkillPageContent(page);
      await page.getByRole('button', { name: '預覽投稿', exact: true }).click();
      await page.getByLabel('我同意公開這份作品介紹與來源關係', { exact: true }).check();
      await page.getByRole('button', { name: '確認並公開', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('請使用 https://github.com/');
      await page.getByRole('button', { name: '修改內容', exact: true }).click();
      await expect(page.getByLabel('作品名稱', { exact: true })).toHaveValue('稽核：非 GitHub 來源');
      await summariesReachable(page.locator('main'));
      await developmentFooter(page);
      await noOverflow(page);
      await page.screenshot({ path: `test-results/audit-skills/opensource-${width}.png`, fullPage: true });
    });

    test('community footprint offers an explicit reload after a failed read', async ({ page }) => {
      const reads = trackCatalogReads(page);
      const overview = '/api/v1/community?projection=overview';
      await page.route(url => url.pathname + url.search === overview,
        route => route.fulfill({status: 503, json: {error: {code: 'unavailable', message: 'unavailable'}}}),
        {times: 1});
      await login(page); await navigate(page, '自由工坊社群');
      const failure = page.getByRole('alert').filter({ hasText: '社群資料暫時無法載入。' });
      await expect(failure).toBeVisible();
      await failure.getByRole('button', { name: '重新載入社群足跡', exact: true }).click();
      await expect(failure).toHaveCount(0);
      await expect(page.locator('.community-metric').first()).toBeVisible();
      expect(reads).toEqual([overview, overview]);
      await expect(page.getByRole('link', { name: '查看社群開放資料 ↗', exact: true })).toBeVisible();
      const links = page.getByRole('navigation', { name: '自由工坊社群' }).getByRole('link');
      await expect(links).toHaveCount(4);
      for (const box of await links.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
      await developmentFooter(page);
      await noOverflow(page);
      await page.screenshot({ path: `test-results/audit-skills/community-${width}.png`, fullPage: true });
    });

    test('public skill page and Agent SKILL.md stay usable without a session', async ({ page }) => {
      await page.goto('/development/skills/social-post');
      await expect(page.getByRole('heading', { name: 'Hao 社群貼文技能書', level: 1 })).toBeVisible();
      const author = page.locator('[data-skill-author]');
      await expect(author).toBeInViewport();
      await author.click();
      const card = page.getByRole('dialog', { name: '自由工坊名片', exact: true });
      await expect(card).toBeVisible();
      await expect(card.getByRole('link', { name: '查看原作 GitHub ↗', exact: true })).toHaveAttribute('href', 'https://github.com/Hao0321');
      await card.getByRole('button', { name: '關閉作者名片', exact: true }).click();
      await expect(author).toBeFocused();
      await page.locator('.sp-usage-notes > summary').click();
      await expect(page.locator('.public-skill-source').getByRole('link', { name: 'Hao0321', exact: true })).toHaveAttribute('href', 'https://github.com/Hao0321');
      await summariesReachable(page.locator('body'));
      await noOverflow(page);
      const response = await page.request.get('/development/skills/social-post/SKILL.md');
      expect(response.headers()['content-type']).toContain('text/markdown');
      const [, frontmatter] = (await response.text()).split('---\n');
      const keys = frontmatter.trim().split('\n').map(line => line.split(':')[0]);
      expect(keys).toEqual(['name', 'description']);
      expect(frontmatter).toMatch(/^name: [a-z0-9-]{1,64}$/m);
      await page.screenshot({ path: `test-results/audit-skills/public-skill-${width}.png`, fullPage: true });
    });

    test('a cancelled GitHub authorization does not misstate an existing connection', async ({ page }) => {
      await page.goto('/github/callback?error=access_denied&state=synthetic');
      await expect(page.getByRole('alert')).toHaveText('你已取消這次 GitHub 授權，原有的連結狀態不受影響。需要時可回到原頁面再連結。');
      await expect(page.getByText('帳號尚未連結', { exact: false })).toHaveCount(0);
      await expect(page).toHaveURL(/\/github\/callback$/);
      await expect(page.getByRole('link', { name: '返回探索 → 資源', exact: true })).toHaveAttribute('href', '/#explore/resources');
      await noOverflow(page);
    });

    test('the shelf top connects GitHub once, returns to #skills and never stars on its own', async ({ page }) => {
      let connected = false, starWrites = 0; const connects: unknown[] = [];
      await emptyShelf(page);
      await page.route('**/api/v1/me/github', route => route.fulfill({ json: { configured: true, connected, github_user: connected ? { id: 'synthetic-shelf', login: 'synthetic-shelf' } : null } }));
      await page.route('**/api/v1/me/github/books/*/star', route => { if (route.request().method() === 'POST') starWrites++; return route.fulfill({ json: { book_id: route.request().url().split('/').at(-2), starred: false, connected } }); });
      await page.route('**/api/v1/me/github/connect', route => { connects.push(route.request().postDataJSON()); return route.fulfill({ json: { authorization_url: 'https://github.com/login/oauth/authorize?client_id=synthetic&state=synthetic' } }); });
      await page.route('https://github.com/login/oauth/authorize?*', route => route.fulfill({ contentType: 'text/html', body: '<p>Synthetic authorization</p>' }));
      await page.route('**/api/v1/me/github/complete', route => { connected = true; return route.fulfill({ json: { return_to: '#skills' } }); });
      await login(page); await navigate(page, '技能書架');
      const shelf = page.getByRole('region', { name: 'GitHub 連結', exact: true });
      await expect(shelf).toContainText('連結本身不會替你加星');
      await expect(shelf.getByRole('button', { name: '解除 GitHub 連結', exact: true })).toHaveCount(0);
      expect(await readableText(shelf, 'p')).toBeGreaterThan(0);
      await noOverflow(page);
      await page.screenshot({ path: `test-results/audit-skills/shelf-github-${width}.png` });
      await shelf.getByRole('button', { name: '連結 GitHub', exact: true }).click();
      await expect(page).toHaveURL(/^https:\/\/github\.com\/login\/oauth\/authorize\?/);
      expect(connects).toEqual([{ return_to: '#skills' }]);
      await page.goto('/github/callback?code=synthetic&state=synthetic-shelf-return-state');
      await expect(page).toHaveURL(/\/#explore\/resources$/);
      const linked = page.getByRole('region', { name: 'GitHub 連結', exact: true });
      await expect(linked).toContainText('GitHub 已連結 @synthetic-shelf');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.getByRole('button', { name: '免費預覽技能書', exact: true }).click();
      const card = page.locator('.community-library article[data-book-id="social-post"]');
      await card.locator('.skill-card-more > summary').click();
      await card.scrollIntoViewIfNeeded();
      await expect(card.getByRole('button', { name: '加星', exact: true })).toBeEnabled();
      await expect(card.getByRole('link', { name: '複製專案 ↗', exact: true })).toHaveAttribute('href', 'https://github.com/Hao0321/claude-skill-social-post/fork');
      expect(starWrites).toBe(0);
      await linked.getByRole('button', { name: '管理 GitHub 連結', exact: true }).click();
      await expect(page).toHaveURL(/\/#me\/settings\?view=connections$/);
      await expect(page.locator('[data-account-connections] > summary')).toBeFocused();
      await expect(page.locator('.github-connection-panel').getByRole('button', { name: '解除 GitHub 連結', exact: true })).toBeVisible();
      await page.reload();
      await expect(page.locator('[data-account-connections] > summary')).toBeFocused();
      await expect(page.locator('.github-connection-panel').getByRole('button', { name: '解除 GitHub 連結', exact: true })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(/\/#explore\/resources$/);
      await page.goForward();
      await expect(page.locator('[data-account-connections] > summary')).toBeFocused();
      await expect(page.locator('.github-connection-panel').getByRole('button', { name: '解除 GitHub 連結', exact: true })).toBeVisible();
      expect(starWrites).toBe(0);
    });

    test('the shelf GitHub entry reports unconfigured and failed reads honestly', async ({ page, e2eAuthPool }) => {
      let fail = true;
      await page.route('**/api/v1/me/github', route => fail ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'GitHub 連結狀態暫時無法讀取。' } } }) : route.fallback());
      // An ordinary member with no guild uses the real (unconfigured) local GitHub setting.
      await login(page, await syntheticMember(e2eAuthPool, 'github'));
      await navigate(page, '技能書架');
      const shelf = page.getByRole('region', { name: 'GitHub 連結', exact: true });
      await expect(shelf.getByRole('alert')).toBeVisible();
      await expect(shelf).not.toContainText('已連結');
      fail = false;
      await shelf.getByRole('button', { name: '重新讀取 GitHub 連結', exact: true }).click();
      await expect(shelf).toHaveCount(0);
      await expect(page.getByText('GitHub 連結尚未啟用')).toHaveCount(0);
      await noOverflow(page);
    });

    test('joining a guild from an open book refreshes grants after the dialogs close', async ({ page, e2eAuthPool }) => {
      await login(page, await syntheticMember(e2eAuthPool, 'refresh'));
      await navigate(page, '技能書架');
      await expect(page.getByRole('button', { name: '已解鎖 · 0', exact: true })).toBeVisible();
      await page.getByRole('button', { name: '未解鎖', exact: true }).click();
      // project-template is one of the AI 開發公會 books, so it leaves the locked list once granted.
      const card = page.locator('.community-library article[data-book-id="project-template"]');
      await card.getByRole('button', { name: '預覽技能書', exact: true }).click();
      const intro = page.locator('dialog.skill-intro-dialog[data-book-id="project-template"]');
      await expect(intro).toBeVisible();
      await intro.locator('.skill-intro-usage-notes > summary').click();
      await intro.getByRole('button', { name: '加入共同開發', exact: true }).click();
      const access = page.getByRole('dialog', { name: '開發啟用任務', exact: true });
      await access.getByRole('button', { name: '加入AI 開發公會', exact: true }).click();
      await expect(access.getByText('實習成員可以閱讀公會內容、在公會聊天室聊天；請會長把你設為正式成員後再發布或編輯。',{exact:true})).toBeVisible();
      const granted = await (await page.request.get('/api/v1/me/skill-books')).json() as { items: { book_id: string }[] };
      const total = new Set(granted.items.map(item => item.book_id)).size;
      expect(total).toBeGreaterThan(0);
      expect(granted.items.map(item => item.book_id)).toContain('project-template');
      // Books the guild no longer designates are 社群技能書, never granted by joining.
      expect(granted.items.map(item => item.book_id)).not.toContain('multi-ai-chat');
      // Closing the development dialog returns to the still-open book; the shelf does not re-render beneath it.
      await page.keyboard.press('Escape');
      await expect(access).toHaveCount(0);
      await expect(intro).toBeVisible();
      await expect(intro.getByRole('button', { name: '加入共同開發', exact: true })).toBeFocused();
      await expect(page.getByRole('button', { name: '已解鎖 · 0', exact: true, includeHidden: true })).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(intro).toBeHidden();
      await expect(page.getByRole('button', { name: `已解鎖 · ${total}`, exact: true })).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: `已解鎖 ${total} 本新技能書` })).toBeVisible();
      // The unlocked book left the locked list, so focus moves to the unlocked tab instead of being lost.
      await expect(page.getByRole('button', { name: `已解鎖 · ${total}`, exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('.community-library article[data-access="unlocked"]')).toHaveCount(total);
      await expect(page.locator('.community-library article[data-book-id="project-template"][data-access="unlocked"]')).toBeVisible();
      await expandSkillShelf(page.locator('.community-skill-library'));
      await expect(page.locator('.community-skill-library article[data-book-id="multi-ai-chat"]')).toBeVisible();
      await noOverflow(page);
    });
  });
}

async function openQuickstartBook(page: Page) {
  await emptyShelf(page);
  await page.route('**/api/v1/skills/supplier-client/detail', async route => {
    const response = await route.fetch(), body = await response.json();
    await route.fulfill({ response, json: { ...body, original_cache: { ...body.original_cache, quick_start: 'npm run read -- products' } } });
  });
  await login(page);
  await navigate(page, '技能書架');
  await page.getByRole('button', { name: '未解鎖', exact: true }).click();
  const trigger = page.locator('.community-library [data-book-id="supplier-client"]').getByRole('button', { name: '預覽技能書', exact: true });
  await trigger.click();
  const dialog = page.locator('dialog.skill-intro-dialog[data-book-id="supplier-client"]');
  await expect(dialog).toBeVisible();
  return { dialog, trigger };
}

test('quickstart commands copy exactly by keyboard at 390px and keep responsive and no-command gates', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.addInitScript(() => {
    const writes: string[] = [];
    Object.defineProperty(window, '__quickstartWrites', { value: writes });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { writes.push(text); } } });
  });
  const { dialog, trigger } = await openQuickstartBook(page);
  const command = dialog.locator('.skill-intro-original-start .skill-intro-command');
  await expect(command).toHaveText('npm run read -- products');
  const expected = await command.textContent();
  expect(expected).toContain('npm run read -- products');
  expect(await page.evaluate(() => (window as unknown as { __quickstartWrites: string[] }).__quickstartWrites)).toEqual([]);
  const copy = dialog.getByRole('button', { name: '複製指令', exact: true });
  await copy.focus(); await page.keyboard.press('Enter');
  await expect(dialog.getByRole('status').filter({ hasText: '指令已複製' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __quickstartWrites: string[] }).__quickstartWrites)).toEqual([expected]);
  await expect(copy).toBeFocused();
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await dialog.getByRole('button', { name: '關閉技能書介紹', exact: true }).click();
  await expect(trigger).toBeFocused(); await trigger.click();
  await expect(dialog.getByRole('status').filter({ hasText: '指令已複製' })).toHaveCount(0);
  // Check the second layout without repeating login, fixture setup or clipboard work.
  await page.setViewportSize({ width: 1280, height: 900 });
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __quickstartWrites: string[] }).__quickstartWrites)).toEqual([expected]);
  await page.keyboard.press('Escape'); await expect(trigger).toBeFocused();
  await page.locator('.community-library > .actions').getByRole('button', { name: '更多', exact: true }).click();
  await page.locator('.community-library [data-book-id="music-mv"]').getByRole('button', { name: '預覽技能書', exact: true }).click();
  const noCommand = page.locator('dialog.skill-intro-dialog[data-book-id="music-mv"]');
  await expect(noCommand).toBeVisible();
  await expect(noCommand.locator('.skill-intro-command')).toHaveCount(0);
  await expect(noCommand.getByRole('button', { name: '複製指令', exact: true })).toHaveCount(0);
  await noCommand.locator('.skill-intro-usage-notes > summary').click();
  await expect(noCommand.getByRole('heading', { name: '準備', exact: true })).toBeVisible();
});

test('quickstart rejection can select and retry, while unavailable clipboard keeps the manual fallback', async ({ page }) => {
  await page.addInitScript(() => {
    const writes: string[] = [];
    Object.defineProperty(window, '__quickstartWrites', { value: writes });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => {
      writes.push(text); if (writes.length === 1) throw new DOMException('Denied', 'NotAllowedError');
    } } });
  });
  const { dialog } = await openQuickstartBook(page);
  const command = dialog.locator('.skill-intro-original-start .skill-intro-command');
  await expect(command).toHaveText('npm run read -- products');
  const expected = await command.textContent();
  const copy = dialog.getByRole('button', { name: '複製指令', exact: true });
  await copy.click();
  await expect(dialog.getByRole('status').filter({ hasText: '未能複製' })).toBeVisible();
  await expect(dialog.getByRole('status').filter({ hasText: '指令已複製' })).toHaveCount(0);
  const select = dialog.getByRole('button', { name: '選取指令', exact: true });
  await expect(select).toBeVisible();
  await select.focus(); await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(expected);
  await expect(command).toBeFocused();
  await copy.click();
  await expect(dialog.getByRole('status').filter({ hasText: '指令已複製' })).toBeVisible();
  await expect(select).toHaveCount(0);
  await expect(dialog.getByRole('status').filter({ hasText: '未能複製' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __quickstartWrites: string[] }).__quickstartWrites)).toEqual([expected, expected]);
  // Missing API is a distinct branch: retain its real browser assertions in this same setup.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
  await copy.click();
  await expect(dialog.getByRole('status').filter({ hasText: '未能複製' })).toBeVisible();
  await expect(dialog.getByRole('status').filter({ hasText: '指令已複製' })).toHaveCount(0);
  await select.focus(); await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(expected);
  await expect(command).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { __quickstartWrites: string[] }).__quickstartWrites)).toEqual([expected, expected]);
});

test('quickstart pending copy deduplicates clicks and ignores completion after closing', async ({ page }) => {
  await page.addInitScript(() => {
    let resolveCopy: (() => void) | undefined;
    const writes: string[] = [];
    Object.defineProperties(window, {
      __quickstartWrites: { value: writes },
      __finishQuickstartCopy: { value: () => resolveCopy?.() },
    });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => {
      writes.push(text); return new Promise<void>(resolve => { resolveCopy = resolve; });
    } } });
  });
  const { dialog, trigger } = await openQuickstartBook(page);
  const copy = dialog.getByRole('button', { name: '複製指令', exact: true });
  await copy.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  await expect(dialog.getByRole('button', { name: '正在複製…', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as { __quickstartWrites: string[] }).__quickstartWrites.length)).toBe(1);
  await page.keyboard.press('Escape'); await expect(trigger).toBeFocused(); await trigger.click();
  await page.evaluate(() => (window as unknown as { __finishQuickstartCopy: () => void }).__finishQuickstartCopy());
  await expect(dialog.getByRole('button', { name: '複製指令', exact: true })).toBeEnabled();
  await expect(dialog.getByRole('status').filter({ hasText: '指令已複製' })).toHaveCount(0);
});
