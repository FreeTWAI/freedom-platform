import {memberOrderPosition} from '../../modules/agent-commerce/checkout/member-orders.js';
import {formatOrderLifecycle} from '../../apps/portal-web/src/storefront/format.js';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CartQuoteResponseSchema, ShippingUnavailableReasonSchema, type ShippingMethodRef, type ShippingUnavailableReason} from '../../contracts/guild-launchpad/v1/hosted-checkout.js';
import {SHIPPING_REASON_COPY, cartDeliveryNote, deliveryPanels, deliveryAlternatives, deliveryLineTitle} from '../../apps/portal-web/src/storefront/delivery-copy.js';
import {CheckoutBuyerState, buyerBindingKey, buyerIntentKey, legacyIntentKey, parkedIntentKey, readCheckoutIdentity} from '../../apps/portal-web/src/storefront/buyer-state.js';
import {createHash} from 'node:crypto';
import * as pages from '../../modules/agent-commerce/storefront/pages.js';
import {storeHtml, productHtml, storeMissingHtml} from '../../modules/agent-commerce/hosted/page.js';
import type {PublicStoreProjection} from '../../contracts/guild-launchpad/v1/storefront.js';
import {storefrontReturnPath, storefrontReturnFromSearch, storefrontLoginHref, validateStorefrontReturn, successfulStorefrontReturn, readStorefrontSession} from '../../apps/portal-web/src/storefront/return-path.js';

const id = '11111111-1111-4111-8111-111111111111';
const path = '/shops/synthetic-buyer-shop/checkout';
const session = {user: {user_id: id}, csrf_token: 'synthetic-session-proof'};
const store = {slug: 'synthetic-buyer-shop', name: '合成商店', brand: null, description: '', currency: 'TWD', revision: '1', published_at: '2026-10-20T00:00:00.000Z', transaction_state: 'not_enabled', products: []};

test('delivery copy is exhaustive; cart notes require every configured method to block the same SKU', () => {
  assert.deepEqual(Object.keys(SHIPPING_REASON_COPY).sort(), [...ShippingUnavailableReasonSchema.options].sort());
  const option = (method: ShippingMethodRef, reason?: ShippingUnavailableReason, sku = 'P0001') => ({method, available: !reason, shipping_total_minor: reason ? null : 0, parcel_count: reason ? null : 1, free_over_minor: null, outlying: null, note: null, lines: reason ? [{sku, reason}] : []});
  const base = {publication_revision: '1', currency: 'TWD', lines: [{sku: 'P0001', title: '合成茶杯', options: [], unit_price_minor: 100, quantity: 1, line_total_minor: 100, state: 'ok'}], merchandise_total_minor: 100, discounts: [], delivery_options: [], shipping: {state: 'not_configured', groups: [], total_minor: null}, total_minor: null, payment_options: [], required_consents: []};
  for (const reason of ShippingUnavailableReasonSchema.options) {
    const options = [option('meetup', reason), option('home', reason)];
    const quote = CartQuoteResponseSchema.parse({...base, delivery_options: options});
    assert.equal(deliveryPanels(quote, '').length, 2);
    assert.equal(cartDeliveryNote(options, 'P0001'), reason === 'fulfilment_not_agreed' ? '目前無法配送' : '目前沒有可用的取貨方式。');
    assert.equal(cartDeliveryNote([...options, option('cvs:FAMIC2C')], 'P0001'), null);
    assert.equal(cartDeliveryNote([options[0], option('home', reason, 'P0002')], 'P0001'), null);
    assert(SHIPPING_REASON_COPY[reason].length > 0);
  }
  assert.equal(cartDeliveryNote([], 'P0001'), null);
  const quote = CartQuoteResponseSchema.parse({...base, delivery_options: [option('home'), option('meetup'), option('cvs:FAMIC2C')], shipping: {state: 'unavailable', method: 'home', groups: [], total_minor: null, lines: [{sku: 'P0001', reason: 'outlying_unsupported'}]}});
  assert.deepEqual(deliveryPanels(quote, 'home'), [{method: 'home', lines: [{sku: 'P0001', reason: 'outlying_unsupported'}]}]);
  assert.deepEqual(deliveryAlternatives(quote, 'home').map(o => o.method), ['meetup']);
  assert.deepEqual(deliveryPanels(quote, 'home', [{sku: 'P0001', reason: 'too_large'}, {sku: 'P0001', reason: 'too_large'}])[0].lines, [{sku: 'P0001', reason: 'too_large'}]);
  assert.equal(deliveryLineTitle('P0001', quote, []), '合成茶杯');
  assert.equal(deliveryLineTitle('P0002', quote, [{sku: 'P0002', title: '合成茶巾'}]), '合成茶巾');
  assert.equal(deliveryLineTitle('P0003', quote, []), '商品 P0003');
  assert.deepEqual(deliveryAlternatives(null, ''), []);
});

