import {adminNavigate} from './admin-navigation.js';
import {adminLabels} from '../../apps/portal-web/src/modules/admin-places';
import {TAB_TITLES} from '../../apps/portal-web/src/features/metadata';
import {resolvePortalRoute,portalHash,PORTAL_PLACES} from '../../apps/portal-web/src/portal-route';
import {GUILD_TOOLS} from '../../apps/portal-web/src/guild-tools/catalog';
import type {TabId} from '../../apps/portal-web/src/types';
import { expect, type Page, type Locator } from './fixtures.js';

/** Use the sign-in UI, then wait for the real member landing page to settle. */
export async function loginToHome(page: Page, email = 'maker@local.test') {
  await page.goto('/');
  await page.getByLabel('電子郵件', {exact:true}).fill(email);
  await page.getByLabel('密碼', {exact:true}).fill('freedom-local-demo');
  const response = page.waitForResponse(r =>
    new URL(r.url()).pathname === '/api/v1/auth/login' && r.request().method() === 'POST', {timeout:25_000});
  await page.getByRole('button', {name:'登入', exact:true}).click();
  expect((await response).status()).toBe(200);
  await expect(page.locator('.home-timeline')).toBeVisible();
}

/** Use the persistent member shortcut. Keep navigate() for journeys testing the five places and Back. */
export async function findFeature(page: Page, label: string, query?: string) {
  await page.getByRole('button', {name:'找功能', exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'找功能', exact:true});
  if (query) await dialog.getByRole('searchbox').fill(query);
  await dialog.getByRole('button', {name:label, exact:true}).click();
  await expect(dialog).toBeHidden();
}

/** Member tools are secondary; open their visible disclosure before choosing one.
 * Sign-in and the admin header use the same disclosure. */
export async function openPageTools(page:Page){
  // Wait for the actual toolbar to mount before inspecting its disclosure.
  // page.goto can finish while the first session/site reads are still pending.
  await expect(page.locator('.page-tools').first()).toBeVisible();
  const menu=page.locator('.page-tools-menu');
  if(await menu.count()){
    if(!await menu.evaluate(element=>(element as HTMLDetailsElement).open))await menu.locator(':scope > summary').click();
    await expect(menu).toHaveJSProperty('open',true);
  }
}

/** The personal disclosure stays member-controlled at every viewport size. */
export async function setHomeViewport(page:Page,size:{width:number;height:number}){
 await expect(page.locator('.home-personal')).toBeAttached();
 await page.setViewportSize(size);
}

/** Open the optional home guide through its visible mobile disclosure. */
export async function openHomeGuide(page:Page){
  // Lazy home content may mount after the shell title becomes visible.
  const guide=page.locator('.home-personal');
  await expect(guide).toBeAttached();
  if(!await guide.evaluate(element=>(element as HTMLDetailsElement).open))await guide.locator(':scope > summary').click();
  await expect(guide).toHaveJSProperty('open',true);
}

/** Learning is optional at every width; exercise the visible native disclosure. */
export async function openHomeLearning(page:Page){
  const exploration=page.locator('.home-participation-disclosure');
  await expect(exploration).toBeAttached();
  if(!await exploration.evaluate(element=>(element as HTMLDetailsElement).open))await exploration.locator(':scope > summary').click();
  await expect(exploration).toHaveJSProperty('open',true);
}

/** Reach the original profile/recommendation and module cards on the simple home. */
export async function expandHomeSections(page:Page){
  await openHomeLearning(page);
  await openHomeGuide(page);
  await expect(page.locator('.home-personal')).toBeVisible();
}

// Back/history tests still exercise the hierarchical route. Resolve its labels once per worker.
const legacyRoutes = new Map(Object.entries(TAB_TITLES).map(([tab,title]) => [title, portalHash(tab as TabId)]));
for (const [title, hash] of Object.entries({
  '模型設定':'#automation/models', '工具連線':'#automation/connections', '裝置連線':'#automation/devices',
  'AI 整理供貨商品':portalHash('supplier'), 'AI 製作銷售網站':portalHash('retail'),
  '購買與預留紀錄':portalHash('reservations'), '供貨商品管理':portalHash('stores','/supply'),
})) legacyRoutes.set(title,hash);

async function openPlaceMenu(page: Page) {
  const menu = page.getByRole('button', {name:'開啟選單', exact:true});
  if (await menu.isVisible()) await menu.click();
}

export async function openFeatureSearch(page: Page) {
  await closeChat(page);
  await openPlaceMenu(page);
}

