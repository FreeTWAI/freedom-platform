import { cartCount, isValidStoreSlug, readCart, subscribe } from './cart-store.js';

export function bootCartHeaderLink(): () => void {
  const link = document.querySelector<HTMLElement>('.shop-cart-link[data-store-slug]');
  if (!link) return () => {};
  const targetLink = link;
  const slug = targetLink.dataset.storeSlug ?? '';
  if (!isValidStoreSlug(slug)) return () => {};

  let previousCount: number | undefined;

  function syncCount() {
    const nextCount = cartCount(readCart(slug));
    targetLink.textContent = nextCount === 0 ? '購物車' : `購物車（${nextCount}）`;
    if (previousCount !== undefined && nextCount !== previousCount) {
      const announcer = document.getElementById('shop-cart-status');
      if (announcer) {
        announcer.textContent = nextCount === 0 ? '購物車是空的' : `購物車有 ${nextCount} 件商品`;
      }
    }
    previousCount = nextCount;
  }

  syncCount();
  subscribe(slug, syncCount);
  return syncCount;
}

export async function waitForCartItems(container: HTMLElement) {
  const slug = container.dataset.storeSlug ?? '';
  if (!isValidStoreSlug(slug)) return false;
  const heading = container.querySelector('h1');
  const empty = container.querySelector<HTMLTemplateElement>('template#cart-empty')?.content;
  const preview = container.querySelector<HTMLTemplateElement>('template#cart-preview')?.content;
  const section = preview?.querySelector('.shop-cart-preview');
  const list = section?.querySelector('ul');
  const count = list?.parentElement?.querySelector('h2');
  const row = list?.querySelector('li');
  const label = row?.querySelector('.shop-cart-line-title span');
  const input = row?.querySelector<HTMLInputElement>('input[type="number"]');
  // A previous release's HTML can load the current entry. Let React render it directly.
  if (!heading || !empty?.querySelector('p') || !empty.querySelector('a[href]') ||
      !preview || !count || !list || !row || !label || !input) return true;

  let { lines } = readCart(slug);
  if (!lines.length) {
    container.replaceChildren(heading, empty);
    container.ariaBusy = 'false';
    await new Promise<void>(resolve => {
      const unsubscribe = subscribe(slug, () => {
        lines = readCart(slug).lines;
        if (!lines.length) return;
        unsubscribe();
        resolve();
      });
    });
    container.ariaBusy = 'true';
  }

  count.append(`（${lines.length} 項）`);
  list.replaceChildren(...lines.map(({ title, quantity }) => {
    label.textContent = title;
    input.valueAsNumber = quantity;
    return row.cloneNode(true);
  }));
  container.replaceChildren(heading, preview);
  return true;
}
