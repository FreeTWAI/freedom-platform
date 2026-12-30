import {checkPhotoRecovery, holdFirstPhoto} from './deferred-photos.js';
import {canonicalHash} from '../../apps/portal-web/src/portal-route';
import {test as memberTest} from './member-feature-fixture.js';
import {setupCartFixtureStore} from './storefront-cart-fixture.js';
import {apiLogin,fixtureStore,enableStore} from './hosted-order-fixture.js';
import {storeArea} from './hosted-store-fixture.js';
import {storeHtml} from '../../modules/agent-commerce/hosted/page.js';
import {person,login,open,post,launchStore,photoSource} from './hosted-store-fixture.js';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {test, expect, type Page, type Locator, type TestInfo} from './fixtures.js';
import {navigate, signOut, openGuildSection} from './navigation.js';
import {formatMinor} from '../../apps/portal-web/src/format.js';
import {StoreViewSchema, ProductViewSchema} from '../../contracts/guild-launchpad/v1/storefront.js';

const commerce = 'guild_commerce_sales';
const production = 'guild_commercial_production';
const notice = '店鋪／商品展示已就緒，交易尚未啟用';
const primary = (page: Page) => page.getByRole('region', {name: '主要動作', exact: true});
const flow = (page: Page) => page.getByRole('region', {name: '啟動應用', exact: true});
const storePage = (page: Page) => page.locator('.hosted-store');
const slugFor = () => 'Island-' + randomUUID().replaceAll('-', '').slice(0, 8).replace(/[0-9]/g, digit => String.fromCharCode(97 + Number(digit)));

async function catalogPhotos(page: Page) {
  const products = [1, 2, 3, 4].map(n => ({sku: 'P000' + n, title: '茶杯' + n, description: '手作茶杯', price_minor: 100}));
  const store = {slug: 'phone-shop', name: '茶器', brand: null, description: '手作', currency: 'TWD', revision: '1',
    published_at: '2026-10-20T00:00:00.000Z', transaction_state: 'not_enabled', products} as const;
  const photos = products.map(({sku}) => ({sku, photo: {read_path: '/shops/phone-shop/media/1/' + sku,
    content_type: 'image/webp', byte_size: 100, width: 120, height: 80}}));
  const html = storeHtml(store, 'catalog-grid-v1', photos);
  const image = await photoSource('cup.png', '#315500');
  await page.route('**/shops/phone-shop', async route => {
    const response = await route.fetch();
    await route.fulfill({response, status: 200, body: html});
  });
  const media = '**/shops/phone-shop/media/1/*';
  await page.context().route(media, route => route.fulfill({body: image.buffer, contentType: image.mimeType}));
  return {photos, media};
}

test('catalog photos survive a failed script on phone and desktop and print before scrolling', async ({browser, baseURL}) => {
  for (const phone of [true, false]) {
    const context = await browser.newContext({baseURL, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 3 : 1,
      viewport: phone ? {width: 390, height: 844} : {width: 1366, height: 768}});
    try {
      const page = await context.newPage();
      await catalogPhotos(page);
      await checkPhotoRecovery(page, '/shops/phone-shop', page.locator('.shop-product-photo'), phone ? 1 : 3);
    } finally { await context.close(); }
  }
});

test('phone catalog fetches nearby photos after load, distant photos on scroll and all without script', async ({browser, baseURL}) => {
  for (const javaScriptEnabled of [true, false]) {
    const context = await browser.newContext({baseURL, javaScriptEnabled, isMobile: true, hasTouch: true,
      viewport: {width: 390, height: 844}, deviceScaleFactor: 3});
    try {
      const page = await context.newPage();
      const {photos, media} = await catalogPhotos(page);
      const requests: string[] = [];
      page.on('request', r => { if (r.resourceType() === 'image') requests.push(new URL(r.url()).pathname); });
      const checkRequests = javaScriptEnabled && await holdFirstPhoto(page, media);
      await page.goto('/shops/phone-shop', {waitUntil: javaScriptEnabled ? 'domcontentloaded' : 'load'});
      const slots = page.locator('.shop-product-photo');
      await expect(slots).toHaveCount(4);
      const height = () => page.evaluate(() => document.documentElement.scrollHeight);
      const initial = await height();
      const paths = photos.map(({photo}) => photo.read_path);
      const logo = '/brand/freedom-workshop-192.webp';
      if (checkRequests) {
        await expect(slots.nth(1)).not.toBeInViewport();
        await checkRequests(slots, requests);
        await page.locator('.shop-logo').scrollIntoViewIfNeeded();
      }
      await expect.poll(() => requests.slice().sort()).toEqual([logo, ...paths]);
      await page.locator('img').evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())));
      expect(await height()).toBe(initial);
    } finally { await context.close(); }
  }
});

