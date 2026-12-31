import {test,expect} from './fixtures.js';
import {COMMUNITY_GROUPS, COMMUNITY_WORK} from '../../modules/community-hub/index.js';

test('COMMUNITY-HUB-001 signed-out visitors can browse all groups and safe external links',async({page})=>{
  await page.goto('/#community-hub');
  await expect(page.getByRole('heading',{level:1,name:'社群入口總覽',exact:true})).toBeVisible();
  const hub=page.locator('.community-hub');
  for(const group of COMMUNITY_GROUPS){
    const row=hub.locator(`[data-group-id="${group.id}"]`);
    await expect(row).toBeVisible();
    await expect(row).toContainText(group.name);
    const link=row.getByRole('link');
    await expect(link).toHaveAttribute('href',group.url);
    await expect(link).toHaveAttribute('target','_blank');
    await expect(link).toHaveAttribute('rel','noopener noreferrer');
    await expect(link).toHaveAttribute('referrerpolicy','no-referrer');
  }
  for(const item of COMMUNITY_WORK)await expect(hub.locator(`a[href="#${item.tab}"]`)).toBeVisible();
  await page.getByRole('link',{name:'返回登入',exact:true}).click();
  await expect(page.getByLabel('電子郵件',{exact:true})).toBeVisible();
});

test('members can open the hub from community and the old hub address remains an alias',async({page})=>{
  await page.goto('/');await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.getByRole('navigation',{name:'主要工作區'})).toBeVisible();
  await page.goto('/#guilds/community');
  const link=page.getByRole('button',{name:'查看社群入口總覽',exact:true});await expect(link).toHaveCount(1);await link.click();
  await expect(page).toHaveURL(/#guilds\/community\/hub$/);await expect(page.locator('.community-hub')).toBeVisible();
  await expect(page.getByRole('button',{name:'查看社群入口總覽',exact:true})).toHaveCount(0);
  await page.goto('/#community-hub');await expect(page).toHaveURL(/#guilds\/community\/hub$/);await expect(page.locator('.community-hub')).toBeVisible();
});

test('friend links fit a small phone, support keyboard navigation and match the guest footer',async({page})=>{
  await page.setViewportSize({width:320,height:740});
  await page.goto('/#community-hub');
  await expect(page.getByRole('heading',{name:'友站連結',exact:true})).toBeVisible();
  const links=page.locator('.community-hub a[target="_blank"]');
  await expect(links).toHaveCount(11);
  await links.first().focus();
  await expect(links.first()).toHaveAttribute('href','https://freetwai.com');
  await page.keyboard.press('Tab');
  await expect(links.nth(1)).toBeFocused();
  for(const box of await links.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().toJSON()))){
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(320);
  }
  const destinations=await links.evaluateAll(nodes=>nodes.map(a=>a.getAttribute('href')).sort());
  await page.goto('/');
  await page.locator('details.login-more > summary').click();
  const footer=page.getByRole('navigation',{name:'自由工坊社群'}).getByRole('link');
  await expect(footer).toHaveCount(11);
  await expect(footer.last()).toBeVisible();
  expect(await footer.evaluateAll(nodes=>nodes.map(a=>a.getAttribute('href')).sort())).toEqual(destinations);
  await expect(page.locator('.community-footer a[target="_blank"][rel="noopener noreferrer"][referrerpolicy="no-referrer"]')).toHaveCount(11);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
