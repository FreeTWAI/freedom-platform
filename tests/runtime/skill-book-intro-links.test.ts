import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { buildSync } from 'esbuild';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerReactDomTeardown } from './react-dom-teardown.js';

class HostNode {
  [key: string]: any;
  parentNode: HostNode | null = null;
  childNodes: HostNode[] = [];
  attributes: Record<string, string> = {};
  style: Record<string, any> = { setProperty() {}, removeProperty() {} };
  listeners: Record<string, { fn: Function; capture: boolean }[]> = {};
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  open = false;
  disabled = false;
  constructor(public nodeType: number, public nodeName: string, public ownerDocument: any) {
    if (nodeType === 1) this.tagName = nodeName;
  }
  get className() { return this.attributes.class ?? ''; }
  set className(v: string) { this.attributes.class = v; }
  get textContent(): string {
    if (this.nodeType === 3) return this.nodeValue ?? '';
    return this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.childNodes = v ? [this.ownerDocument.createTextNode(String(v))] : [];
    for (const c of this.childNodes) c.parentNode = this;
  }
  appendChild(node: HostNode) {
    node.parentNode?.removeChild(node);
    this.childNodes.push(node);
    node.parentNode = this;
    return node;
  }
  insertBefore(node: HostNode, ref: HostNode | null) {
    if (!ref) return this.appendChild(node);
    node.parentNode?.removeChild(node);
    const idx = this.childNodes.indexOf(ref);
    this.childNodes.splice(idx === -1 ? this.childNodes.length : idx, 0, node);
    node.parentNode = this;
    return node;
  }
  removeChild(node: HostNode) {
    const idx = this.childNodes.indexOf(node);
    if (idx !== -1) { this.childNodes.splice(idx, 1); node.parentNode = null; }
    return node;
  }
  setAttribute(k: string, v: string) {
    this.attributes[k] = String(v);
    if (k === 'disabled') this.disabled = true;
    if (k === 'open') this.open = true;
  }
  removeAttribute(k: string) {
    delete this.attributes[k];
    if (k === 'disabled') this.disabled = false;
    if (k === 'open') this.open = false;
  }
  getAttribute(k: string) { return this.attributes[k] ?? null; }
  addEventListener(type: string, fn: Function, capture = false) {
    (this.listeners[type] ??= []).push({ fn, capture });
  }
  removeEventListener(type: string, fn: Function) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((e) => e.fn !== fn);
  }
  dispatchEvent(ev: any) {
    ev.target ??= this;
    ev.currentTarget = this;
    for (const entry of [...(this.listeners[ev.type] ?? [])]) entry.fn(ev);
    if (ev.bubbles !== false && this.parentNode) this.parentNode.dispatchEvent(ev);
    return true;
  }
  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  contains(node: HostNode): boolean { return node === this || this.childNodes.some((c) => c.contains(node)); }
  click() {
    this.dispatchEvent({ type: 'click', bubbles: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} });
  }
}