test('a merchant publishes service information that buyers can read on mobile without JavaScript', async ({page, browser, baseURL, e2eAuthPool}, testInfo) => {
  const member = await person(e2eAuthPool), slug = slugFor().toLowerCase();
  const description = '合成商店，僅供本機操作驗證。\n客服：shop@example.test（由合成店主處理）\n交付：先聯絡確認面交時間。\n取消與售後：請提供訂單編號聯絡店主。\n說明網址：https://example.test/' + 'long-path-'.repeat(20);
  const updated = description.replace('shop@example.test', 'updated@example.test');
  await login(page, member.email);
  const launched = await launchStore(page, '合成服務說明工作室');
  await open(page, launched.hash);
  const setup = page.getByRole('form', {name: '建立商店', exact: true});
  await setup.getByLabel('商店名稱', {exact: true}).fill('合成服務說明商店');
  await setup.getByLabel('商店網址', {exact: true}).fill(slug);
  await setup.getByRole('textbox', {name: '商店介紹', exact: true}).fill(description);
  await expect(setup.getByRole('textbox', {name: '商店介紹', exact: true})).toHaveAccessibleDescription(/客服方式.*會顯示在店首頁/);
  await setup.getByRole('button', {name: '建立商店', exact: true}).click();
  await addProduct(page, '合成展示商品', '120', '3');
  await storeArea(page, '店面');
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', {name: '預覽已儲存的展示頁', exact: true}).click();
  const preview = await popup;
  await expect(preview.getByRole('region', {name: '商店說明與聯絡', exact: true})).toHaveText('商店說明與聯絡' + description);
  await expect(preview.getByRole('navigation', {name: '商店導覽'})).toHaveCount(0);
  await preview.close();
  await page.getByRole('region', {name: '公開狀態'}).getByRole('button', {name: '發布', exact: true}).click();
  await expect(page.getByRole('region', {name: '公開狀態'})).toContainText('已公開第 1 版。');
  const anonymous = await browser.newContext({baseURL, javaScriptEnabled: false, viewport: {width: 390, height: 844}});
  try {
    const buyer = await anonymous.newPage();
    for (const path of ['', '/products/P0001', '/cart', '/checkout', '/order-access', '/orders/invalid']) {
      await buyer.goto(`/shops/${slug}${path}`);
      await buyer.getByRole('navigation', {name: '商店導覽'}).getByRole('link', {name: '商店說明', exact: true}).click();
      const information = buyer.getByRole('region', {name: '商店說明與聯絡', exact: true});
      await expect(information).toBeInViewport();
      await expect(information.getByRole('heading')).toBeFocused();
      await expect(information).toHaveText('商店說明與聯絡' + description);
      expect(await buyer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (path === '/order-access') await buyer.screenshot({path: testInfo.outputPath('merchant-info-order-access-390.png'), fullPage: true});
    }
    await buyer.setViewportSize({width: 320, height: 740});
    await buyer.goto(`/shops/${slug}/order-access`);
    expect(await buyer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await buyer.screenshot({path: testInfo.outputPath('merchant-info-order-access-320.png'), fullPage: true});
    await storeArea(page, '商店資料');
    const form = page.getByRole('form', {name: '商店資料', exact: true});
    await form.getByRole('textbox', {name: '商店介紹', exact: true}).fill(updated);
    await form.getByRole('button', {name: '儲存商店資料', exact: true}).click();
    await expect(storePage(page).getByRole('status')).toContainText('已儲存。');
    await expect(page.getByRole('region', {name: '公開狀態'})).toContainText('有變更還沒公開。');
    await buyer.goto(`/shops/${slug}/order-access`);
    await expect(buyer.getByRole('region', {name: '商店說明與聯絡', exact: true})).toContainText('shop@example.test');
    await expect(buyer.locator('body')).not.toContainText('updated@example.test');
    await storeArea(page, '店面');
    await page.getByRole('region', {name: '公開狀態'}).getByRole('button', {name: '發布更新', exact: true}).click();
    await expect(page.getByRole('region', {name: '公開狀態'})).toContainText('已公開第 2 版。');
    await buyer.reload();
    await expect(buyer.getByRole('region', {name: '商店說明與聯絡', exact: true})).toContainText('updated@example.test');
    await buyer.setViewportSize({width: 1280, height: 900});
    await buyer.goto(`/shops/${slug}/products/P0001`);
    await buyer.screenshot({path: testInfo.outputPath('merchant-info-product-1280.png'), fullPage: true});
    await storeArea(page, '商店資料');
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', {name: '停止公開', exact: true}).click();
    await expect(storePage(page).getByRole('status')).toContainText('已停止公開');
    await buyer.reload();
    await expect(buyer.locator('body')).not.toContainText('updated@example.test');
    await expect(buyer.getByRole('heading', {name: '找不到這項商品', exact: true})).toBeVisible();
  } finally {await anonymous.close();}
});

async function addProduct(page: Page, title: string, price: string, stock = '0') {
  const form = page.getByRole('form', {name: '新增商品', exact: true});
  await form.getByLabel('商品名稱', {exact: true}).fill(title);
  await form.getByLabel('價格（新臺幣 TWD）', {exact: true}).fill(price);
  await form.getByLabel('庫存', {exact: true}).fill(stock);
  await form.getByRole('button', {name: '新增商品', exact: true}).click();
  await expect(form.getByLabel('商品名稱', {exact: true})).toHaveValue('');
  await expect(storePage(page).getByRole('status')).toContainText('已新增商品。');
  await expect(storePage(page).getByRole('status')).toBeFocused();
}

test('a commerce member opens, stocks, publishes and re-enters their own store', async ({page, browser, baseURL, e2eAuthPool}) => {
  const member = await person(e2eAuthPool), slug = slugFor();
  await login(page, member.email);
  await open(page, `guilds/${commerce}`);
  await expect(primary(page).getByRole('heading')).toHaveText('線上商店');
  await expect(primary(page).getByRole('button', {name: '建立我的商店', exact: true})).toBeEnabled();
  const productionLoaded = page.waitForResponse(response => response.request().method() === 'GET'
    && new URL(response.url()).pathname === `/api/v1/guilds/${production}/launchpad`);
  await open(page, `guilds/${production}`);
  const productionResponse = await productionLoaded;
  expect(productionResponse.status()).toBe(200);
  const productionView = await productionResponse.json();
  await expect(page.getByRole('heading', {name: productionView.guild.name, level: 1, exact: true})).toBeVisible();
  // Production uses the real work panel, without a duplicate primary-action card.
  await openGuildSection(page, '我的工作');
  const productionWork = page.locator('.guild-launchpad-block').filter({has: page.getByRole('heading', {name: '我的工作', level: 2, exact: true})});
  await expect(productionWork).toBeVisible();
  await expect(productionWork.locator('.my-work')).toContainText('你還沒有業務空間。');
  await expect(page.getByRole('button', {name: '建立我的商店', exact: true})).toHaveCount(0);
  await open(page, `guilds/${commerce}`);
  await primary(page).getByRole('button', {name: '建立我的商店', exact: true}).click();
  await expect(flow(page)).toContainText('你還沒有業務空間。');
  await flow(page).getByLabel('業務空間名稱', {exact: true}).fill('小島選物工作室');
  await flow(page).getByRole('button', {name: '建立業務空間', exact: true}).click();
  await expect(flow(page)).toContainText('目前業務空間：小島選物工作室');
  await expect(flow(page).getByRole('group', {name: '工作區', exact: true}).getByRole('button', {name: '小島選物工作室', exact: true})).toHaveAttribute('aria-current', 'true');
  await flow(page).getByRole('button', {name: '產生啟動方案', exact: true}).click();
  await flow(page).getByRole('button', {name: '確認啟動', exact: true}).click();
  await expect(flow(page)).toContainText('已啟用');
  await flow(page).getByRole('button', {name: '設定我的商店', exact: true}).click();
  await expect(page).toHaveURL(/#guilds\/guild_commerce_sales\/tools\/store\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  const hash = new URL(page.url()).hash;
  const legacyHash = hash.replace('#guilds/guild_commerce_sales/tools/store/', '#stores/');
  await open(page, legacyHash);
  await expect(page).toHaveURL(new RegExp(hash + '$'));
  const setup = page.getByRole('form', {name: '建立商店', exact: true});
  await setup.getByLabel('商店名稱', {exact: true}).fill('小島選物');
  await setup.getByLabel('品牌（選填）', {exact: true}).fill('Island Picks');
  await setup.getByLabel('商店介紹', {exact: true}).fill('小島上的選物\n每天用得到的手作器物');
  await setup.getByLabel('商店網址', {exact: true}).fill(slug);
  await expect(setup.getByText(`可以使用：/shops/${slug.toLowerCase()}`, {exact: true})).toBeVisible();
  await setup.getByRole('button', {name: '建立商店', exact: true}).click();
  await expect(page.getByRole('region',{name:'接單狀態',exact:true})).toContainText('尚未開放結帳接單。待完成：發布商店、可售商品、付款方式、交付方式。');
  await addProduct(page, '手工茶杯', '350', '5');
  await addProduct(page, '麻布杯墊', '120.5');
  const product = storePage(page).locator('.hosted-store-product').filter({has: page.getByRole('heading', {name: '麻布杯墊', exact: true})});
  await product.getByRole('button', {name: '編輯', exact: true}).click();
  const edit = page.getByRole('form', {name: '編輯麻布杯墊', exact: true});
  await edit.getByLabel('商品名稱', {exact: true}).fill('亞麻杯墊');
  await edit.getByRole('button', {name: '儲存', exact: true}).click();
  await expect(storePage(page).getByRole('status')).toContainText('已儲存。');
  const prices = [formatMinor(35000, 'TWD'), formatMinor(12050, 'TWD')];
  const list = storePage(page).locator('.hosted-store-products');
  await expect(list).toContainText('手工茶杯'); await expect(list).toContainText('亞麻杯墊');
  for (const price of prices) await expect(list).toContainText(price);
  const previewOpened = page.waitForEvent('popup');
  await storeArea(page,'店面');
  await page.getByRole('link', {name: '預覽已儲存的展示頁', exact: true}).click();
  const preview = await previewOpened;
  await expect(preview.getByRole('heading', {name: '手工茶杯', exact: true})).toBeVisible();
  await expect(preview.getByRole('heading', {name: '亞麻杯墊', exact: true})).toBeVisible();
  await preview.close();
  const publishBar = page.getByRole('region', {name: '公開狀態'});
  await publishBar.getByRole('button', {name: '發布', exact: true}).click();
  await expect(page.getByRole('region', {name: '公開狀態'})).toContainText('已公開第 1 版。');
  await expect(publishBar.getByRole('link', {name: '查看公開頁', exact: true})).toHaveAttribute('href', `/shops/${slug.toLowerCase()}`);
  const anonymous = await browser.newContext({baseURL});
  try {
    const pub = await anonymous.newPage(); await pub.goto(`/shops/${slug.toLowerCase()}`);
    await expect(pub.getByRole('heading', {level: 1})).toHaveText('小島選物');
    await expect(pub.getByRole('complementary', {name: '預留與交易說明'})).toContainText('此頁不提供付款，也不會安排出貨。');
    await expect(pub.getByRole('link', {name: '登入查看預留狀態'})).toHaveAttribute('href', `/#reservations/${slug.toLowerCase()}`);
    for (const title of ['手工茶杯', '亞麻杯墊']) await expect(pub.getByRole('heading', {name: title, exact: true})).toBeVisible();
    for (const price of prices) await expect(pub.getByText(price, {exact: true})).toBeVisible();
    for (const selector of ['form', 'button', 'script', 'input']) await expect(pub.locator(selector)).toHaveCount(0);
    await expect(pub.locator('body')).not.toContainText(/購買|加入購物車|結帳|下單/);
  } finally {await anonymous.close();}
  await signOut(page); await login(page, member.email); await open(page, `guilds/${commerce}`);
  await expect(primary(page)).toContainText('小島選物・已發布');
  await openGuildSection(page, '工具目錄');
  const applications = page.locator('.guild-launchpad-block').filter({has: page.getByRole('heading', {level: 2, name: '工具目錄', exact: true})});
  const storeCard = applications.locator('.application-card').filter({has: page.getByRole('heading', {name: '線上商店', exact: true})});
  await storeCard.getByRole('button', {name: '啟動應用', exact: true}).click();
  const space = flow(page).getByRole('group', {name: '業務空間', exact: true}).getByRole('button', {name: /^小島選物工作室・/});
  await expect(space).toBeVisible();
  if (await space.getAttribute('aria-current') !== 'true') await space.click();
  await expect(space).toHaveAttribute('aria-current', 'true');
  const workspace = flow(page).getByRole('group', {name: '工作區', exact: true}).getByRole('button', {name: '小島選物工作室', exact: true});
  await expect(workspace).toBeVisible();
  if (await workspace.getAttribute('aria-current') !== 'true') await workspace.click();
  await expect(workspace).toHaveAttribute('aria-current', 'true');
  await expect(flow(page).getByRole('radio', {name: '另建獨立空白的商店', exact: true})).toBeDisabled();
  await expect(flow(page).getByText('這個業務空間已有商品資料空間，可以沿用；若要分開管理，請按上方「另開獨立商店」。', {exact: true})).toBeVisible();
  await expect(flow(page)).not.toContainText('新實例不複製既有資料，會使用額外容量。');
  await expect(flow(page).getByRole('radio', {name: /^將共用既有的零售商店（ID 尾碼 /})).toBeVisible();
  await flow(page).getByRole('button', {name: '產生啟動方案', exact: true}).click();
  const reuse = flow(page).getByRole('region', {name: '確認啟動方案', exact: true});
  await expect(reuse.getByRole('listitem').filter({hasText: '將共用既有的商品與規格'})).toHaveText('商店：將共用既有的商品與規格、庫存、訂單、商店設定與公開頁、供貨合作與選品，以及商品照片，不會複製一份。');
  await flow(page).getByRole('button', {name: '取消', exact: true}).click();
  await expect(flow(page)).toHaveCount(0);
  await expect(storeCard.getByRole('button', {name: '啟動應用', exact: true})).toBeFocused();
  await openGuildSection(page, '線上商店');
  await primary(page).getByRole('button', {name: '進入我的商店', exact: true}).click();
  await expect(page).toHaveURL(new RegExp(hash + '$'));
  await expect(storePage(page).getByRole('heading', {level: 2})).toHaveText('小島選物');
  await expect(storePage(page).locator('.hosted-store-product')).toHaveCount(2);
  await navigate(page, '我的商店');
  await expect(storePage(page).locator('article.card')).toHaveCount(1);
  await expect(storePage(page).getByRole('link', {name: '進入我的商店', exact: true})).toHaveAttribute('href', legacyHash);
  const otherMember = await person(e2eAuthPool), other = await browser.newContext({baseURL});
  try {
    const otherPage = await other.newPage(); await login(otherPage, otherMember.email); await open(otherPage, 'stores');
    await expect(storePage(otherPage)).toContainText('你還沒有商店。');
    await open(otherPage, hash); await expect(storePage(otherPage)).toContainText('找不到這間商店。');
    await expect(storePage(otherPage).getByRole('link', {name: '返回我的商店', exact: true})).toBeVisible();
  } finally {await other.close();}
});
async function theme(page: Page, value: string) {
  await page.evaluate(next => {localStorage.setItem('freedom-theme', next); document.documentElement.dataset.theme = next;
    document.documentElement.dataset.experienceProfile = next; window.dispatchEvent(new Event('freedom-theme-changed'));}, value);
}
async function capture(page: Page, container: Locator, name: string, width: number, testInfo: TestInfo) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const boxes = await container.evaluate(element => ({width: element.getBoundingClientRect().width,
    buttons: [...element.querySelectorAll('.btn')].filter(button => button.getClientRects().length > 0).map(button => ({text: button.textContent?.trim(), width: button.getBoundingClientRect().width,
      height: button.getBoundingClientRect().height, container: button.parentElement!.getBoundingClientRect().width})),
    overflow: [...element.querySelectorAll('*')].filter(child => {const r = child.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1);}).map(child => child.tagName),
  }));
  expect(boxes.overflow).toEqual([]);
  for (const box of boxes.buttons) {expect(box.width).toBeLessThanOrEqual(box.container); expect(box.height).toBeGreaterThanOrEqual(44); if (width === 1280) expect(box.width).toBeLessThan(boxes.width / 2);}
  await writeFile(testInfo.outputPath(`${name}-buttons.json`), JSON.stringify(boxes, null, 2));
  await page.screenshot({path: testInfo.outputPath(`${name}.png`), fullPage: true});
}
test('store pages stay readable in every theme and width', async ({page, browser, baseURL, e2eAuthPool}, testInfo) => {
  const member = await person(e2eAuthPool); await login(page, member.email); await page.emulateMedia({reducedMotion: 'reduce'});
  await open(page, `guilds/${commerce}`); await primary(page).getByRole('button', {name: '建立我的商店', exact: true}).click();
  await expect(flow(page).getByLabel('業務空間名稱', {exact: true})).toBeVisible();
  for (const mode of ['light', 'dark']) {await theme(page, mode); for (const width of [360, 1280]) {
    await page.setViewportSize({width, height: 900}); await capture(page, flow(page), `launch-space-${mode}-${width}`, width, testInfo);
  }}
  await flow(page).getByRole('button', {name: '取消', exact: true}).click();
  const ready = await launchStore(page, '小島選物工作室'), setup = await launchStore(page, '第二選物工作室');
  const slug = slugFor().toLowerCase();
  const created = StoreViewSchema.parse(await post(page, ready.root + '/setup', {name: '小島選物', brand: 'Island Picks', description: '小島上的選物\n每天用得到的手作器物', slug, currency: 'TWD'}, 201));
  for (const product of [{title: '手工茶杯', price_minor: 35000, stock: 5}, {title: '亞麻杯墊', price_minor: 12050, stock: 0}]) ProductViewSchema.parse(await post(page, ready.root + '/products', {...product, description: '一件日常器物'}, 201));
  StoreViewSchema.parse(await post(page, ready.root + '/publish', {}, 200, created.version!));
  for (const mode of ['light', 'dark']) {await theme(page, mode); for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({width, height: 900});
    await open(page, ready.hash); await expect(page.getByRole('region', {name: '公開狀態'})).toContainText('已公開第 1 版。'); await expect(storePage(page).locator('.hosted-store-product')).toHaveCount(2);
    await expect(page.getByRole('navigation', {name:'商店工作區'}).getByRole('button')).toHaveText(['商品','店面','商店資料','供貨合作']);
    await expect(page.getByRole('region', {name:'預留設定',exact:true})).toBeHidden();
    for (const [index, area] of (['商品', '供貨合作', '店面', '商店資料'] as const).entries()) {
      await storeArea(page, area);
      if(area==='商店資料') await expect(page.getByRole('region',{name:'預留設定',exact:true})).toBeVisible();
      else await expect(page.getByRole('region',{name:'預留設定',exact:true})).toBeHidden();
      const buttons=page.getByRole('navigation',{name:'商店工作區'}).getByRole('button');
      for(const button of await buttons.all()){const box=await button.boundingBox();expect(box?.height).toBeGreaterThanOrEqual(44);}
      await capture(page, storePage(page), `store-ready-${index}-${mode}-${width}`, width, testInfo);
    }
    await open(page, setup.hash); await expect(page.getByRole('form', {name: '建立商店', exact: true})).toBeVisible();
    await capture(page, storePage(page), `store-setup-${mode}-${width}`, width, testInfo);
  }}
  const anonymous = await browser.newContext({baseURL});
  const orderMutations: string[] = [];
  anonymous.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && /^\/api\/v1\/(hosted-stores\/[^/]+\/(quotes|orders)|me\/hosted-orders\/[^/]+\/cancel)$/.test(path)) orderMutations.push(path);
  });
  try {const pub = await anonymous.newPage(); for (const width of [320, 390, 768, 1280]) {
    await pub.setViewportSize({width, height: 900}); await pub.goto(`/shops/${slug}`); await expect(pub.getByRole('heading', {level: 1})).toHaveText('小島選物');
    expect(await pub.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(pub.getByRole('complementary', {name: '預留與交易說明'})).toContainText('此頁不提供付款，也不會安排出貨。');
    await expect(pub.locator('form,button,script,input')).toHaveCount(0);
    const links = pub.locator('.shop-notice a, .shop-footer a');
    await expect(links).toHaveCount(4);
    expect(await links.evaluateAll(elements => elements.map(element => element.getAttribute('href')))).toEqual([
      `/#reservations/${slug}`, '/', `/shops/${slug}/order-access`, '/#reservations',
    ]);
    const targets = await links.evaluateAll(elements => elements.map(element => {
      const {left, right, top, bottom, width, height} = element.getBoundingClientRect();
      return {left, right, top, bottom, width, height};
    }));
    for (const target of targets) {
      expect(target.width).toBeGreaterThanOrEqual(44); expect(target.height).toBeGreaterThanOrEqual(44);
      expect(target.left).toBeGreaterThanOrEqual(0); expect(target.right).toBeLessThanOrEqual(width);
    }
    for (let i = 0; i < targets.length; i++) for (let j = i + 1; j < targets.length; j++) {
      const a = targets[i], b = targets[j];
      expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
    }
    await links.nth(0).focus();
    await expect(links.nth(0)).toBeFocused();
    for (let i = 1; i < targets.length; i++) {
      await pub.keyboard.press('Tab'); await expect(links.nth(i)).toBeFocused();
    }
    await pub.screenshot({path: testInfo.outputPath(`store-public-${width}.png`), fullPage: true});
    for (const [name, hash] of [['登入查看預留狀態', `#reservations/${slug}`], ['查詢我的預留', '#reservations']]) {
      await pub.goto(`/shops/${slug}`);
      const link = pub.getByRole('link', {name, exact: true});
      await expect(link).toHaveAttribute('href', '/' + hash); await link.click();
      await expect(pub).toHaveURL(new URL('/' + canonicalHash(hash), baseURL).href);
      await expect(pub.getByLabel('電子郵件', {exact: true})).toBeVisible();
      await expect(pub.getByRole('button', {name: '登入', exact: true})).toBeVisible();
      expect((await pub.request.get('/api/v1/session')).status()).toBe(401);
    }
  }} finally {await anonymous.close();}
  expect(orderMutations).toEqual([]);
  expect((await e2eAuthPool.query(`SELECT count(*)::int AS n FROM commerce_orders o
    JOIN commerce_storefront_profiles p ON p.storefront_shop_id=o.public_shop_id WHERE p.slug=$1`, [slug])).rows[0].n).toBe(0);
  // A store can disappear after entry; a slug read must also use the uniform missing state.
  await page.route('**/api/v1' + setup.root + '/slug-availability?*', route => route.fulfill({status: 404, contentType: 'application/problem+json', json: {code: 'not_found', detail: '找不到這間商店。'}}));
  await page.getByRole('form', {name: '建立商店', exact: true}).getByLabel('商店網址', {exact: true}).fill('lost-store');
  await expect(storePage(page)).toContainText('找不到這間商店。');
  await expect(page.getByRole('form', {name: '建立商店', exact: true})).toHaveCount(0);
});

