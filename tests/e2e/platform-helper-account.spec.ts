import {DEMO_PASSWORD} from '../../packages/testing/seed.js';
import {test, expect, type Locator} from './fixtures.js';
import {loginToHome, openFeatureSearch, signOut} from './navigation.js';

for (const phone of [true, false]) test.describe(phone ? 'phone' : 'desktop', () => {
  test.use(phone
    ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, deviceScaleFactor: 3}
    : {viewport: {width: 1366, height: 768}});

  test('finder Back and account replacement keep the guide bound to one fresh helper', async ({page}) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.name));
    await page.addInitScript(() => localStorage.setItem('freedom-theme', 'guide-dragon'));
    const activate = (button: Locator) => phone ? button.tap() : button.click();
    const memberId = async () => (await (await page.request.get('/api/v1/session')).json()).user.user_id;
    const shortcut = page.locator('.page-spirit-widget').getByRole('button', {name: '問路助手', exact: true});
    const launcher = page.locator('.platform-helper-host').getByRole('button', {name: '問路助手', exact: true});
    const dialog = page.locator('.platform-helper dialog[open]');
    const question = dialog.getByRole('textbox');

    async function checkGuide() {
      await expect(shortcut).toBeEnabled();
      const id = await launcher.getAttribute('aria-controls');
      expect(id).toBeTruthy();
      await expect(shortcut).toHaveAttribute('aria-controls', id!);
      await activate(shortcut);
      await expect(page.locator('dialog[open]')).toHaveCount(1);
      await expect(dialog).toHaveAttribute('id', id!);
      await expect(question).toBeFocused();
      await expect(question).toHaveValue('');
      await expect(dialog.getByRole('status')).toBeEmpty();
      await question.fill('合成問題');
      await page.keyboard.press('Escape');
      await expect(shortcut).toBeFocused();
      return id!;
    }

    await loginToHome(page);
    const first = await memberId();
    await openFeatureSearch(page);
    await activate(page.locator('.nav-primary').getByRole('button', {name: '公會', exact: true}));
    await expect(page.getByRole('button', {name: '全部公會', exact: true})).toBeVisible();
    await activate(page.getByRole('button', {name: '找功能', exact: true}));
    await expect(page.getByRole('dialog', {name: '找功能'})).toBeVisible();
    await expect(launcher).toHaveCount(0);
    await page.goBack();
    await expect(page.locator('.home-timeline')).toBeVisible();
    await checkGuide();

    await signOut(page);
    await expect(shortcut).toHaveCount(0);
    await expect(launcher).toHaveCount(0);
    // Stay in the same document so a reload cannot discard a stale receiver for us.
    await page.getByLabel('電子郵件', {exact: true}).fill('reviewer@local.test');
    await page.getByLabel('密碼', {exact: true}).fill(DEMO_PASSWORD);
    await activate(page.getByRole('button', {name: '登入', exact: true}));
    await expect(page.locator('.home-timeline')).toBeVisible();
    expect(await memberId()).not.toBe(first);
    const id = await checkGuide();
    await activate(launcher);
    await expect(dialog).toHaveAttribute('id', id);
    await expect(question).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(launcher).toBeFocused();
    expect(errors).toEqual([]);
  });
});