async function openTool(page: Page, route: ReturnType<typeof resolvePortalRoute>) {
  const tool = GUILD_TOOLS.find(t => t.guild_key === route.guildKey && t.tool_id === route.toolId);
  if (!tool) throw Error('Unknown guild tool: ' + route.hash);
  await page.getByLabel('公會工具', {exact:true}).selectOption(tool.guild_key);
  await page.getByRole('button', {name:tool.title, exact:true}).click();
  if (route.tab === 'tasks') await page.getByLabel('工作檢視', {exact:true}).selectOption('discovery');
}

/** Exercise the five visible places, including the leave guard and intermediate history entries. */
export async function navigate(page: Page, name: string) {
  await expect(page.locator('.shell')).toBeVisible();
  if (name === '我的訊息') return openChat(page);
  const hash = legacyRoutes.get(name);
  if (!hash) throw Error('Unmapped navigation task: ' + name);
  const route = resolvePortalRoute(hash);
  const place = PORTAL_PLACES.find(p => p.id === route.place)!;
  await closeChat(page);
  const current = resolvePortalRoute(new URL(page.url()).hash);
  if (current.place !== route.place || route.place === 'home' || route.place === 'guilds') {
    await openPlaceMenu(page);
    const destination = page.locator('#workspace-navigation').getByRole('button', {name:place.title, exact:true, includeHidden:true});
    await destination.click();
    // Never issue a second navigation when a leave prompt was declined.
    if (await destination.getAttribute('aria-current') !== 'page') return;
  }
  if (route.toolId) return openTool(page, route);
  switch (route.tab) {
    case 'guild-workspace': return page.getByRole('button',{name:'公會管理',exact:true}).click();
    case 'community':
    case 'community-hub': return page.getByRole('button',{name:'社群',exact:true}).click();
    case 'opensource': {
      await page.getByRole('button',{name:'分享或提交',exact:true}).click();
      const composer = page.getByRole('dialog',{name:'分享',exact:true});
      await composer.getByRole('button',{name:'更多',exact:true}).click();
      return composer.getByRole('button',{name:'開源投稿',exact:true}).click();
    }
    case 'home':
    case 'guilds': return;
    default: await page.getByLabel(place.title+'檢視',{exact:true}).selectOption(hash);
  }
}

/** Choose an optional feed through the same secondary dialog a member opens. */
export async function selectSocialFeed(page: Page, name: string) {
  await page.getByRole('button', {name: '動態選項', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: '動態選項', exact: true});
  await dialog.getByRole('button', {name, exact: true}).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.social-zone')).toHaveAttribute('aria-busy', 'false');
}

/** Sign out from the profile menu: 設定 in the workspace, or the profile menu shown before onboarding is done. */
export async function signOut(page: Page) {
  const settings = page.getByRole('button', { name: '設定', exact: true });
  const preview = page.locator('.preview-profile-menu');
  await expect(settings.or(preview)).toBeVisible();
  if (await preview.isVisible()) {
    if (!await preview.evaluate(element => (element as HTMLDetailsElement).open)) await preview.locator(':scope > summary').click();
    await preview.getByRole('button', { name: '登出', exact: true }).click();
  } else {
    if (await settings.getAttribute('aria-expanded') !== 'true') await settings.click();
    await page.getByRole('menu', { name: '個人檔案' }).getByRole('menuitem', { name: '登出', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: '登入', exact: true })).toBeVisible();
}

/** Notification history is owned by the bell, separately from chats. */
export async function openNotifications(page:Page){
  await closeChat(page);
  const bell=page.locator('.notification-bell-trigger');
  if(await bell.getAttribute('aria-expanded')!=='true')await bell.click();
  const all=page.getByRole('button',{name:'查看所有通知',exact:true});
  if(await all.isVisible())await all.click();
}
export async function openChat(page:Page){
  const bubble=page.locator('.floating-messages');
  if(await bubble.getAttribute('aria-expanded')!=='true')await bubble.click();
  await expect(page.locator('#floating-message-panel')).toBeVisible();
}
export async function closeChat(page:Page){
  const panel=page.locator('#floating-message-panel');
  if(await panel.isVisible()){
    // The phone launcher is hidden while its modal is open. Its own collapse
    // button remains reachable; wait for the panel to close before another action.
    // The accessible name is translated; the last header button is the
    // universal collapse control in all five supported languages.
    const collapse=panel.locator('.floating-message-header > button').last();
    await expect(collapse).toHaveAttribute('aria-label',/\S/);
    await collapse.click();
    await expect(panel).toBeHidden();
  }
}