test('unsaved store settings survive publication controls until saved', async ({page, e2eAuthPool}, testInfo) => {
  const member = await person(e2eAuthPool); await login(page, member.email);
  const ready = await launchStore(page, '草稿保護工作室');
  const originalSlug = slugFor().toLowerCase(), nextSlug = slugFor().toLowerCase();
  await post(page, ready.root + '/setup', {name: '原商店名稱', description: '原介紹', slug: originalSlug, currency: 'TWD'}, 201);
  await post(page, ready.root + '/products', {title: '茶杯', price_minor: 35000, stock: 1, description: ''}, 201);
  await open(page, ready.hash);
  const settings = page.getByRole('form', {name: '商店資料', exact: true});
  await storeArea(page,'商店資料');
  await settings.getByLabel('商店名稱', {exact: true}).fill('尚未儲存的新名稱');
  await storeArea(page,'商店資料');
  await settings.getByRole('textbox', {name: '商店介紹', exact: true}).fill('尚未儲存的新介紹');
  await storeArea(page,'商店資料');
  await settings.getByLabel('商店網址', {exact: true}).fill(nextSlug);
  await storeArea(page,'店面');
  const publication = page.getByRole('region', {name: '公開狀態', exact: true});
  const publish = publication.getByRole('button', {name: '發布', exact: true});
  await expect(publish).toBeDisabled();
  await expect(publication).toContainText('先儲存或取消還沒儲存的修改。');
  for (const mode of ['light', 'dark']) {await theme(page, mode); for (const width of [360, 1280]) {
    await page.setViewportSize({width, height: 900});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await publication.screenshot({path: testInfo.outputPath(`store-draft-${mode}-${width}.png`)});
  }}
  await storeArea(page,'商店資料');
  await expect(settings.getByLabel('商店名稱', {exact: true})).toHaveValue('尚未儲存的新名稱');
  await expect(settings.getByRole('textbox', {name: '商店介紹', exact: true})).toHaveValue('尚未儲存的新介紹');
  await expect(settings.getByLabel('商店網址', {exact: true})).toHaveValue(nextSlug);
  await storeArea(page,'商店資料');
  await settings.getByRole('button', {name: '儲存商店資料', exact: true}).click();
  await storeArea(page,'店面');
  await expect(publish).toBeEnabled();
  await storeArea(page,'店面');
  await publish.click();
  await expect(page.getByRole('region', {name: '公開狀態'})).toContainText('已公開第 1 版。');
  const publicPage = await page.request.get(`/shops/${nextSlug}`);
  expect(publicPage.status()).toBe(200);
  const publicHtml = await publicPage.text();
  expect(publicHtml).toContain('尚未儲存的新名稱');
  expect(publicHtml).toContain('尚未儲存的新介紹');
  expect((await page.request.get(`/shops/${originalSlug}`)).status()).toBe(404);
  await storeArea(page,'商店資料');
  await settings.getByLabel('商店名稱', {exact: true}).fill('停止公開前的草稿');
  const unpublish = storePage(page).getByRole('button', {name: '停止公開', exact: true});
  await expect(unpublish).toBeDisabled();
  await storeArea(page,'商店資料');
  await expect(settings.getByLabel('商店名稱', {exact: true})).toHaveValue('停止公開前的草稿');
  await storeArea(page,'商店資料');
  await settings.getByRole('button', {name: '儲存商店資料', exact: true}).click();
  await expect(unpublish).toBeEnabled();
  page.once('dialog', dialog => dialog.accept());
  await unpublish.click();
  await expect(storePage(page).getByRole('status')).toContainText('已停止公開');
  await storeArea(page,'商店資料');
  await expect(settings.getByLabel('商店名稱', {exact: true})).toHaveValue('停止公開前的草稿');
});

