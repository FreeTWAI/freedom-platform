import {expect, type Locator, type Page, type Route} from './fixtures.js';

export async function holdFirstPhoto(page: Page, pattern: string) {
  let first: Route | undefined;
  await page.context().route(pattern, route => { first = route; }, {times: 1});

  return async function checkRequests(slots: Locator, requests: string[]) {
    await expect.poll(() => !!first).toBe(true);
    const paths = await slots.evaluateAll(images => images.map(image => ({
      path: image.getAttribute('src')!,
      gap: image.getBoundingClientRect().top - innerHeight,
    })));
    const nearby = paths.filter(({gap}) => gap <= 1250).map(({path}) => path).sort();
    expect(nearby.length).toBeGreaterThan(1);
    expect(nearby.length).toBeLessThan(paths.length);
    await expect(slots.first()).toBeInViewport();
    await expect(slots.last()).not.toBeInViewport();
    expect(await page.evaluate(() => document.readyState)).toBe('interactive');
    expect(requests).toEqual([paths[0].path]);

    await first!.fallback();
    await page.waitForLoadState('load');
    await expect.poll(() => requests.slice().sort()).toEqual(nearby);
    // Scroll just enough to bring the last photo into the lookahead, still offscreen.
    const last = paths.at(-1)!;
    await page.evaluate(gap => window.scrollBy({top: gap - 1200, behavior: 'instant'}), last.gap);
    await expect.poll(() => requests.includes(last.path)).toBe(true);
    await expect(slots.last()).not.toBeInViewport();
    for (const slot of await slots.all()) await slot.scrollIntoViewIfNeeded();
  };
}

export async function checkPhotoRecovery(page: Page, url: string, slots: Locator, visible: number) {
  const requests: string[] = [];
  page.on('request', request => {
    if (request.resourceType() === 'image') requests.push(request.url());
  });
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/visible-photos.js'));
  await page.route('**/visible-photos.js', route => route.abort(), {times: 1});
  await page.goto(url);
  await failed;
  const paths = await slots.evaluateAll((images: HTMLImageElement[]) => images.map(image => image.src));
  const requested = () => requests.filter(path => paths.includes(path)).sort();
  const loaded = () => slots.evaluateAll((images: HTMLImageElement[]) =>
    images.filter(image => image.currentSrc === image.src && image.naturalWidth > 0).map(image => image.src));
  await expect.poll(loaded).toContain(paths[0]);
  expect(await slots.first().evaluate(image => image.closest('[data-defer-photo]') === null)).toBe(true);
  expect(await slots.evaluateAll(images => images.filter(image => image.getBoundingClientRect().top < innerHeight).length)).toBe(visible);
  await expect.poll(loaded).toEqual(expect.arrayContaining(paths.slice(0, visible)));
  for (const slot of await slots.all()) await slot.scrollIntoViewIfNeeded();
  await expect.poll(loaded).toEqual(paths);
  expect(requested()).toEqual([...paths].sort());

  if (visible > 1) return; // The whole desktop catalogue fits in the lookahead.
  requests.length = 0;
  await page.goto(url);
  const last = slots.last();
  expect(await last.evaluate(image => image.getBoundingClientRect().top - innerHeight)).toBeGreaterThan(1250);
  expect(requested()).not.toContain(paths.at(-1));
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await expect.poll(requested).toEqual([...paths].sort());
  await expect.poll(loaded).toEqual(paths);
  expect(await page.evaluate(() => scrollY)).toBe(0);
}
