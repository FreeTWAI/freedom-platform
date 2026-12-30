import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {test, expect, type Page} from './fixtures.js';
import {loginToHome,navigate,openEventOptions} from './navigation.js';

async function createDraft(page: Page) {
  await page.goto('/');
  await page.getByLabel('電子郵件', {exact: true}).fill('maker@local.test');
  await page.getByLabel('密碼', {exact: true}).fill('freedom-local-demo');
  await page.getByRole('button', {name: '登入', exact: true}).click();
  await navigate(page, '社群活動');
  await page.getByRole('button', {name: '辦活動'}).click();
  const form = page.locator('form.experience-editor');
  const title = `自動處理海報 ${Date.now()}`;
  await form.getByLabel('活動名稱').fill(title);
  await openEventOptions(page);
  await form.getByLabel('活動說明').fill('保留活動說明與原始海報，不必自己壓縮。');
  await form.getByLabel('地點',{exact:true}).fill('Discord 讀書會場地');
  await form.getByText('加上海報或影片（選填）',{exact:true}).click();
  return {form, title};
}

async function holdDecoder(page: Page) {
  // Hold the real browser decoder, then release it after the form has changed.
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window);
    Object.assign(window, {releasePoster: () => {}});
    window.createImageBitmap = ((...args: Parameters<typeof createImageBitmap>) => new Promise<ImageBitmap>(resolve => {
      Object.assign(window, {releasePoster: async () => resolve(await decode(...args))});
    })) as typeof createImageBitmap;
    Object.assign(window, {restorePosterDecoder: () => {window.createImageBitmap = decode;}});
  });
}