test('store drafts ask before main navigation and retain edits when leaving is declined', async ({page, e2eAuthPool}) => {
  const member = await person(e2eAuthPool); await login(page, member.email);
  const ready = await launchStore(page, '導覽草稿工作室');
  await post(page, ready.root + '/setup', {name: '導覽商店', description: '', slug: slugFor().toLowerCase(), currency: 'TWD'}, 201);
  await open(page, ready.hash);
  const settings = page.getByRole('form', {name: '商店資料', exact: true});
  await storeArea(page,'商店資料');
  await settings.getByLabel('商店名稱', {exact: true}).fill('留下這份草稿');
  let prompts = 0, allowLeave = false;
  page.on('dialog', async dialog => {prompts++; expect(dialog.message()).toBe('還有尚未儲存的內容，要離開嗎？'); if (allowLeave) await dialog.accept(); else await dialog.dismiss();});
  await navigate(page, '職業公會');
  await expect(page).toHaveURL(new RegExp(canonicalHash('#' + ready.hash) + '$'));
  await expect(settings.getByLabel('商店名稱', {exact: true})).toHaveValue('留下這份草稿');
  expect(prompts).toBe(1);
  const closeMenu = page.getByRole('button', {name: '關閉選單', exact: true});
  if (await closeMenu.isVisible()) await closeMenu.click();
  await page.locator('.brand-home').click();
  await expect(page).toHaveURL(new RegExp(canonicalHash('#' + ready.hash) + '$'));
  await expect(settings.getByLabel('商店名稱', {exact: true})).toHaveValue('留下這份草稿');
  expect(prompts).toBe(2);
  await page.evaluate(() => {window.location.hash = 'home';});
  await expect.poll(() => prompts).toBe(3);
  await expect(page).toHaveURL(new RegExp(canonicalHash('#' + ready.hash) + '$'));
  await expect(settings.getByLabel('商店名稱', {exact: true})).toHaveValue('留下這份草稿');
  allowLeave = true;
  await navigate(page, '職業公會');
  await expect(page).toHaveURL(/#guilds$/);
  await expect(settings).toHaveCount(0);
  expect(prompts).toBe(4);
  await open(page, ready.hash);
  await storeArea(page,'商店資料');
  await expect(settings.getByLabel('商店名稱', {exact: true})).toHaveValue('導覽商店');
});

for (const width of [1280, 360]) test(`pending and unknown store writes keep their retry across navigation at ${width}px`, async ({page, e2eAuthPool}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  const member = await person(e2eAuthPool); await login(page, member.email);
  const ready = await launchStore(page, '操作確認工作室');
  await post(page, ready.root + '/setup', {name: '操作確認商店', description: '', slug: slugFor().toLowerCase(), currency: 'TWD'}, 201);
  await open(page, ready.hash);
  const form = page.getByRole('form', {name: '新增商品', exact: true});
  const status = storePage(page).getByRole('status');
  const title = '只建立一次的茶杯';
  const requests: {key: string | undefined; body: string | null}[] = [];
  const productIds: string[] = [];
  let releaseResponse!: () => void;
  const responseGate = new Promise<void>(resolve => {releaseResponse = resolve;});
  let committed = false, prompts = 0;
  // Accepting any draft prompt must not allow an unresolved operation to unmount.
  page.on('dialog', async dialog => {prompts++; await dialog.accept();});
  await page.route('**/api/v1' + ready.root + '/products', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    requests.push({key: route.request().headers()['idempotency-key'], body: route.request().postData()});
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    productIds.push(ProductViewSchema.parse(await response.json()).product_id);
    if (requests.length === 1) {
      committed = true;
      await responseGate;
      // The database committed, but the client cannot validate this damaged success.
      await route.fulfill({response, json: {}});
    } else await route.fulfill({response});
  });
  const savedProducts = async () => (await e2eAuthPool.query(`SELECT i.item_id FROM commerce_items i
    JOIN commerce_storefront_profiles p ON p.supply_shop_id=i.shop_id
    WHERE p.instance_id=$1 AND i.title=$2`, [ready.hash.split('/')[2], title])).rows;
  const stays = async (message: string) => {
    await expect(status).toContainText(message);
    await expect(page).toHaveURL(new RegExp(canonicalHash('#' + ready.hash) + '$'));
    await expect(form.getByLabel('商品名稱', {exact: true})).toHaveValue(title);
    expect(prompts).toBe(0);
  };
  const attemptNavigation = async (message: string) => {
    // Use an actual history traversal; seed an earlier distinct entry without leaving the store.
    await page.evaluate(hash => {
      history.replaceState(null, '', '#home');
      history.pushState(null, '', '#' + hash);
    }, ready.hash);
    await page.goBack();
    await stays(message);
    await navigate(page, '職業公會');
    await stays(message);
    const closeMenu = page.getByRole('button', {name: '關閉選單', exact: true});
    if (await closeMenu.isVisible()) await closeMenu.click();
    await page.locator('.brand-home').click();
    await stays(message);
    await page.evaluate(() => window.scrollTo(0, 0));
    await storePage(page).getByRole('link', {name: '返回我的商店', exact: true}).click();
    await stays(message);
    await page.evaluate(() => {window.location.hash = 'home';});
    await stays(message);
    const settings = page.getByRole('button', {name: '設定', exact: true});
    if (await settings.getAttribute('aria-expanded') !== 'true') await settings.click();
    await page.getByRole('menu', {name: '個人檔案'}).getByRole('menuitem', {name: '登出', exact: true}).click();
    await stays(message);
    await expect(page.getByRole('heading', {name: '登入', exact: true})).toHaveCount(0);
  };
  try {
    await form.getByLabel('商品名稱', {exact: true}).fill(title);
    await form.getByLabel('價格（新臺幣 TWD）', {exact: true}).fill('350');
    await form.getByLabel('庫存', {exact: true}).fill('1');
    await form.getByRole('button', {name: '新增商品', exact: true}).click();
    await expect.poll(() => committed).toBe(true);
    expect(await savedProducts()).toHaveLength(1);
    await attemptNavigation('正在確認原操作，請等候完成後再離開。');
    releaseResponse();
    const retry = storePage(page).getByRole('button', {name: '重試', exact: true});
    await expect(retry).toBeEnabled();
    await expect(storePage(page).getByRole('alert').filter({hasText: '尚未確認原操作'})).toHaveText('尚未確認原操作的結果，請按「重試」確認。');
    await attemptNavigation('尚未確認原操作的結果，請按「重試」確認後再離開。');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({path: testInfo.outputPath(`store-unknown-operation-${width}.png`), fullPage: true});
    expect(await savedProducts()).toHaveLength(1);
    await retry.click();
    await expect(status).toContainText('已新增商品。');
    await expect(form.getByLabel('商品名稱', {exact: true})).toHaveValue('');
    expect(requests).toHaveLength(2);
    expect(requests[0].key).toBeTruthy();
    expect(requests[1]).toEqual(requests[0]);
    expect(productIds).toHaveLength(2);
    expect(productIds[1]).toBe(productIds[0]);
    expect(await savedProducts()).toEqual([{item_id: productIds[0]}]);
    await navigate(page, '職業公會');
    await expect(page).toHaveURL(/#guilds$/);
    await expect(form).toHaveCount(0);
    expect(prompts).toBe(0);
  } finally {releaseResponse();}
});

test('saved store template survives login and matches private preview and the published page', async ({page, browser, baseURL, e2eAuthPool}, testInfo) => {
  const member = await person(e2eAuthPool); await login(page, member.email);
  const ready = await launchStore(page, '版型工作室'), slug = slugFor().toLowerCase();
  await post(page, ready.root + '/setup', {name: '版型商店', slug, currency: 'TWD'}, 201);
  await post(page, ready.root + '/products', {title: '完整商品甲', price_minor: 100, stock: 3}, 201);
  await post(page, ready.root + '/products', {title: '完整商品乙', price_minor: 200, stock: 4}, 201);
  const original = StoreViewSchema.parse(await (await page.request.get('/api/v1' + ready.root)).json());
  await post(page, ready.root + '/publish', {}, 200, original.version!);
  await open(page, ready.hash);
  await storeArea(page,'店面');
  const choice = page.getByRole('radio', {name: /^直列目錄/});
  await choice.focus(); await choice.press('Space'); await expect(choice).toBeChecked();
  const publishBar = page.getByRole('region', {name: '公開狀態'});
  await expect(publishBar.getByRole('button', {name: '發布更新', exact: true})).toHaveCount(0);
  await storeArea(page,'店面');
  await page.getByRole('button', {name: '儲存版型', exact: true}).click();
  await expect(storePage(page).getByRole('status')).toContainText('已儲存版型');
  await expect(publishBar.getByRole('button', {name: '發布更新', exact: true})).toBeEnabled();
  await storeArea(page,'店面');
  const popup = page.waitForEvent('popup'); await page.getByRole('link', {name: '預覽已儲存的展示頁', exact: true}).click();
  const preview = await popup;
  const anonymous = await browser.newContext({baseURL});
  try {
    const pub = await anonymous.newPage(); await pub.goto('/shops/' + slug);
    await expect(pub.locator('.shop-products-list')).toHaveCount(0);
    await expect(preview.locator('.shop-products-list article')).toHaveCount(2);
    expect((await anonymous.request.get('/api/v1' + ready.root + '/preview-page')).status()).not.toBe(200);
    await storeArea(page,'店面');
    await publishBar.getByRole('button', {name: '發布更新', exact: true}).click();
    await expect(page.getByRole('region', {name: '公開狀態'})).toContainText('已公開第 2 版。'); await pub.reload();
    await expect(pub.locator('.shop-products-list article')).toHaveCount(2);
    expect(await pub.locator('.shop-brand-header').innerHTML()).toBe(await preview.locator('.shop-brand-header').innerHTML());
    expect(await pub.locator('article h3').allTextContents()).toEqual(await preview.locator('article h3').allTextContents());
    expect(await pub.locator('.shop-price').allTextContents()).toEqual(await preview.locator('.shop-price').allTextContents());
    expect(await pub.locator('.shop-product-summary').allTextContents()).toEqual(await preview.locator('.shop-product-summary').allTextContents());
    await expect(preview.locator('.shop-preview-notice')).toContainText('這是未發布的預覽');
    await expect(preview.locator('meta[property^="og:"]')).toHaveCount(0);
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({width, height: 900}); await pub.setViewportSize({width, height: 900});
      for (const target of [page, pub]) expect(await target.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await choice.locator('..').evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      await pub.screenshot({path: testInfo.outputPath(`presentation-public-${width}.png`), fullPage: true});
    }
    await signOut(page); await login(page, member.email); await open(page, ready.hash); await storeArea(page,'店面'); await expect(choice).toBeChecked();
    const other = await person(e2eAuthPool), otherContext = await browser.newContext({baseURL});
    try {const stranger = await otherContext.newPage(); await login(stranger, other.email); await open(stranger, ready.hash); await expect(storePage(stranger)).toContainText('找不到這間商店。');}
    finally {await otherContext.close();}
    expect((await e2eAuthPool.query('SELECT count(*)::int AS n FROM commerce_storefront_profiles WHERE instance_id=$1', [ready.hash.split('/')[2]])).rows).toEqual([{n: 1}]);
  } finally {await preview.close(); await anonymous.close();}
});

test('unknown appearance response retains the original key and selection until canonical retry', async ({page, e2eAuthPool}) => {
  const member = await person(e2eAuthPool); await login(page, member.email);
  const ready = await launchStore(page, '版型重試工作室');
  await post(page, ready.root + '/setup', {name: '重試商店', slug: slugFor().toLowerCase(), currency: 'TWD'}, 201);
  await open(page, ready.hash);
  const requests: {key: string | undefined; body: string | null; version: string | undefined}[] = [];
  await page.route('**/api/v1' + ready.root + '/appearance', async route => {
    if (route.request().method() !== 'PATCH') return route.continue();
    requests.push({key: route.request().headers()['idempotency-key'], body: route.request().postData(), version: route.request().headers()['if-match']});
    const response = await route.fetch(); expect(response.status()).toBe(200);
    if (requests.length === 1) await route.fulfill({response, json: {}}); else await route.fulfill({response});
  });
  await storeArea(page,'店面');
  const list = page.getByRole('radio', {name: /^直列目錄/}); await list.check();
  await storeArea(page,'店面');
  await page.getByRole('button', {name: '儲存版型', exact: true}).click();
  const retry = page.getByRole('button', {name: '重試', exact: true}); await expect(retry).toBeEnabled();
  await expect(list).toBeChecked(); await expect(list).toBeDisabled();
  let prompts = 0; page.on('dialog', async d => {prompts++; await d.accept();});
  await page.evaluate(() => {location.hash = 'home';}); await expect(page).toHaveURL(new RegExp(canonicalHash('#' + ready.hash) + '$'));
  expect(prompts).toBe(0); expect(requests).toHaveLength(1);
  await retry.click(); await expect(storePage(page).getByRole('status')).toContainText('已儲存版型');
  await expect(list).toBeEnabled(); await expect(list).toBeChecked();
  expect(requests).toHaveLength(2); expect(requests[0].key).toBeTruthy(); expect(requests[1]).toEqual(requests[0]);
  expect((await e2eAuthPool.query('SELECT version::text,template_id FROM commerce_storefront_profiles WHERE instance_id=$1', [ready.hash.split('/')[2]])).rows).toEqual([{version: '2', template_id: 'catalog-list-v1'}]);
  await page.unroute('**/api/v1' + ready.root + '/appearance');
  const casAttempts: {key: string | undefined; body: string | null; version: string | undefined}[] = [];
  page.on('request', request => {if (request.method() === 'PATCH' && new URL(request.url()).pathname === '/api/v1' + ready.root + '/appearance') casAttempts.push({key: request.headers()['idempotency-key'], body: request.postData(), version: request.headers()['if-match']});});
  const session = await (await page.request.get('/api/v1/session')).json();
  const changed = await page.request.patch('/api/v1' + ready.root, {data: {name: '另一視窗更新'}, headers: {Origin: new URL(page.url()).origin, 'X-CSRF-Token': session.csrf_token, 'Idempotency-Key': randomUUID(), 'If-Match': '"2"'}});
  expect(changed.status()).toBe(200);
  await storeArea(page,'店面');
  const grid = page.getByRole('radio', {name: /^格狀目錄/}); await grid.check();
  await storeArea(page,'店面');
  await page.getByRole('button', {name: '儲存版型', exact: true}).click();
  await expect(storePage(page).getByRole('status')).toContainText('你的版型選擇仍保留');
  await expect(grid).toBeChecked(); await expect(grid).toBeEnabled();
  expect(casAttempts).toHaveLength(1); expect(casAttempts[0].version).toBe('"2"');
  expect((await e2eAuthPool.query('SELECT version::text,template_id FROM commerce_storefront_profiles WHERE instance_id=$1', [ready.hash.split('/')[2]])).rows).toEqual([{version: '3', template_id: 'catalog-list-v1'}]);
  // Only this explicit second click adopts the refreshed version, never an automatic retry.
  await storeArea(page,'店面');
  await page.getByRole('button', {name: '儲存版型', exact: true}).click();
  await expect(storePage(page).getByRole('status')).toContainText('已儲存版型');
  expect((await e2eAuthPool.query('SELECT version::text,template_id FROM commerce_storefront_profiles WHERE instance_id=$1', [ready.hash.split('/')[2]])).rows).toEqual([{version: '4', template_id: 'catalog-grid-v1'}]);
  expect(casAttempts).toHaveLength(2); expect(casAttempts[1].body).toBe(casAttempts[0].body);
  expect(casAttempts[1].version).toBe('"3"'); expect(casAttempts[1].key).toBeTruthy(); expect(casAttempts[1].key).not.toBe(casAttempts[0].key);
});

test('published store and product links can be copied from the editor', async ({page, context, browser, e2eAuthPool}, testInfo) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const member = await person(e2eAuthPool); await login(page, member.email);
  const ready = await launchStore(page, '複製連結工作室');
  const slug = slugFor().toLowerCase();
  await post(page, ready.root + '/setup', {name: '小島選物', brand: 'Island Picks', description: '小島上的選物', slug, currency: 'TWD'}, 201);
  for (const product of [{title: '手工茶杯', price_minor: 35000, stock: 5, description: '日常杯子'}, {title: '麻布杯墊', price_minor: 12050, stock: 0, description: '杯墊'}]) {
    await post(page, ready.root + '/products', product, 201);
  }
  await open(page, ready.hash);
  await storeArea(page,'店面');
  const publication = page.getByRole('region', {name: '公開狀態', exact: true});
  const storeLink = publication.getByRole('button', {name: '複製連結', exact: true});
  const productLinks = storePage(page).getByRole('button', {name: '複製商品連結', exact: true});
  await storeArea(page,'店面');
  const heldLine = '發布更新後才能複製商品連結。';
  await expect(storeLink).toHaveCount(0);
  await expect(productLinks).toHaveCount(0);
  await expect(page.getByText(heldLine, {exact: true})).toHaveCount(0);
  await publication.getByRole('button', {name: '發布', exact: true}).click();
  await expect(page.getByRole('region', {name: '公開狀態'})).toContainText('已公開第 1 版。');
  await expect(publication.getByRole('link', {name: '查看公開頁', exact: true})).toHaveAttribute('href', `/shops/${slug}`);
  await storeArea(page,'商品');
  await expect(productLinks).toHaveCount(2);
  await expect(page.getByText(heldLine, {exact: true})).toHaveCount(0);
  await storeArea(page,'店面');
  await storeLink.click();
  await expect(publication.getByRole('status')).toHaveText('已複製連結');
  await expect(storeLink).toBeFocused();
  await expect(storePage(page).getByText('已複製連結', {exact: true})).toHaveCount(1);
  const storeUrl = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  const origin = new URL(page.url()).origin;
  expect(storeUrl.origin).toBe(origin);
  expect(storeUrl.href).toBe(new URL(`/shops/${slug}`, page.url()).href);
  await storeArea(page,'商品');
  for (const title of ['手工茶杯', '麻布杯墊']) {
    const row = storePage(page).locator('.hosted-store-product').filter({has: page.getByRole('heading', {name: title, exact: true})});
    const copyProduct = row.getByRole('button', {name: '複製商品連結', exact: true});
    await copyProduct.click();
    await expect(row.getByRole('status')).toHaveText('已複製連結');
    await expect(row.getByText('已複製連結', {exact: true})).toBeVisible();
    await expect(copyProduct).toBeFocused();
    await expect(storePage(page).getByText('已複製連結', {exact: true})).toHaveCount(1);
    const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(copied.origin).toBe(origin);
    const tab = await browser.newPage();
    try {
      await tab.goto(copied.href);
      const shareHref = await tab.getByRole('link', {name: '商品分享連結', exact: true}).getAttribute('href');
      const share = new URL(shareHref ?? '', tab.url());
      expect(share.origin).toBe(new URL(tab.url()).origin);
      expect(copied.href).toBe(share.href);
      await expect(tab.getByRole('heading', {level: 1, name: title, exact: true})).toBeVisible();
    } finally {await tab.close();}
  }
  for (const mode of ['light', 'dark']) {
    await theme(page, mode);
    for (const width of [390, 1440]) {
      await page.setViewportSize({width, height: width === 390 ? 844 : 900});
      await storeArea(page,'店面');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const box = await publication.getByRole('button', {name: '複製連結', exact: true}).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await publication.screenshot({path: testInfo.outputPath(`publish-copy-${mode}-${width}.png`)});
      if (mode === 'light' && width === 390) {
        await storeArea(page,'商品');
        const copiedRow = storePage(page).locator('.hosted-store-product').filter({has: page.getByRole('heading', {name: '麻布杯墊', exact: true})});
        await copiedRow.screenshot({path: testInfo.outputPath('product-copy-light-390.png')});
      }
    }
  }
  await page.setViewportSize({width: 1280, height: 900});
  await storeArea(page,'商品');
  const row = storePage(page).locator('.hosted-store-product').filter({has: page.getByRole('heading', {name: '手工茶杯', exact: true})});
  await row.getByRole('button', {name: '編輯', exact: true}).click();
  const edit = page.getByRole('form', {name: '編輯手工茶杯', exact: true});
  await edit.getByLabel('商品名稱', {exact: true}).fill('手工茶杯改款');
  await edit.getByRole('button', {name: '儲存', exact: true}).click();
  await expect(storePage(page).getByRole('status')).toContainText('已儲存。');
  await expect(productLinks).toHaveCount(0);
  await expect(page.getByText(heldLine, {exact: true})).toBeVisible();
  await storeArea(page,'店面');
  await expect(storeLink).toBeVisible();
  await storeLink.click();
  await expect(publication.getByRole('status')).toHaveText('已複製連結');
  await expect(storeLink).toBeFocused();
  expect(new URL(await page.evaluate(() => navigator.clipboard.readText())).href).toBe(new URL(`/shops/${slug}`, page.url()).href);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: () => Promise.reject(new DOMException('blocked', 'NotAllowedError'))}});
  });
  await page.reload();
  await open(page, ready.hash);
  await storeArea(page,'商品');
  await expect(productLinks).toHaveCount(0);
  await storeArea(page,'店面');
  await expect(storeLink).toBeVisible();
  await storeLink.click();
  const manual = publication.getByLabel('手動複製連結', {exact: true});
  await expect(manual).toBeVisible();
  await expect(manual).toHaveJSProperty('readOnly', true);
  await expect(manual).toHaveValue(new URL(`/shops/${slug}`, page.url()).href);
  await expect(manual).toBeFocused();
  expect(await manual.evaluate(element => {const field = element as HTMLInputElement; return field.selectionStart === 0 && field.selectionEnd === field.value.length;})).toBe(true);
  await expect(publication.getByRole('status')).toHaveText('無法自動複製，請選取並複製下方內容');
  await expect(storePage(page).getByText('無法自動複製，請選取並複製下方內容', {exact: true})).toHaveCount(1);
  await publication.getByRole('button', {name: '發布更新', exact: true}).click();
  await expect(page.getByRole('region', {name: '公開狀態'})).toContainText('已公開第 2 版。');
  await storeArea(page,'商品');
  await expect(productLinks).toHaveCount(2);
  await page.addInitScript(() => {
    const pending: {resolve: () => void; reject: (error: Error) => void}[] = [];
    Object.assign(window, {settleStoreCopy(ok: boolean) {
      const item = pending.shift();
      if (!item) throw new Error('no pending copy');
      if (ok) item.resolve();
      else item.reject(new DOMException('blocked', 'NotAllowedError'));
    }});
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: () => new Promise<void>((resolve, reject) => {pending.push({resolve, reject});})}});
  });
  await page.reload();
  await open(page, ready.hash);
  const cup = storePage(page).locator('.hosted-store-product').filter({has: page.getByRole('heading', {name: '手工茶杯改款', exact: true})});
  const copyCup = cup.getByRole('button', {name: '複製商品連結', exact: true});
  const editCup = cup.getByRole('button', {name: '編輯', exact: true});
  await copyCup.click();
  await expect(copyCup).toHaveAttribute('aria-busy', 'true');
  await expect(editCup).toBeEnabled();
  await editCup.click();
  await expect(page.getByRole('form', {name: '編輯手工茶杯改款', exact: true})).toBeVisible();
  await storeArea(page,'店面');
  await expect(storeLink).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => {
    const settle = (window as Window & {settleStoreCopy?: (ok: boolean) => void}).settleStoreCopy;
    if (!settle) throw new Error('missing settleStoreCopy');
    settle(false);
  });
  await expect(storeLink).not.toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)))));
  await expect(storePage(page).getByText('已複製連結', {exact: true})).toHaveCount(0);
  await expect(storePage(page).getByText('無法自動複製，請選取並複製下方內容', {exact: true})).toHaveCount(0);
  await expect(page.getByLabel('手動複製連結', {exact: true})).toHaveCount(0);
  const editForm = page.getByRole('form', {name: '編輯手工茶杯改款', exact: true});
  await storeArea(page,'商品');
  await editForm.getByRole('button', {name: '取消', exact: true}).click();
  await expect(editForm).toHaveCount(0);
  await expect(storePage(page).getByText('已複製連結', {exact: true})).toHaveCount(0);
  await expect(storePage(page).getByText('無法自動複製，請選取並複製下方內容', {exact: true})).toHaveCount(0);
  await expect(page.getByLabel('手動複製連結', {exact: true})).toHaveCount(0);
  await storeArea(page,'店面');
  await storeLink.click();
  await expect(storeLink).toHaveAttribute('aria-busy', 'true');
  await storeArea(page,'商店資料');
  const unpublish = storePage(page).getByRole('button', {name: '停止公開', exact: true});
  await expect(unpublish).toBeEnabled();
  page.once('dialog', dialog => dialog.accept());
  await unpublish.click();
  const completion = storePage(page).locator('p[role="status"][tabindex="-1"]');
  await expect(completion).toContainText('已停止公開');
  await page.evaluate(() => {
    const settle = (window as Window & {settleStoreCopy?: (ok: boolean) => void}).settleStoreCopy;
    if (!settle) throw new Error('missing settleStoreCopy');
    settle(true);
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)))));
  await expect(storePage(page).getByText('已複製連結', {exact: true})).toHaveCount(0);
  await expect(completion).toContainText('已停止公開');
  await expect(publication.getByRole('button', {name: '複製連結', exact: true})).toHaveCount(0);
  await expect(storePage(page).getByRole('button', {name: '複製商品連結', exact: true})).toHaveCount(0);
  await expect(page.getByLabel('手動複製連結', {exact: true})).toHaveCount(0);
});

