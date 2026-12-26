import {expect, type Page} from './fixtures.js';

export async function openAdminNavigation(page: Page) {
  const menu = page.getByRole('navigation', {name: '平台管理選單', exact: true});
  const trigger = page.getByRole('button', {name: '開啟管理選單', exact: true});
  await expect(trigger.or(menu).first()).toBeVisible();
  if (!(await menu.isVisible())) await trigger.click();
  await expect(menu).toBeVisible();
  return menu;
}

/** Exercise the same shortcut at both breakpoints, with no intermediate workspace requests. */
export async function adminNavigate(page: Page, key: string) {
  const menu = await openAdminNavigation(page);
  await menu.getByRole('combobox', {name: '直接開啟管理功能'}).selectOption(key);
}
