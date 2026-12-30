import {test, expect} from './fixtures.js';
import {loginToHome} from './navigation.js';

type Fiber = {
  flags: number;
  memoizedProps: {canEndConsoleSession?: unknown; onHelperReady?: (action: null) => void} | null;
  child: Fiber | null;
  sibling: Fiber | null;
  alternate: Fiber | null;
};

declare global {
  interface Window {
    workspaceRenders: number;
    revokeHelper: () => void;
  }
}

test('selection and history render Workspace once and ignore the previous helper teardown', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('freedom-theme', 'guide-dragon');
    window.workspaceRenders = 0;
    // React PerformedWork, identified by the live guard prop even in minified builds.
    // Reused subtrees can still carry flags from the preceding commit.
    function visit(node: Fiber) {
      if (node.flags & 1) {
        const props = node.memoizedProps;
        if (typeof props?.canEndConsoleSession === 'function') window.workspaceRenders++;
        const publish = props?.onHelperReady;
        if (publish) window.revokeHelper = () => publish(null);
      }
      if (node.child !== node.alternate?.child) {
        for (let child = node.child; child; child = child.sibling) visit(child);
      }
    }
    Object.assign(window, {__REACT_DEVTOOLS_GLOBAL_HOOK__: {
      supportsFiber: true, inject: () => 1, onCommitFiberUnmount() {},
      onCommitFiberRoot(_: number, root: {current: Fiber}) { visit(root.current); },
    }});
  });

  await loginToHome(page);
  const nav = page.locator('.nav-primary');
  const guilds = page.getByRole('button', {name: '全部公會', exact: true});
  const me = page.getByText('編輯個人頁', {exact: true}).first();
  const shortcut = page.locator('.page-spirit-widget').getByRole('button', {name: '問路助手', exact: true});
  await nav.getByRole('button', {name: '公會', exact: true}).click();
  await expect(guilds).toBeVisible();
  await expect(shortcut).toBeEnabled();
  await page.evaluate(() => { window.workspaceRenders = 0; });

  await nav.getByRole('button', {name: '我的', exact: true}).click();
  await expect(me).toBeVisible();
  expect(await page.evaluate(() => window.workspaceRenders), 'selection including console log').toBe(1);
  const revoke = await page.evaluateHandle(() => window.revokeHelper);
  await page.evaluate(() => { window.workspaceRenders = 0; });
  await page.goBack();
  await expect(guilds).toBeVisible();
  await expect(shortcut).toBeEnabled();
  expect(await page.evaluate(() => window.workspaceRenders), 'Back including outer address update').toBe(1);

  await revoke.evaluate(async dispose => {
    dispose();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  expect(await shortcut.count(), 'late teardown must preserve the current shortcut').toBe(1);
  await shortcut.click();
  await expect(page.locator('.platform-helper dialog[open] input')).toBeFocused();
});
