import { consumeAccessHash } from './access-hash.js';
import { bootCartHeaderLink, waitForCartItems } from './cart-shell.js';
import { ACCESS_LOAD_ERROR, ADD_LOAD_ERROR, CART_LOAD_ERROR, CHECKOUT_LOAD_ERROR, ORDER_LOAD_ERROR } from './load-errors.js';

export { parseQuantityInput } from './cart-store.js';

function loadPage(id: string, message: string, boot: (container: HTMLElement) => Promise<void>) {
  const container = document.getElementById(id);
  if (!container) return;
  void boot(container).catch(() => {
    const alert = document.createElement('p');
    alert.setAttribute('role', 'alert');
    alert.textContent = message;
    container.querySelector('[role="status"]')?.remove();
    container.append(alert);
    if (id === 'shop-cart') {
      container.querySelector('.shop-cart-preview')?.remove();
      const actions = document.createElement('div');
      actions.className = 'shop-cart-actions';
      const link = document.createElement('a');
      link.href = `/shops/${container.dataset.storeSlug}`;
      link.textContent = `回到「${container.dataset.storeName}」`;
      actions.append(link);
      container.append(actions);
    }
    container.setAttribute('aria-busy', 'false');
  });
}

const notifyHeader = bootCartHeaderLink();
loadPage('shop-add-to-cart', ADD_LOAD_ERROR, async container => {
  const { bootAddToCart } = await import('./add-to-cart.js');
  bootAddToCart(container, notifyHeader);
});
loadPage('shop-cart', CART_LOAD_ERROR, async container => {
  if (!await waitForCartItems(container)) return;
  const { bootCartPage } = await import('./cart-page.js');
  bootCartPage(container);
});
loadPage('shop-checkout', CHECKOUT_LOAD_ERROR, async container => {
  const { bootCheckoutPage } = await import('./checkout-page.js');
  bootCheckoutPage(container);
});
loadPage('shop-order', ORDER_LOAD_ERROR, async container => {
  // Clear the one-time link before the browser finishes navigation, even on a slow chunk.
  const initialAccess = consumeAccessHash();
  const { bootOrderPage } = await import('./order-page.js');
  bootOrderPage(container, initialAccess);
});
loadPage('shop-pay-return', ORDER_LOAD_ERROR, async container => {
  const { bootPaymentReturnPage } = await import('./payment-return-page.js');
  bootPaymentReturnPage(container);
});
loadPage('shop-order-access', ACCESS_LOAD_ERROR, async container => {
  const { bootOrderAccessPage } = await import('./order-access-page.js');
  bootOrderAccessPage(container);
});