test('closed return allowlist rejects encoded path separators, normalization, controls and duplicate query values', () => {
  for (const slug of ['abc', 'a' + 'b'.repeat(38) + 'c']) {
    for (const suffix of ['checkout', 'order-access', `orders/${id}`]) {
      const value = `/shops/${slug}/${suffix}`;
      assert.equal(storefrontReturnPath(value), value);
      assert.equal(storefrontReturnFromSearch(storefrontLoginHref(value).slice(1)), value);
    }
  }
  const rejected = [null, '', 'a'.repeat(161), 'https://evil.invalid' + path, 'javascript:alert(1)', 'data:text/html,', '//evil.invalid' + path,
    '///shops/abc/checkout', '/shops/abc\\checkout', '/shops/abc/checkout\\', '/shops/abc/./checkout', '/shops/abc/../checkout',
    '/shops/abc/checkout?x=1', '/shops/abc/checkout#access=secret', ' ' + path, path + ' ', '/shops/a bc/checkout',
    '/shops/中文店/checkout', '/shops/ABC/checkout', '/shops/ab/checkout', '/shops/a-b-/checkout', '/shops/abc/checkout/',
    '/shops//abc/checkout', '/shops/abc/orders', '/shops/abc/orders/not-an-id', `/shops/abc/orders/${id.toUpperCase().replace('11111111', 'AAAAAAAA')}`,
    '/shops/abc/cart', '/shops/abc', '/shops/abc/products/P0001', `/shops/abc/payment-return/${id}`, '/pay/ecpay/token', '/api/v1/site',
    ...['%2f', '%2F', '%5c', '%5C', '%2e', '%2E', '%252f', '%252e', '%', '%zz'].map(value => `/shops/abc/${value}/checkout`),
    ...['\0', '\n', '\r', '\t', '\x7f', '\x80', '\x9f'].flatMap(value => [path + value, '/shops/ab' + value + 'c/checkout'])];
  for (const value of rejected) assert.equal(storefrontReturnPath(value), null, JSON.stringify(value));
  assert.equal(storefrontReturnFromSearch('?return_to=' + encodeURIComponent(path) + '&return_to=' + encodeURIComponent(path)), null);
  assert.equal(storefrontReturnFromSearch('?return_to=' + encodeURIComponent('/shops/abc%2fcheckout')), null);
  assert.equal(storefrontLoginHref('//evil.invalid'), '/');
});

function replies(values: Array<Response | Error>) {
  const calls: Array<{path: string; options: RequestInit | undefined}> = [];
  const fetcher: typeof fetch = async (input, options) => {
    calls.push({path: String(input), options});
    const next = values.shift();
    if (!next) throw Error('unexpected fetch');
    if (next instanceof Error) throw next;
    return next;
  };
  return {fetcher, calls};
}
const json = (value: unknown, status = 200) => Response.json(value, {status});

test('successful auth checks its cookie before and after current public store validation', async () => {
  const r = replies([json(session), json({commerce_checkout_enabled: true}), json(store), json(session)]);
  assert.equal(await successfulStorefrontReturn(path, session, r.fetcher), true);
  assert.deepEqual(r.calls.map(c => c.path), ['/api/v1/session', '/api/v1/site?projection=flags', '/api/v1/public/stores/synthetic-buyer-shop', '/api/v1/session']);
  assert.deepEqual(r.calls.map(c => c.options?.credentials), ['same-origin', 'omit', 'omit', 'same-origin']);
  assert(r.calls.every(c => c.options?.cache === 'no-store' && c.options.redirect === 'error'));
  const none = replies([]);
  assert.equal(await successfulStorefrontReturn('//evil.invalid', session, none.fetcher), false);
  assert.equal(none.calls.length, 0);
});

