import type {CartQuoteResponseSchema, CartDeliveryOptionSchema, ShippingMethodRef} from '../../../../contracts/guild-launchpad/v1/hosted-checkout.js';

export {DELIVERY_NAMES, SHIPPING_REASON_COPY, cartDeliveryNote} from '../../../../modules/agent-commerce/hosted/format.js';
type Quote = ReturnType<typeof CartQuoteResponseSchema.parse>;
type Option = ReturnType<typeof CartDeliveryOptionSchema.parse>;
export type BlockedDeliveryLine = Option['lines'][number];

export function deliveryPanels(quote: Quote | null, selected: ShippingMethodRef | '', failure: BlockedDeliveryLine[] = []) {
  const panels = new Map<ShippingMethodRef, BlockedDeliveryLine[]>();
  for (const option of quote?.delivery_options ?? []) if (!option.available && option.lines.length) panels.set(option.method, option.lines);
  // Selected shipping includes destination-specific checks; generic options do not.
  if (quote?.shipping.state === 'unavailable') panels.set(quote.shipping.method, quote.shipping.lines);
  if (selected && failure.length) panels.set(selected, failure);
  return [...panels].map(([method, lines]) => ({method, lines: [...new Map(lines.map(line => [line.sku, line])).values()]}));
}

/** Only a real all-line quote can offer an alternative. CVS selection is not yet
 * available in this UI, and a failed destination cannot suggest its own method. */
export function deliveryAlternatives(quote: Quote | null, selected: ShippingMethodRef | '') {
  const failed = quote?.shipping.state === 'unavailable' ? quote.shipping.method : selected;
  return quote?.delivery_options.filter(option => option.available && option.method !== failed && !option.method.startsWith('cvs:')) ?? [];
}

export function deliveryLineTitle(sku: string, quote: Quote | null, cart: readonly {sku: string; title: string}[]) {
  return quote?.lines.find(line => line.sku === sku)?.title ?? cart.find(line => line.sku === sku)?.title ?? `商品 ${sku}`;
}