test('publish bar guides a new store from first product to publication and dirty republish', async ({page, e2eAuthPool}) => {
  const member = await person(e2eAuthPool), slug = slugFor().toLowerCase();
  await login(page, member.email);
  const ready = await launchStore(page, '發布狀態列工作室');
  await post(page, ready.root + '/setup', {name: '狀態列測試店', slug, currency: 'TWD'}, 201);
  await open(page, ready.hash);

  const bar = page.getByRole('region', {name: '公開狀態', exact: true});
  await expect(bar).toContainText('還沒公開。下一步：新增第一件商品。');
  await expect(bar.getByRole('button', {name: '發布', exact: true})).toHaveCount(0);

  await storeArea(page, '店面');
  await bar.getByRole('button', {name: '新增商品', exact: true}).click();
  await expect(page.getByRole('form', {name: '新增商品', exact: true})).toBeFocused();

  await addProduct(page, '手工陶杯', '420', '3');
  await expect(bar).toContainText('還沒公開。下一步：發布商店。');
  const publish = bar.getByRole('button', {name: '發布', exact: true});
  await expect(publish).toBeEnabled();
  await publish.click();

  await expect(bar).toContainText('已公開第 1 版。');
  await expect(bar.getByRole('link', {name: '查看公開頁', exact: true})).toHaveAttribute('href', `/shops/${slug}`);
  await expect(bar.getByRole('button', {name: '發布', exact: true})).toHaveCount(0);
  await expect(bar.getByRole('button', {name: '發布更新', exact: true})).toHaveCount(0);

  const row = storePage(page).locator('.hosted-store-product').filter({has: page.getByRole('heading', {name: '手工陶杯', exact: true})});
  await row.getByRole('button', {name: '編輯', exact: true}).click();
  const edit = page.getByRole('form', {name: '編輯手工陶杯', exact: true});
  await edit.getByLabel('商品名稱', {exact: true}).fill('手工陶杯改款');
  await edit.getByRole('button', {name: '儲存', exact: true}).click();
  await expect(storePage(page).getByRole('status')).toContainText('已儲存。');

  await expect(bar).toContainText('有變更還沒公開。');
  const republish = bar.getByRole('button', {name: '發布更新', exact: true});
  await expect(republish).toBeEnabled();
  await republish.click();
  await expect(bar).toContainText('已公開第 2 版。');
  await expect(bar.getByRole('button', {name: '發布更新', exact: true})).toHaveCount(0);
});