/** Select one complete guild workspace through the visible desktop or phone navigation. */
export async function openGuildSection(page: Page, label: string) {
  const mobile = page.getByRole('combobox', {name: '公會功能', exact: true});
  await expect(mobile.or(page.getByRole('navigation', {name: '公會功能', exact: true}))).toBeVisible();
  if (await mobile.isVisible()) await mobile.selectOption({label});
  else await page.getByRole('navigation', {name: '公會功能', exact: true}).getByRole('button', {name: label, exact: true}).click();
}

export {openAdminNavigation} from './admin-navigation.js';
export async function navigateAdmin(page:Page,name:string){
 const key = Object.entries(adminLabels).find(([,label]) => label === name)?.[0] ?? name;
 await adminNavigate(page, key);
 const workspace=page.getByRole('region',{name:`${name}工作區`,exact:true});await expect(workspace).toBeVisible();await expect(workspace).toBeFocused();await expect(page.getByRole('dialog',{name:'切換管理功能',exact:true})).toBeHidden();
}

/** Traverse real tab stops rather than programmatically forcing focus-visible. */
export async function reachByKeyboard(page:Page,target:Locator){
  await page.getByRole('link',{name:'跳到主要內容',exact:true}).focus();
  for(let steps=0;steps<40;steps++){
    await page.keyboard.press('Tab');
    if(await target.evaluate(element=>element===document.activeElement))break;
  }
  await expect(target).toBeFocused();
  expect(await target.evaluate(element=>element.matches(':focus-visible'))).toBe(true);
  expect(await target.evaluate(element=>getComputedStyle(element).outlineStyle)).not.toBe('none');
  expect(await target.evaluate(element=>parseFloat(getComputedStyle(element).outlineWidth))).toBeGreaterThan(0);
}

/** Open only the account settings needed by this journey, through visible controls. */
export async function openAccountSettings(page:Page,...labels:string[]){
  await expect(page.locator('.account-panel')).toBeVisible();
  for(const label of labels){
    const text=page.locator('.account-panel').getByText(label,{exact:true});
    const target=text.locator('xpath=ancestor-or-self::summary/parent::details');
    await expect(target).toHaveCount(1);
    const parents=target.locator('xpath=ancestor::details');
    for(let index=0;index<await parents.count();index++){
      const parent=parents.nth(index);
      if(!await parent.evaluate(element=>(element as HTMLDetailsElement).open))await parent.locator(':scope > summary').click();
    }
    if(!await target.evaluate(element=>(element as HTMLDetailsElement).open))await target.locator(':scope > summary').click();
  }
}

/** Remove the new per-member feed rows before deleting synthetic fixture users. */
export async function clearMemberAgentEvents(db: import('pg').Pool | import('pg').PoolClient, ids: string[]) {
  await db.query('DELETE FROM agent_change_events WHERE user_id=ANY($1::uuid[])', [ids]);
}

/** Reveal the retained event fields through the current optional-settings disclosure. */
export async function openEventOptions(page: Page) {
  const options=page.locator('form.experience-editor details').filter({has:page.getByText('選填設定',{exact:true}).or(page.getByText('更多設定：活動類型、人數、公會與參與範圍',{exact:true}))});
  await expect(options).toHaveCount(1);
  if(!await options.evaluate(element=>(element as HTMLDetailsElement).open))await options.locator(':scope > summary').click();
  await expect(options).toHaveJSProperty('open',true);
}

/** Reconstruct a pre-revamp pending event for the retained draft-editing tests.
 * New publication is asserted separately; this SQL is fixture setup, not a UI transition. */
export async function seedLegacyEventDraft(db: import('pg').Pool, eventId: string) {
  const result=await db.query("UPDATE community_events SET state='pending' WHERE event_id=$1 AND state='published' RETURNING event_id",[eventId]);
  expect(result.rowCount).toBe(1);
}

/** Open feature lookup in Explore; keep its current content-query history. */
export async function openExploreFeatureSearch(page: Page) {
  await closeChat(page);
  if(resolvePortalRoute(new URL(page.url()).hash).hash.split('?')[0]!=='#explore'){
    await openPlaceMenu(page);
    const explore=page.locator('#workspace-navigation').getByRole('button',{name:'探索',exact:true,includeHidden:true});
    await explore.click();
    if(resolvePortalRoute(new URL(page.url()).hash).hash.split('?')[0]!=='#explore')return;
  }
  const unified=page.getByRole('region',{name:'社群內容搜尋條件',exact:true});
  const lookup=page.locator('.place-feature-search');
  await expect(unified.or(lookup)).toBeVisible();
  if(await lookup.isVisible()&&!await lookup.evaluate(element=>(element as HTMLDetailsElement).open))await lookup.locator(':scope > summary').click();
}

