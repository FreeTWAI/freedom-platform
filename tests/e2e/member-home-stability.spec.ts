import {DEMO_PASSWORD, DEMO_USERS} from '../../packages/testing/seed.js';
import {expect, test, type Page, type Route} from './fixtures.js';

// Match the member-home audit. The local demo banner and a second time zone
// on each event can both be larger than the artwork.
test.use({timezoneId: 'Asia/Taipei'});

type Paints = {shift: number; hero: boolean};
type ObservedWindow = typeof window & {paints: Paints};

function observeHome() {
  localStorage.setItem('freedom-seasonal-theme', 'newyear');
  const paints: Paints = {shift: 0, hero: false};
  (window as ObservedWindow).paints = paints;
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      const shift = entry as PerformanceEntry & {hadRecentInput: boolean; value: number};
      if (!shift.hadRecentInput) paints.shift += shift.value;
    }
  }).observe({type: 'layout-shift', buffered: true});
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      const {element, url} = entry as PerformanceEntry & {element: Element; url: string};
      paints.hero = element === document.querySelector('img.seasonal-hero-art') &&
        url === new URL('/art/seasonal/newyear-hero.webp', location.origin).href;
    }
  }).observe({type: 'largest-contentful-paint', buffered: true});
}

async function hold(page: Page, path: string, respond: (route: Route) => Promise<void>) {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(url => url.pathname === path, async route => {
    await held;
    await respond(route);
  });
  return release;
}

async function paint(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

test.beforeEach(async ({page, baseURL}) => {
  const login = await page.request.post('/api/v1/auth/login', {
    headers: {Origin: new URL(baseURL!).origin}, data: {email: DEMO_USERS[0].email, password: DEMO_PASSWORD},
  });
  expect(login.status()).toBe(200);
  await page.addInitScript(observeHome);
  await page.route('**/api/v1/site?projection=flags', async route => {
    const response = await route.fetch();
    await route.fulfill({response, json: {...await response.json(), demo_accounts_enabled: false}});
  });
});

for (const viewport of [{width: 390, height: 844}, {width: 1366, height: 768}]) {
  for (const fail of [false, true]) test(`home stays in place at ${viewport.width}px with ${fail ? 'failed' : 'delayed'} reads`, async ({page}) => {
    await page.setViewportSize(viewport);
    const reply = (json: unknown) => (route: Route) => route.fulfill(fail ? {status: 503, json: {}} : {json});
    const art = await hold(page, '/art/seasonal/newyear-hero.webp', route => fail ? route.abort() : route.continue());
    // A slow or empty event list must not block the composer.
    const events = await hold(page, '/api/v1/events', reply({view: 'recent', items: []}));
    const credit = await hold(page, '/api/v1/me/credit', reply({credits: []}));
    const feed = await hold(page, '/api/v1/social-posts', reply({items: [], next_cursor: null, can_hide: false}));
    await page.goto('/#home', {waitUntil: 'domcontentloaded'});
    const timeline = page.locator('.home-timeline');
    await expect(timeline.locator('.social-write-trigger')).toBeVisible();
    await expect(page.locator('.home-credit-line')).toHaveText('查看我的貢獻');
    await paint(page);

    art();
    const creditResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/me/credit');
    credit();
    await creditResponse;
    if (!fail) await expect(page.locator('.home-credit-line')).toContainText('首次分享');
    await paint(page);
    const eventsResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/events');
    events();
    await eventsResponse;
    if (fail) await expect(page.getByText('活動暫時無法載入')).toBeVisible();
    await paint(page);
    feed();
    await expect(timeline.locator('.social-zone')).toHaveAttribute('aria-busy', 'false');
    await expect(timeline.locator(fail ? '[role="alert"]' : '.empty')).toBeVisible();
    await paint(page);
    const paints = () => page.evaluate(() => (window as ObservedWindow).paints);
    expect((await paints()).shift, 'total layout shift').toBeLessThanOrEqual(0.05);
    if (fail) {
      await expect(page.locator('.seasonal-share')).toBeEnabled();
      await expect(page.locator('.home-credit-line')).toHaveText('查看我的貢獻');
    }
    else await expect.poll(async () => (await paints()).hero).toBe(true);
  });
}

test.describe('cold member pages on a phone', () => {
  test.use({viewport: {width: 390, height: 844}, deviceScaleFactor: 3, isMobile: true, hasTouch: true});

  test.beforeEach(async ({page}) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 0.75 * 1024 * 1024 / 8,
    });
    await cdp.send('Emulation.setCPUThrottlingRate', {rate: 4});
  });

  test('home with upcoming events and posts stays below 0.1 CLS', async ({page}) => {
    const items = Array.from({length: 6}, (_, i) => ({
      event_id: `00000000-0000-4000-8000-00000000000${i}`, title: `技能書共讀活動 第 ${i + 1} 場`, starts_at: '2030-01-01T06:00:00Z',
    }));
    let reads = 0;
    await page.route('**/api/v1/events?view=recent', route => {
      reads++;
      return route.fulfill({json: {view: 'recent', items}});
    });
    const post = {
      post_id: '10000000-0000-4000-8000-000000000001', kind: 'note', title: '共讀心得', note: '共讀心得',
      author: {user_id: '10000000-0000-4000-8000-000000000009', display_name: '共讀夥伴', avatar_url: null},
      created_at: '2026-10-25T00:00:00Z', revision: 1, like_count: 0, comment_count: 0, tags: [], mentions: [],
    };
    await page.route('**/api/v1/social-posts?kind=note', route => route.fulfill({json: {items: [post], next_cursor: null, can_hide: false}}));
    await page.goto('/#home');
    await page.locator('.social-post-header').waitFor();
    await expect(page.getByRole('region', {name: '近期活動'}).getByRole('link')).toHaveCount(items.length);
    await paint(page);
    expect(reads).toBe(1);
    expect(await page.evaluate(() => (window as ObservedWindow).paints.shift), 'home cold CLS').toBeLessThan(0.1);
  });

  test('account settings stays below 0.1 CLS when the profile arrives', async ({page}) => {
    const release = await hold(page, '/api/v1/me/account', route => route.continue());
    await page.goto('/#me/settings');
    await page.getByText('載入會員資料…').waitFor();
    await paint(page);
    release();
    await expect(page.getByLabel('社群顯示名稱', {exact: true})).toBeEnabled();
    await paint(page);
    expect(await page.evaluate(() => (window as ObservedWindow).paints.shift), 'settings cold CLS').toBeLessThan(0.1);
  });
});