test('merchant order status follows readiness, isolates failures and preserves unsaved product drafts',async({browser,e2eAuthPool},info)=>{
 const store=await setupCartFixtureStore(e2eAuthPool,browser,true,false,{realAdmission:true,supplierConsoleEnabled:false}),context=await browser.newContext({baseURL:store.origin});
 try {
  await context.route(url=>!['127.0.0.1','localhost'].includes(url.hostname),route=>route.abort());
  const session=await apiLogin(context,store.origin,store.seller.email),page=await context.newPage(),hash=`#stores/${store.tenant}/${store.instance}`;
  const current=await (await context.request.get('/api/v1'+store.root)).json();
  const saved=await context.request.patch('/api/v1'+store.root,{headers:{Origin:store.origin,'X-CSRF-Token':session.csrf_token,'Idempotency-Key':randomUUID(),'If-Match':`"${current.version}"`},data:{description:'合成商店；交付與售後請聯絡店主。'}});
  expect(saved.status()).toBe(200);await store.sellerPost(store.root+'/publish',{},200,(await saved.json()).version);
  await page.goto('/'+hash);const banner=page.getByRole('region',{name:'接單狀態',exact:true});
  await expect(banner).toContainText('待完成：付款方式、交付方式');
  await expect(banner.getByRole('link',{name:'檢查開店準備',exact:true})).toHaveCount(0);
  await page.locator('.hosted-seller-order-links').getByRole('link',{name:'開店準備',exact:true}).click();await expect(page.locator('.commerce-readiness')).toBeVisible();
  await page.goto('/'+hash);await store.saveOfflineFixture();
  const refresh=()=>banner.getByRole('button',{name:'更新接單狀態',exact:true}).click();
  await refresh();await expect(banner).toContainText('開店設定已備妥，等待平台確認後才能接受結帳訂單。');
  const admission=await store.admission('',{tenant_id:store.tenant,instance_id:store.instance,reason:'合成本機庫存驗證'});
  await refresh();await expect(banner).toContainText('目前已開放接單；買家可依商店設定結帳。');
  const shippingPath='/api/v1'+store.root+'/shipping-profile',shipping=await (await context.request.get(shippingPath)).json();
  const saveDelivery=async(version:string,options:unknown[])=>{const response=await context.request.put(shippingPath,{headers:{Origin:store.origin,'X-CSRF-Token':session.csrf_token,'Idempotency-Key':randomUUID(),'If-Match':`"${version}"`},data:{...shipping.profile,delivery_options:options}});expect(response.status()).toBe(200);};
  await saveDelivery('1',[]);await refresh();await expect(banner).toContainText('結帳入口已開放；交付方式尚未完成，買家目前無法完成下單。');
  await saveDelivery('2',shipping.profile.delivery_options);await refresh();await expect(banner).toContainText('目前已開放接單；買家可依商店設定結帳。');
  for(const width of [390,768,1440]){
   await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await expect(page.locator('#store-products-panel .merchant-inventory-definition')).toHaveCount(1);
   const button=banner.getByRole('button',{name:'更新接單狀態',exact:true});await expect(button).toHaveClass(/btn-small/);
   expect(await button.evaluate(el=>el.getBoundingClientRect().width)).toBeLessThan(240);
   expect(await page.locator('.merchant-inventory-values').first().evaluate(el=>getComputedStyle(el).fontVariantNumeric)).toContain('tabular-nums');
   await page.screenshot({path:info.outputPath(`stock-store-on-${width}.png`),fullPage:true});
  }
  const article=page.locator('.hosted-store-product').filter({has:page.getByRole('heading',{name:store.products[0].title,exact:true})});
  await article.getByRole('button',{name:'編輯',exact:true}).click();const form=page.getByRole('form',{name:'編輯'+store.products[0].title,exact:true}),title=form.getByLabel('商品名稱',{exact:true});await title.fill('尚未儲存的合成標題');
  await store.admission('/'+admission.admission_id+'/revoke',{reason:'合成暫停接單驗證'});await refresh();await expect(banner).toContainText('這間商店目前已暫停接受新結帳訂單');await expect(title).toHaveValue('尚未儲存的合成標題');
  await page.route('**/overview',async route=>{const response=await route.fetch(),data=await response.json();data.instance_id=randomUUID();await route.fulfill({response,json:data});});await refresh();await expect(banner).toContainText('暫時無法確認這間商店是否接單');await expect(title).toHaveValue('尚未儲存的合成標題');await page.unroute('**/overview');
  await page.route('**/overview',route=>route.fulfill({status:503,json:{detail:'合成讀取失敗',code:'unavailable'}}));await refresh();await expect(banner).toContainText('暫時無法確認這間商店是否接單');await expect(banner.getByRole('button',{name:'更新接單狀態',exact:true})).toBeVisible();await expect(title).toHaveValue('尚未儲存的合成標題');
  await page.unroute('**/overview');await refresh();await expect(banner).toContainText('這間商店目前已暫停接受新結帳訂單');
  await page.route('**/overview',route=>route.fulfill({status:403,json:{detail:'合成權限拒絕',code:'capability_denied'}}));await refresh();await expect(banner).toContainText('暫時無法確認這間商店是否接單');await expect(banner.getByRole('button')).toHaveCount(0);await expect(title).toHaveValue('尚未儲存的合成標題');
  page.once('dialog',dialog=>dialog.accept());await form.getByRole('button',{name:'取消',exact:true}).click();
  await page.unroute('**/overview');await page.goto('/'+hash+'/orders/reservations');const checkoutLink=page.getByRole('link',{name:'結帳訂單',exact:true});await expect(checkoutLink).toHaveAttribute('href',hash+'/orders');await expect(checkoutLink).toHaveClass(/btn-small/);
 } finally {try{await context.close();}finally{await store.close();}}
});

