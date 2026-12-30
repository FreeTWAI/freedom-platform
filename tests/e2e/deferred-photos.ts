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