test('withdrawal, invalid projections, redirects, network failure and disabled flags cannot authorize return', async () => {
  for (const values of [
    [json({commerce_checkout_enabled: false})], [json({})], [json({}, 503)],
    [json({commerce_checkout_enabled: true}), json({}, 404)],
    [json({commerce_checkout_enabled: true}), json({...store, slug: 'another-shop'})],
    [json({commerce_checkout_enabled: true}), json({slug: store.slug})],
    [json({commerce_checkout_enabled: true}), new Response('html', {headers: {'Content-Type': 'text/html'}})],
    [new TypeError('redirect rejected')], [new TypeError('network unavailable')],
  ]) {
    const r = replies([json(session), ...values, json(session)]);
    assert.equal(await successfulStorefrontReturn(path, session, r.fetcher), false);
    assert.equal(r.calls.at(-1)?.path, '/api/v1/session');
  }
  assert.equal(await validateStorefrontReturn('/shops/abc/cart', replies([]).fetcher), false);
});

test('expired, replaced or revoked successful sessions never follow a return path; session read failures are not guests', async () => {
  for (const invalid of [json({}, 401), json({...session, csrf_token: 'replacement'}), json({...session, user: {user_id: '22222222-2222-4222-8222-222222222222'}})]) {
    await assert.rejects(successfulStorefrontReturn(path, session, replies([invalid]).fetcher));
  }
  await assert.rejects(successfulStorefrontReturn(path, session, replies([json(session), json({commerce_checkout_enabled: true}), json(store), json({}, 401)]).fetcher));
  assert.equal(await readStorefrontSession(replies([json({}, 401)]).fetcher), null);
  await assert.rejects(readStorefrontSession(replies([json({}, 500)]).fetcher));
  await assert.rejects(readStorefrontSession(replies([json({})]).fetcher));
});

// Checkout disabled, including the responsive storefront logo.
const baselineHashes = {
  "grid": "be2654773c43413f27c2df61594262e03ea6049787ac1a37fa42ed44b9646225",
  "list": "98fadc1a07792f58027c89f912af5981ae6a0c98d31b458c4701d956497ddf44",
  "product": "e7cd9a61123cda422c57ec4ed88fc1aabcaa42f4f3db94e49ed55a9b67803bcc",
  "missingStore": "e3d2272dc6debbc688dd800963e11b1eafbcd8c8a9685befe5a66141bd353d73",
  "missingProduct": "4a052fed5f1ed2fb515812e54825eb098c3f442e1e33543213517554be752b51",
  "cart": "d62d28f31d9be1da9966868399da44161c84dad4eb43acfd1a8ace2fce0776e1",
  "checkout": "88859c87c0a4b908c976054fa656125b436a8ea6a0b52e215aa0c50684dc5c5c",
  "order": "9d37e30fbcbe5945d3ca7ee20f72a3151b464a633ac540d14e278d5a31fdf637",
  "orderEmail": "44e59db020441c8ac4642749147de6586e4d126eb28d42a5c54eb6c8f943c008",
  "missingOrder": "7632f7c333478f4db4a8e16ae70458d0565ffe70391d592845c28814d630a650",
  "access": "c4d9441b91ffe53a212881717667ecbb6fbdd516d3b729ca3de9fa898535fd45",
  "accessEmail": "709b6ddfd142664ebbf3d4e1e502be3d85b2c9fc5f3b582b54f6fccf0081471f",
  "paymentReturn": "c0a0e4a3a3f44e42363875dd8db50bd7df73a3bb2539cddcf1f2664c16d27207",
  "paymentMissing": "ad699a5b7d8da75c940fb882172d4c9fdf4489d4ccfa9c61215f01d0309774ad"
};
test('checkout OFF preserves all baseline storefront HTML bytes, including directly addressable checkout and email variants', () => {
  const original: PublicStoreProjection = {slug: 'synthetic-buyer-shop', name: '合成商店 <&"', description: '合成公開說明。\n第二行。', brand: null, currency: 'TWD', revision: '1', published_at: '2026-10-20T00:00:00.000Z', transaction_state: 'not_enabled', products: [{sku: 'P0001', title: '合成商品', description: '合成商品說明。', price_minor: 100}]};
  const rendered = {grid:storeHtml(original),list:storeHtml(original,'catalog-list-v1'),product:productHtml(original,'P0001')!,missingStore:storeMissingHtml(),missingProduct:storeMissingHtml(true),cart:pages.cartPageHtml(original),checkout:pages.checkoutPageHtml(original,false),order:pages.orderPageHtml(original,id,{buyerJourneyEnabled:false}),orderEmail:pages.orderPageHtml(original,id,{emailEnabled:true,buyerJourneyEnabled:false}),missingOrder:pages.orderMissingHtml(original),access:pages.orderAccessPageHtml(original,{buyerJourneyEnabled:false}),accessEmail:pages.orderAccessPageHtml(original,{emailEnabled:true,buyerJourneyEnabled:false}),paymentReturn:pages.paymentReturnPageHtml(original,id,id),paymentMissing:pages.paymentReturnMissingHtml(original)};
  for (const [name,html] of Object.entries(rendered)) assert.equal(createHash('sha256').update(html).digest('hex'),baselineHashes[name as keyof typeof baselineHashes],name);
  assert.match(pages.orderAccessPageHtml(original,{buyerJourneyEnabled:true}), /登入會員/);
  assert.match(pages.orderPageHtml(original,id,{buyerJourneyEnabled:true}), /data-buyer-journey="true"/);
});

