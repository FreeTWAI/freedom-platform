import { cartCount, isValidStoreSlug, readCart, subscribe } from './cart-store.js';

export function bootCartHeaderLink(): () => void {
  const link = document.querySelector<HTMLElement>('.shop-cart-link[data-store-slug]');
  if (!link) return () => {};
  const targetLink = link;
  const slug = targetLink.dataset.storeSlug ?? '';
  if (!isValidStoreSlug(slug)) return () => {};

  let previousCount = cartCount(readCart(slug));
  targetLink.textContent = previousCount === 0 ? '購物車' : `購物車（${previousCount}）`;

  function syncCount() {
    const nextCount = cartCount(readCart(slug));
    targetLink.textContent = nextCount === 0 ? '購物車' : `購物車（${nextCount}）`;
    if (nextCount !== previousCount) {
      previousCount = nextCount;
      const announcer = document.getElementById('shop-cart-status');
      if (announcer) {
        announcer.textContent = nextCount === 0 ? '購物車是空的' : `購物車有 ${nextCount} 件商品`;
      }
    }
  }

  subscribe(slug, syncCount);
  return syncCount;
}

// The server and React already supply the heading. Keep the direct flex children identical.
export function appendEmptyCart(container: HTMLElement, slug: string, name: string) {
  const message = document.createElement('p');
  message.textContent = '購物車是空的。';
  const actions = document.createElement('div');
  actions.className = 'shop-cart-actions';
  const link = document.createElement('a');
  link.href = `/shops/${slug}`;
  link.textContent = `回到「${name}」`;
  actions.append(link);
  container.append(message, actions);
  return () => {
    message.remove();
    actions.remove();
  };
}

export async function waitForCartItems(container: HTMLElement) {
  const slug = container.dataset.storeSlug ?? '';
  if (!isValidStoreSlug(slug)) return false;
  if (readCart(slug).lines.length) return true;

  container.querySelector('[role="status"]')?.remove();
  container.querySelector('noscript')?.remove();
  const clear = appendEmptyCart(container, slug, container.dataset.storeName ?? '');
  container.setAttribute('aria-busy', 'false');
  await new Promise<void>(resolve => {
    const unsubscribe = subscribe(slug, () => {
      if (!readCart(slug).lines.length) return;
      unsubscribe();
      resolve();
    });
  });
  container.setAttribute('aria-busy', 'true');
  clear();
  return true;
}
