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
  const heading = container.querySelector('h1')!;
  const preview = container.querySelector<HTMLTemplateElement>('#cart-preview')!.content;
  let { lines } = readCart(slug);
  if (!lines.length) {
    container.replaceChildren(heading, container.querySelector<HTMLTemplateElement>('#cart-empty')!.content);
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

  preview.querySelector('h2')!.append(`（${lines.length} 項）`);
  const list = preview.querySelector('ul')!;
  const row = list.querySelector('li')!;
  list.replaceChildren(...lines.map(({ title, quantity }) => {
    const item = row.cloneNode(true) as HTMLLIElement;
    item.querySelector('.shop-cart-line-title span')!.textContent = title;
    item.querySelector('input')!.valueAsNumber = quantity;
    return item;
  }));
  container.replaceChildren(heading, preview);
  return true;
}