test('a distant event poster waits for keyboard scrolling and opens eagerly in detail', async ({page,e2eAuthPool}) => {
  await page.setViewportSize({width: 390, height: 844});
  const ids = Array.from({length: 24}, () => randomUUID());
  const far = ids.at(-1)!;
  const banner = await sharp({create: {width: 1200, height: 675, channels: 3, background: '#366177'}}).webp().toBuffer();
  await e2eAuthPool.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,state,visibility,event_kind)
    SELECT id,community_id,user_id,'海報活動 '||n,'活動說明',now()+n*interval '1 day',now()+n*interval '1 day'+interval '1 hour',
      'in_person','合成場地','published','workshop','meetup'
    FROM users CROSS JOIN unnest($1::uuid[]) WITH ORDINALITY AS events(id,n) WHERE email='maker@local.test'`, [ids]);
  try {
    await e2eAuthPool.query(`INSERT INTO community_event_banners(event_id,image_bytes) VALUES ($1,$3),($2,$3)`, [ids[0],far,banner]);
    await loginToHome(page);
    const requests: string[] = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path === `/api/v1/events/${far}/banner`) requests.push(path);
    });
    await navigate(page, '社群活動');
    const poster = (id: string) => page.locator(`img[src^="/api/v1/events/${id}/banner"]`);
    await poster(ids[0]).scrollIntoViewIfNeeded();
    await poster(ids[0]).evaluate((image: HTMLImageElement) => image.decode());
    await expect(poster(far)).not.toBeInViewport();
    expect(requests).toHaveLength(0);
    await page.keyboard.press('End');
    await expect.poll(() => requests.length).toBe(1);
    await poster(far).evaluate((image: HTMLImageElement) => image.decode());
    await page.locator(`a[href="#explore/events/${far}"]`).click();
    await expect(page.getByRole('region', {name: '活動專頁'}).getByAltText('活動海報')).toHaveJSProperty('loading', 'eager');
  } finally {
    await e2eAuthPool.query('DELETE FROM community_events WHERE event_id=ANY($1::uuid[])', [ids]);
  }
});

test('large event posters are prepared on create and edit, preserving orientation and a usable draft after invalid input', async ({page,e2eAuthPool}, testInfo) => {
  const {form, title} = await createDraft(page);
  for (const width of [390, 1440]) {
    await page.setViewportSize({width, height: width === 390 ? 844 : 900});
    await form.getByLabel('活動海報（選填）').scrollIntoViewIfNeeded();
    await page.screenshot({path: testInfo.outputPath(`before-selection-${width}.png`)});
  }
  const original = await sharp({create: {width: 5000, height: 1200, channels: 3, background: '#366177'}}).png({compressionLevel: 0}).toBuffer();
  expect(original.length).toBeGreaterThan(512 * 1024);
  const uploads: {bytes: Buffer; type: string; orientation: string}[] = [];
  await page.route('**/api/v1/events/*/banner', async route => {
    const request = route.request();
    if (request.method() === 'POST') uploads.push({bytes: request.postDataBuffer()!, type: request.headers()['content-type'], orientation: request.headers()['x-poster-orientation']});
    await route.continue();
  });
  await form.getByLabel('活動海報（選填）').setInputFiles({name: '原始海報.png', mimeType: 'image/png', buffer: original});
  await expect(form.getByText('已選擇 原始海報.png', {exact: false})).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({width, height: width === 390 ? 844 : 900});
    await form.getByLabel('活動海報（選填）').scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path: testInfo.outputPath(`prepared-${width}.png`)});
  }
  await form.getByRole('button', {name: '發布', exact: true}).click();
  const card = page.locator('.experience-card').filter({has: page.getByRole('heading', {name: title, exact: true})});
  await expect(card.locator('.experience-banner-image')).toBeVisible();
  expect(uploads).toHaveLength(1);
  expect(uploads[0].type).toBe('image/webp');
  expect(uploads[0].bytes.length).toBeLessThanOrEqual(512 * 1024);
  expect(uploads[0].orientation).toBe('landscape');
  expect(await sharp(uploads[0].bytes).metadata()).toMatchObject({width: 1600, height: 384});

  // Editing an existing pending draft remains supported; new events publish immediately.
  const event=(await e2eAuthPool.query('SELECT event_id,state FROM community_events WHERE title=$1',[title])).rows[0];
  expect(event.state).toBe('published');
  await e2eAuthPool.query("UPDATE community_events SET state='pending' WHERE event_id=$1",[event.event_id]);
  await page.reload();
  await card.getByRole('link',{name:'管理活動',exact:true}).click();
  await card.getByRole('button', {name: '編輯活動'}).click();
  await card.getByText('加上海報或影片（選填）',{exact:true}).click();
  const picker = card.getByLabel('活動海報（選填）');
  const portrait = await sharp({create: {width: 1200, height: 800, channels: 3, background: '#366177'}}).withMetadata({orientation: 6}).jpeg().toBuffer();
  await picker.setInputFiles({name: '直式照片.jpg', mimeType: 'image/jpeg', buffer: portrait});
  await expect(card.getByText('已選擇 直式照片.jpg', {exact: false})).toBeVisible();
  await picker.setInputFiles({name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image')});
  await expect(page.getByRole('alert')).toContainText('圖片無法讀取');
  await expect(card.getByText('已選擇 直式照片.jpg', {exact: false})).toBeVisible();
  await expect(card.getByLabel('活動說明')).toHaveValue('保留活動說明與原始海報，不必自己壓縮。');
  await expect(card.getByRole('button', {name: '儲存修改'})).toBeDisabled();
  await picker.setInputFiles({name: '直式照片.jpg', mimeType: 'image/jpeg', buffer: portrait});
  await card.getByRole('button', {name: '儲存修改'}).click();
  await expect(card.locator('form')).toHaveCount(0);
  expect(uploads).toHaveLength(2);
  expect(uploads[1].orientation).toBe('portrait');
  expect(uploads[1].bytes.length).toBeLessThanOrEqual(512 * 1024);
  const metadata = await sharp(uploads[1].bytes).metadata();
  expect(metadata).toMatchObject({width: 800, height: 1200});
  expect(metadata.exif).toBeUndefined();
});

test('pending poster processing blocks submission and cannot overwrite a replacement or a reopened form', async ({page}) => {
  const {form} = await createDraft(page);
  await holdDecoder(page);
  const image = await sharp({create: {width: 120, height: 80, channels: 3, background: '#366177'}}).png().toBuffer();
  await form.getByLabel('活動海報（選填）').setInputFiles({name: '舊照片.png', mimeType: 'image/png', buffer: image});
  await expect(form.getByRole('status')).toHaveText('正在處理圖片…');
  await expect(form.getByRole('button', {name: '發布', exact: true})).toBeDisabled();
  await page.evaluate(() => (window as unknown as {restorePosterDecoder(): void}).restorePosterDecoder());
  await form.getByLabel('活動海報（選填）').setInputFiles({name: '新照片.png', mimeType: 'image/png', buffer: image});
  await expect(form.getByText('已選擇 新照片.png', {exact: false})).toBeVisible();
  await page.evaluate(() => (window as unknown as {releasePoster(): Promise<void>}).releasePoster());
  await expect(form.getByText('已選擇 新照片.png', {exact: false})).toBeVisible();
  await expect(form.getByText('已選擇 舊照片.png', {exact: false})).toHaveCount(0);
  await holdDecoder(page);
  await form.getByLabel('活動海報（選填）').setInputFiles({name: '取消的照片.png', mimeType: 'image/png', buffer: image});
  await expect(form.getByRole('status')).toHaveText('正在處理圖片…');
  page.once('dialog',async dialog=>{expect(dialog.message()).toContain('尚未儲存');await dialog.accept();});
  await form.getByRole('button', {name: '返回', exact: true}).click();
  await page.getByRole('button', {name: '辦活動'}).click();
  await page.evaluate(() => (window as unknown as {releasePoster(): Promise<void>}).releasePoster());
  await expect(form.getByText('已選擇', {exact: false})).toHaveCount(0);
  await expect(form.getByRole('status')).toHaveCount(0);
  await expect(form.getByRole('button', {name: '發布', exact: true})).toBeEnabled();
});