function tabStorage() {
  const rows = new Map<string,string>();
  return {rows,getItem:(key:string)=>rows.get(key)??null,setItem:(key:string,value:string)=>{rows.set(key,value);},removeItem:(key:string)=>{rows.delete(key);}};
}
const coordinates = {checkoutRef:id,input:{terms_sha256:'a'.repeat(64),client_order_id:id,payment_method:'bank_transfer' as const}};
const memberA = `member:${id}`, memberB = 'member:22222222-2222-4222-8222-222222222222';
test('tab binding detects guest/member and account changes without moving the cart or replaying a parked command',()=>{
  const storage=tabStorage(),slug='synthetic-shop';
  storage.setItem('freedom.shop.cart.v1:'+slug,'unchanged cart');
  let buyer=new CheckoutBuyerState(slug,storage,1000);
  assert.deepEqual(buyer.observe('guest',1000),{changed:false,previousOrder:false});
  buyer.saveIntent(coordinates);
  buyer=new CheckoutBuyerState(slug,storage,1100);
  const generation=buyer.generation;
  assert.deepEqual(buyer.observe(memberA,1100),{changed:true,previousOrder:true});
  assert.equal(buyer.intent,null);assert(storage.getItem(parkedIntentKey(slug,coordinates)));
  assert.equal(buyer.matches('guest',generation),false);
  assert.equal(storage.getItem('freedom.shop.cart.v1:'+slug),'unchanged cart');
  assert.equal(storage.getItem(buyerIntentKey(slug)),null);
  assert.deepEqual(buyer.observe(memberA,1200),{changed:false,previousOrder:false});
  const saved=buyer.saveIntent(coordinates);
  assert.deepEqual(saved.input,coordinates.input); // Fence metadata never changes the original request body.
  assert.equal(saved.buyer,memberA);assert.equal(saved.version,2);
  buyer=new CheckoutBuyerState(slug,storage,1300);
  assert.deepEqual(buyer.observe(memberA,1300),{changed:false,previousOrder:false});
  assert.deepEqual(buyer.intent,saved); // Same-user new cookie/CSRF is not an identity change.
  assert.deepEqual(buyer.observe(memberB,1400),{changed:true,previousOrder:true});
  const before=buyer.generation;
  assert.deepEqual(buyer.observe('guest',1500),{changed:true,previousOrder:false});
  assert(!buyer.matches(memberB,before));
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem(buyerBindingKey(slug))!)).sort(),['buyer','seenAt','slug','version']);
});
test('legacy, malformed, wrong-store and expired drafts are untrusted; no session read failure is a guest identity',async()=>{
  for(const legacy of [JSON.stringify(coordinates),'{broken']) {
    const storage=tabStorage(),slug='synthetic-shop';storage.setItem(legacyIntentKey(slug),legacy);
    const buyer=new CheckoutBuyerState(slug,storage,1000);assert.equal(buyer.intent,null);
    assert.equal(buyer.observe('guest',1000).changed,true);assert.equal(storage.getItem(legacyIntentKey(slug)),null);
    assert.deepEqual(buyer.observe('guest',1001),{changed:false,previousOrder:false});
  }
  for(const metadata of [{version:1,slug:'another-shop',buyer:memberA,seenAt:0},{version:1,slug:'synthetic-shop',buyer:memberA,seenAt:0}]) {
    const storage=tabStorage();storage.setItem(buyerBindingKey('synthetic-shop'),JSON.stringify(metadata));
    assert.equal(new CheckoutBuyerState('synthetic-shop',storage,31*60_000).observe(memberA).changed,true);
  }
  const storage=tabStorage();storage.setItem(buyerIntentKey('synthetic-shop'),JSON.stringify({...coordinates,version:2,slug:'another-shop',buyer:memberA}));
  const buyer=new CheckoutBuyerState('synthetic-shop',storage);assert.equal(buyer.intent,null);assert(buyer.observe(memberA).changed);
  buyer.invalidate();assert.equal(buyer.identity,null);assert(buyer.observe(memberA).changed);
  assert.equal(await readCheckoutIdentity(replies([json({},401)]).fetcher),'guest');
  await assert.rejects(readCheckoutIdentity(replies([new Error('offline')]).fetcher));
  await assert.rejects(readCheckoutIdentity(replies([json({},503)]).fetcher));
});