memberTest.describe('merchant stock with checkout disabled',()=>{
memberTest.use({memberFeatures:{guildLaunchpadEnabled:true,hostedReservationsEnabled:true}});
memberTest('merchant checkout OFF keeps both original banners, skips readiness and shows held stock in supply terms',async({browser,baseURL,e2eAuthPool},info)=>{
 const store=await fixtureStore(e2eAuthPool,browser,baseURL!),context=await browser.newContext({baseURL});
 try {
  await context.route(url=>!['127.0.0.1','localhost'].includes(url.hostname),route=>route.abort());
  await apiLogin(context,baseURL!,store.seller.email);const page=await context.newPage();let overviewReads=0;
  page.on('request',request=>{if(new URL(request.url()).pathname.endsWith('/overview'))overviewReads++;});
  const hash=`#stores/${store.tenant}/${store.instance}`;await page.goto('/'+hash);
  await expect(page.locator('.hosted-store > .banner[role="note"]')).toHaveText(notice);
  await enableStore(e2eAuthPool,store.instance);const session=await apiLogin(context,baseURL!,store.buyer.email);
  const post=async(path:string,data:unknown)=>{const response=await context.request.post('/api/v1'+path,{headers:{Origin:baseURL!,'X-CSRF-Token':session.csrf_token,'Idempotency-Key':randomUUID()},data});expect(response.status()).toBe(201);return response.json();};
  const quote=await post(`/hosted-stores/${store.slug}/quotes`,{publication_revision:'1',items:[{sku:store.product.sku,quantity:2}]});
  await post(`/hosted-stores/${store.slug}/orders`,{quote_id:quote.quote_id,terms_sha256:quote.terms_sha256,client_order_id:randomUUID()});
  await apiLogin(context,baseURL!,store.seller.email);await page.reload();
  await expect(page.locator('.hosted-store > .banner[role="note"]')).toHaveText('已開放 30 分鐘庫存預留；付款與出貨尚未啟用。');
  await expect(page.locator('.merchant-inventory-values')).toHaveText('庫存 4・已占用 2・可售 2');await expect(page.locator('.merchant-inventory-breakdown')).toContainText('預留中 2');await expect(page.locator('.merchant-inventory-breakdown')).toContainText('已付款待出貨 0');
  await page.getByRole('button',{name:'供貨條件',exact:true}).click();await expect(page.getByRole('form',{name:store.product.title+'供貨條件',exact:true})).toBeVisible();
  for(const width of [390,768,1440]){
   await page.setViewportSize({width,height:900});await expect(page.locator('.merchant-inventory-definition')).toHaveCount(1);
   await expect(page.locator('.merchant-inventory-values')).toHaveText('庫存 4・已占用 2・可售 2');
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.screenshot({path:info.outputPath(`stock-supply-terms-off-${width}.png`),fullPage:true});
  }
  await page.goto('/'+hash+'/orders');await expect(page.getByRole('heading',{name:'商店預留訂單',exact:true})).toBeVisible();await expect(page.getByRole('link',{name:'結帳訂單',exact:true})).toHaveCount(0);
  expect(overviewReads).toBe(0);
 } finally {await context.close();}
});

});