function makeDoc() {
  const doc: any = {
    nodeType: 9,
    body: null as any,
    documentElement: null as any,
    activeElement: null as any,
    defaultView: null as any,
    createElement(tag: string) { return new HostNode(1, tag.toUpperCase(), doc); },
    createElementNS(_ns: string, tag: string) { return new HostNode(1, tag.toUpperCase(), doc); },
    createTextNode(text: string) { const n = new HostNode(3, '#text', doc); n.nodeValue = text; return n; },
    createComment() { return new HostNode(8, '#comment', doc); },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.documentElement = new HostNode(1, 'HTML', doc);
  doc.body = new HostNode(1, 'BODY', doc);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

function walk(root: HostNode): HostNode[] {
  const out: HostNode[] = [root];
  for (const c of root.childNodes) out.push(...walk(c));
  return out;
}

const compiled = buildSync({
  stdin: {
    contents: `
      export { SkillBookCard, SkillBookIntro } from './apps/portal-web/src/modules/SkillBookIntro';
      export {GitHubBookSocial} from './apps/portal-web/src/modules/GitHubSocial';
      export {GitHubSocialProvider} from './apps/portal-web/src/modules/GitHubSocialContext';
      export { client } from './apps/portal-web/src/portal-session';
    `,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  loader: { '.css': 'empty' },
  logLevel: 'silent',
}).outputFiles[0].text;

function setupEnv(t: any) {
  const doc = makeDoc();
  const prev = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    IntersectionObserver: (globalThis as any).IntersectionObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  const teardown = registerReactDomTeardown(t, prev);
  const win: any = {
    document: doc,
    HTMLIFrameElement: class {},
    location: { hash: '#explore/resources', href: 'http://127.0.0.1:46502/#explore/resources', origin: 'http://127.0.0.1:46502' },
    addEventListener() {},
    removeEventListener() {},
    history: { replaceState() {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  doc.defaultView = win;
  Object.assign(globalThis, {
    window: win,
    document: doc,
    IntersectionObserver: undefined,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const entry = { exports: {} as any };
  new Function('require', 'module', 'exports', compiled)(createRequire(import.meta.url), entry, entry.exports);
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const root = createRoot(container as any);
  teardown.setRoot(root);
  return { container, root, teardown, ...entry.exports };
}

test('card tools mount on first disclosure and survive closing', async (t) => {
  const { container, root, SkillBookCard } = setupEnv(t);
  const book = { id: 'social-post', title: '貼文', description: '介紹', repository_url: 'https://github.com/example/post' };
  await React.act(async () => root.render(React.createElement(SkillBookCard, { book })));
  const more = walk(container).find(node => node.className === 'skill-card-more')!;
  const tools = () => walk(more).find(node => node.className === 'skill-card-more-body');
  const toggle = (open: boolean) => React.act(async () => {
    more.open = open;
    more.dispatchEvent({ type: 'toggle', bubbles: false });
  });
  assert.equal(Boolean(tools()), false, 'closed card must not mount tools');
  await toggle(true);
  const body = tools()!;
  assert.ok(body.textContent.includes('分享技能'));
  assert.ok(walk(body).some(node => node.getAttribute('data-github-book') === book.id));
  await toggle(false);
  assert.ok(tools() === body, 'closing retains the mounted tools');
});

test('opening a dialog during a shelf render leaves unchanged sibling cards alone', async (t) => {
  const { container, root, SkillBookCard } = setupEnv(t);
  const first = { id: 'one', title: '一', description: '介紹', repository_url: 'https://example.test/one' };
  let renders = 0;
  // Only the card face reads this fallback while its dialog is unvisited.
  const sibling = { ...first, id: 'two', title: '二', get description() { renders++; return '第二本'; } };
  const renderShelf = () => root.render(React.createElement('div', null,
    React.createElement(SkillBookCard, { book: first }),
    React.createElement(SkillBookCard, { book: sibling }),
  ));
  await React.act(async () => renderShelf());
  assert.ok(renders > 0);
  renders = 0;
  await React.act(async () => {
    walk(container).find(node => node.nodeName === 'BUTTON' && node.textContent === '閱讀技能書')!.click();
    renderShelf();
  });
  assert.ok(walk(container).some(node => node.nodeName === 'DIALOG' && node.open));
  assert.equal(renders, 0, 'unchanged sibling re-rendered on dialog open');
});

test('UX-M-10: SkillBookIntro hides duplicate 前往 GitHub 加星 ↗ link where 查看原作 Repo ↗ exists', async (t) => {
  const { container, root, teardown, SkillBookIntro, GitHubSocialProvider, GitHubBookSocial, client } = setupEnv(t);
  const origGet = client.get.bind(client);
  client.get = teardown.trackFn(async (path: string) => {
    if (path.includes('/original-cache')) return { cache: null };
    if (path.includes('/badges')) return { items: [] };
    if (path.includes('/install')) return { supported: false };
    return { items: [] };
  });
  teardown.onRestore(() => { client.get = origGet; });

  const repoUrl = 'https://github.com/example/social-post';
  const fakeSocialClient: any = teardown.trackClient({
    csrfToken: 'test-csrf',
    async get(path: string) {
      if (path === '/me/github') throw new Error('github unavailable');
      if (path.includes('/github/metrics')) {
        return { stargazers_count: 10, forks_count: 2, open_issues_count: 1, subscribers_count: 1, pushed_at: '2026-10-01T00:00:00Z', stale: false, error: null, archived: false, checked_at: '2026-10-01T00:00:00Z', language: 'TypeScript' };
      }
      return {};
    },
  });
  const session = { user: { user_id: 'me-user', email: 'me@local.test' }, csrf_token: 'test-csrf' };
  const book = {
    id: 'social-post',
    book_id: 'social-post',
    title: '社群貼文',
    description: '寫貼文',
    upstream_url: repoUrl,
    license_status: 'MIT',
  };

  await React.act(async () => {
    root.render(
      React.createElement(GitHubSocialProvider, { client: fakeSocialClient, session },
        React.createElement('div', null,
          React.createElement(SkillBookIntro, { book }),
          React.createElement('div', { className: 'standalone-social' },
            React.createElement(GitHubBookSocial, { bookId: 'social-post', repositoryUrl: repoUrl, compact: true }),
          ),
        ),
      ),
    );
    await new Promise((r) => setTimeout(r, 30));
  });

  const trigger = walk(container).find((n) => n.nodeName === 'BUTTON' && n.textContent.trim() === '閱讀技能書')!;
  await React.act(async () => {
    trigger.click();
    await new Promise((r) => setTimeout(r, 30));
  });

  const dialog = walk(container).find((n) => n.nodeName === 'DIALOG')!;
  assert.equal(dialog.open, true, 'SkillBookIntro dialog opens');
  const dialogLinks = walk(dialog).filter((n) => n.nodeName === 'A');
  const repoLinks = dialogLinks.filter((a) => a.getAttribute('href') === repoUrl);
  assert.equal(repoLinks.some((a) => a.textContent.trim() === '查看原作 Repo ↗'), true, 'keeps 查看原作 Repo ↗ inside SkillBookIntro');
  assert.equal(repoLinks.some((a) => a.textContent.includes('前往 GitHub 加星')), false, 'removes duplicate 前往 GitHub 加星 ↗ inside SkillBookIntro');

  const standalone = walk(container).find((n) => (n.attributes.class ?? '').includes('standalone-social'))!;
  assert.equal(standalone.textContent.includes('前往 GitHub 加星 ↗'), true, 'standalone GitHubBookSocial still offers fallback on account error');
});

test('detail is open-only, rejects a mismatched response and ignores stale reads across ID changes', async (t) => {
  const { container, root, teardown, SkillBookIntro } = setupEnv(t);
  const {communityCatalog} = await import('../../modules/community/catalog.js');
  const [first, second] = communityCatalog.skill_books;
  const original = globalThis.fetch;
  teardown.onRestore(() => { globalThis.fetch = original; });
  const requests: {path: string; signal: AbortSignal; resolve: (response: Response) => void}[] = [];
  globalThis.fetch = async (input, options) => {
    const path = String(input);
    if (!path.endsWith('/detail')) return new Response('{}', {status:404});
    assert.equal(options?.credentials, 'omit');
    return new Promise(resolve => requests.push({path, signal:options!.signal!, resolve}));
  };
  const render = (book: typeof first) => root.render(React.createElement(SkillBookIntro, {
    book: {book_id:book.id,title:book.title,description:book.description,repository_url:book.repository_url},
  }));
  const click = (label:string) => walk(container).find(node => node.nodeName === 'BUTTON' && node.textContent === label)!.click();
  await React.act(async () => render(first));
  assert.equal(requests.length, 0);
  await React.act(async () => click('閱讀技能書'));
  assert.deepEqual(requests.map(r => r.path), [`/api/v1/skills/${first.id}/detail`]);
  await React.act(async () => render(second));
  assert.ok(requests[0].signal.aborted);
  assert.equal(requests[1].path, `/api/v1/skills/${second.id}/detail`);
  const data = (book:typeof first) => Response.json({book_id:book.id,guide:{...book.guide,format:'format-'+book.id},original_cache:null});
  await React.act(async () => requests[1].resolve(data(first)));
  assert.match(container.textContent, /技能書說明暫時無法載入/);
  await React.act(async () => click('重新載入說明'));
  for (const invalid of [
    {guide:{...second.guide,first_steps:null}},
    {original_cache:{readme_html:[]}},
    {purpose:'incomplete editorial'},
  ]) {
    await React.act(async () => requests.at(-1)!.resolve(Response.json({
      book_id:second.id,guide:second.guide,original_cache:null,...invalid,
    })));
    assert.match(container.textContent, /技能書說明暫時無法載入/);
    await React.act(async () => click('重新載入說明'));
  }
  await React.act(async () => requests.at(-1)!.resolve(data(second)));
  assert.ok(container.textContent.includes('format-'+second.id));
  await React.act(async () => requests[0].resolve(data(first)));
  assert.ok(container.textContent.includes('format-'+second.id));
  assert.ok(!container.textContent.includes('format-'+first.id));
  assert.doesNotMatch(container.textContent, /技能書說明暫時無法載入/);
});

test('the dialog keeps the card description while loading and the book cache when the detail has none', async (t) => {
  const { container, root, teardown, SkillBookIntro } = setupEnv(t);
  const {communityCatalog} = await import('../../modules/community/catalog.js');
  const book = communityCatalog.skill_books.find(item => item.guide && item.guide.beginner.purpose !== item.description)!;
  const original = globalThis.fetch;
  teardown.onRestore(() => { globalThis.fetch = original; });
  const pending: ((response: Response) => void)[] = [];
  globalThis.fetch = async input => String(input).endsWith('/detail')
    ? new Promise<Response>(resolve => pending.push(resolve)) : new Response('{}', {status:404});
  const readme = '<p>Cached README</p>';
  const cache = {url:null,full_name:null,description:null,original_author:null,stars:null,quick_start:null,readme_html:readme,
    latest_release:null,social_metrics:null,head_sha:null,ahead_of_pin:false,latest_version_url:null,latest_version_label:null,
    fetched_at:null,fetch_state:null,stale:false};
  await React.act(async () => root.render(React.createElement(SkillBookIntro, {book:{
    id:book.id,title:book.title,description:book.description,repository_url:book.repository_url,
    card:{beginner:book.guide!.beginner},original_cache:cache,
  }})));
  await React.act(async () => walk(container).find(node => node.nodeName === 'BUTTON' && node.textContent === '閱讀技能書')!.click());
  const purpose = () => walk(container).find(node => node.attributes.id?.endsWith('-purpose'))!.textContent;
  assert.equal(purpose(), book.description, 'the start section does not switch text when the detail arrives');
  await React.act(async () => pending[0](Response.json({book_id:book.id,guide:book.guide,original_cache:null})));
  assert.equal(purpose(), book.description);
  assert.equal(walk(container).find(node => node.attributes.class === 'skill-intro-readme')?.innerHTML, readme,
    'a detail without original metadata (a failed cache read) keeps the cache the book arrived with');
});