test('member order positions preserve microseconds and reject malformed signed positions',()=>{
  const value={at:'2028-02-29T12:34:56.123456Z',id};
  assert.deepEqual(memberOrderPosition(value),value);assert.equal(memberOrderPosition(null),null);
  for(const bad of [{...value,extra:'x'},{...value,id:'invalid'},...['0000-01-01T00:00:00.000000Z','2027-02-29T12:34:56.123456Z','2028-02-29T12:34:56.123Z','2028-02-29T12:34:56.123456Z\n','2028-02-29T12:34:56.123456+00:00'].map(at=>({...value,at}))])assert.throws(()=>memberOrderPosition(bad),error=>(error as {code:string}).code==='invalid_cursor');
});
test('member history and B07 share every lifecycle label; retained HTML exports no historical storefront',()=>{
  assert.equal(formatOrderLifecycle({lifecycle_state:'open',cancel_reason:null}),'進行中');
  assert.equal(formatOrderLifecycle({lifecycle_state:'closed',cancel_reason:null}),'已完成');
  const reasons={buyer_cancelled:'你取消了訂單',seller_cancelled:'店家取消了訂單',payment_not_completed:'未在期限內完成付款',paid_cancelled:'店家已取消這筆訂單'} as const;
  for(const [reason,copy] of Object.entries(reasons))assert.equal(formatOrderLifecycle({lifecycle_state:'cancelled',cancel_reason:reason as keyof typeof reasons}),`已取消（${copy}）`);
  assert.equal(formatOrderLifecycle({lifecycle_state:'cancelled',cancel_reason:null}),'已取消');
  const historical={...store,name:'合成 <商店>',description:'PRIVATE HISTORICAL DESCRIPTION'};
  const html=pages.retainedOrderPageHtml(historical,id);
  assert.match(html,/合成 &lt;商店&gt;/);assert.match(html,/data-retained-order="true"/);assert.match(html,/freedom-workshop.webp/);
  assert.doesNotMatch(html,/PRIVATE HISTORICAL DESCRIPTION|shop-footer|shop-information|商店導覽|data-store-appearance/);
});