/** Assert an existing task's canonical address and its current place/tool heading. */
export async function expectDestination(page: Page, legacy: string) {
  const route=resolvePortalRoute(legacy.startsWith('#')?legacy:'#'+legacy);
  const title=route.toolId?GUILD_TOOLS.find(tool=>tool.guild_key===route.guildKey&&tool.tool_id===route.toolId)!.title:PORTAL_PLACES.find(place=>place.id===route.place)!.title;
  await expect.poll(()=>new URL(page.url()).hash).toBe(route.hash);
  await expect(page.getByRole('heading',{level:1})).toHaveText(title);
}

/** Public event URLs retain their member tools behind the visible management link. */
export async function openEventManagement(page: Page, eventId?: string) {
  if(eventId)await page.goto(`/events/${eventId}`);
  const manager=page.getByRole('region',{name:'管理活動',exact:true}),detail=page.getByRole('region',{name:'活動專頁',exact:true});
  const link=page.getByRole('link',{name:'活動管理',exact:true}).or(page.getByRole('link',{name:'參與設定',exact:true}));
  await expect(manager.or(detail).or(link)).toBeVisible();
  if(!await manager.isVisible()&&!await detail.isVisible())await link.click();
  // The detail region appears before its event card loads; decide only once the card is there.
  await expect(manager.or(detail.getByRole('article').first())).toBeVisible();
  const nativeManage=detail.getByRole('link',{name:'管理活動',exact:true});
  if(await nativeManage.isVisible())await nativeManage.click();
  await expect(manager.or(detail)).toBeVisible();
  if(eventId)expect(new URL(page.url()).hash).toBe(`#explore/events/${eventId}${await manager.isVisible()?'/manage':''}`);
}

/** The native event app retains authoring, guest retry and private participation controls.
 * The default /events/:id response is now the separate server-rendered public page. */
export function eventAppPath(path:string){
  const url=new URL(path,'https://example.test');
  url.searchParams.set('app','1');
  return url.pathname+url.search+url.hash;
}

/** Guild card secondary actions (including 查看成員) are collapsed under 更多. */
export async function openGuildCardMore(card: Locator) {
  const settings = card.locator('.guild-membership-settings');
  await expect(settings).toBeAttached();
  if (!await settings.evaluate(element => (element as HTMLDetailsElement).open)) {
    await settings.locator(':scope > summary').click();
  }
  await expect(settings).toHaveJSProperty('open', true);
}

/** Expose private AI views when private_ai_enabled defaults to false (UX-M-07/UX-V-11). */
export async function enablePrivateAiViews(page: Page) {
  await page.route('**/api/v1/site?projection=flags', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), private_ai_enabled: true } });
  });
}

/** Signed-out landing secondary resources, demo shortcuts, roles and tools sit inside 更多. */
export async function openLoginMore(page: Page) {
  const more = page.locator('details.login-more');
  await expect(more.locator(':scope > summary')).toBeVisible();
  if (!await more.evaluate(element => (element as HTMLDetailsElement).open)) {
    await more.locator(':scope > summary').click();
  }
  await expect(more).toHaveJSProperty('open', true);
}

/** Skill shelf discovery tabs and purpose selects sit inside the 篩選 drawer. */
export async function openSkillFilterDrawer(shelf: Locator) {
  const drawer = shelf.locator('details.skill-library-filter-drawer');
  await expect(drawer).toBeAttached();
  if (!await drawer.evaluate(element => (element as HTMLDetailsElement).open)) {
    await drawer.locator(':scope > summary').click();
  }
  await expect(drawer).toHaveJSProperty('open', true);
}

/** Skill card secondary actions (分享技能 and GitHub star) sit inside 更多. */
export async function openSkillCardMore(card: Locator) {
  const more = card.locator('details.skill-card-more');
  await expect(more).toBeAttached();
  if (!await more.evaluate(element => (element as HTMLDetailsElement).open)) {
    await more.locator(':scope > summary').click();
  }
  await expect(more).toHaveJSProperty('open', true);
}

/** Skill shelves paginate 20 cards per page behind the 更多 button. */
export async function expandSkillShelf(shelf: Locator) {
  await expect(shelf.locator('.skill-library-count')).toBeVisible();
  const more = shelf.locator('> .actions').getByRole('button', { name: '更多', exact: true });
  for (let step = 0; step < 20 && await more.isVisible(); step++) {
    await more.click();
  }
}
