// Functional regression for the phone-shell history preview bridge.
// Real JS + JSDOM DOM/localStorage/MutationObserver, no browser and no visual
// or screenshot acceptance. The bridge is a first-paint TEXT cache: it must
// never fetch, execute HTML, feed the model, mutate official state, or choose
// a Session itself. "Cold reload" means disposing and injecting again with
// the same localStorage (the shell's own storage, not a module-level cache).
// NODE_PATH=<prefix>/node_modules node --test tooling/test_web_history_preview.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
const SOURCE = readFileSync(new URL('../app/assets/web/dsh_web_history_preview.js', import.meta.url), 'utf8');
const SCRIPT = SOURCE.replace('__DSH_HISTORY_PREVIEW_SCOPE__', JSON.stringify('normal:web'));
const SAFE_SCRIPT = SOURCE.replace('__DSH_HISTORY_PREVIEW_SCOPE__', JSON.stringify('safe:dsh-app-safe'));
const KEY = 'dsh.app.history.preview.v1:http://127.0.0.1:3080:normal:web';
const SAFE_KEY = 'dsh.app.history.preview.v1:http://127.0.0.1:3080:safe:dsh-app-safe';
const SELECTED = 'dsh.sessions.current';
const ORIGINAL_URL = 'http://127.0.0.1:3080';
const MAX_AGE = 48 * 60 * 60 * 1000;
const MAX_STORE_CHARS = 98304;
const now = () => Date.now();

// --- fixture builders -----------------------------------------------------

function makeShell(seed = {}) {
  const dom = new JSDOM('<!doctype html><html lang="zh"><head></head><body><div data-slot="root"></div></body></html>', {
    url: ORIGINAL_URL, runScripts: 'outside-only',
  });
  const w = dom.window;
  w.performance.mark = () => {};
  // Guarantee no networking from this fixture; the bridge must not call them.
  w.fetch = () => { throw new Error('network fetch must not be called'); };
  w.XMLHttpRequest = function () { throw new Error('XHR must not be created'); };
  w.WebSocket = function () { throw new Error('WebSocket must not be created'); };
  w.sendBeacon = () => { throw new Error('sendBeacon must not be called'); };
  for (const [key, value] of Object.entries(seed)) {
    w.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
  return { dom, w, d: w.document };
}

function makeConversation(t, { id = 's1', phase = 'ready', hint = '载入历史…', withFlow = true } = {}) {
  const h = makeShell();
  t.after(() => h.dom.window.close());
  const root = h.d.createElement('div');
  root.setAttribute('data-conversation-content', '');
  root.setAttribute('data-conversation-variant', 'main');
  root.setAttribute('data-conversation-session', id);
  if (phase !== null) root.setAttribute('data-content-phase', phase);
  if (withFlow) {
    const flow = h.d.createElement('div');
    flow.setAttribute('data-chat-flow', '');
    if (hint !== null) {
      const loading = h.d.createElement('div');
      loading.className = 'x_hint';
      loading.textContent = hint;
      flow.appendChild(loading);
    }
    root.appendChild(flow);
  }
  h.d.querySelector('[data-slot="root"]').appendChild(root);
  h.select = sid => h.w.localStorage.setItem(SELECTED, JSON.stringify({ sessionId: sid }));
  h.root = root;
  h.flow = root.querySelector('[data-chat-flow]');
  h.inject = (script = SCRIPT) => h.w.eval(script);
  h.bridge = () => h.w.__dshAppHistoryPreview;
  h.flush = async () => {
    for (let i = 0; i < 3; i++) {
      h.w.dispatchEvent(new h.w.Event('pageshow'));
      await new Promise(resolve => setTimeout(resolve, 380));
    }
  };
  return h;
}

function userBubble(h, flow, text, key = 'u1') {
  const seat = h.d.createElement('div');
  seat.setAttribute('data-chat-flow-kind', 'user');
  seat.setAttribute('data-chat-node-key', key);
  const bubble = h.d.createElement('div');
  bubble.setAttribute('data-message-bubble', '');
  bubble.textContent = text;
  seat.appendChild(bubble);
  flow.appendChild(seat);
  return seat;
}

function assistantBubble(h, flow, text, key = 'a1', { reasoning = false } = {}) {
  const seat = h.d.createElement('div');
  seat.setAttribute('data-chat-flow-kind', 'assistant-step');
  seat.setAttribute('data-chat-node-key', key);
  if (reasoning) seat.setAttribute('data-chat-group-part', 'reasoning');
  const source = h.d.createElement('div');
  source.setAttribute('data-text-interaction-source', '');
  source.textContent = text;
  seat.appendChild(source);
  flow.appendChild(seat);
  return seat;
}

function setLoading(h, text = '载入历史…') {
  const hint = h.d.createElement('div');
  hint.className = 'x_hint';
  hint.textContent = text;
  h.flow.prepend(hint);
  return hint;
}

function setError(h) {
  const error = h.d.createElement('div');
  error.className = 'x_openError';
  error.textContent = '加载失败';
  h.flow.prepend(error);
  return error;
}

function card(h, id = 's1') {
  return h.d.querySelector(`[data-dsh-app-history-preview="card"][data-dsh-app-history-session="${id}"]`);
}

function getCache(h, key = KEY) {
  const raw = h.w.localStorage.getItem(key);
  assert.ok(raw, 'a preview cache must have been written');
  return JSON.parse(raw);
}

// --- basic lifecycle ------------------------------------------------------

test('saved text survives a cold reinstantiation as a non-live, read-only preview', async t => {
  const h = makeConversation(t, { hint: null });
  h.select('s1');
  userBubble(h, h.flow, '我的问题');
  assistantBubble(h, h.flow, '助手回答');
  h.inject();
  await h.flush();
  const cached = getCache(h);
  assert.equal(cached.records.length, 1);
  assert.deepEqual(cached.records[0].rows.map(r => r.role), ['user', 'assistant']);
  assert.deepEqual(cached.records[0].rows.map(r => r.text), ['我的问题', '助手回答']);

  // Cold reload: fresh window, fresh JS, only the shell's localStorage carries over.
  h.bridge().dispose();
  const cold = makeShell({ [SELECTED]: { sessionId: 's1' }, [KEY]: JSON.stringify(cached) });
  t.after(() => cold.dom.window.close());
  const root = cold.d.createElement('div');
  root.setAttribute('data-conversation-content', '');
  root.setAttribute('data-conversation-variant', 'main');
  root.setAttribute('data-conversation-session', 's1');
  const flow = cold.d.createElement('div');
  flow.setAttribute('data-chat-flow', '');
  const hint = cold.d.createElement('div');
  hint.className = 'x_hint';
  hint.textContent = '载入历史…';
  flow.appendChild(hint);
  root.appendChild(flow);
  cold.d.querySelector('[data-slot="root"]').appendChild(root);
  cold.performance?.mark && (cold.w.performance.mark = () => {});
  cold.w.eval(SCRIPT);

  const preview = card(cold);
  assert.ok(preview, 'loading state must show the cached snapshot');
  assert.match(preview.getAttribute('aria-label'), /只读|read-only/i);
  assert.match(preview.querySelector('[role="status"]').textContent, /正在同步|Syncing/i);
  assert.match(preview.querySelector('footer').textContent, /可能不是最新|out of date/i);
  assert.equal(preview.querySelector('button[aria-label]').disabled, false);
  assert.deepEqual(Array.from(preview.querySelectorAll('article p')).map(p => p.textContent), ['我的问题', '助手回答']);
  const custom = cold.w.getComputedStyle(preview).userSelect;
  assert.ok(custom === 'text' || custom === '', 'text is selectable, not an input');
  cold.w.__dshAppHistoryPreview.dispose();
});

test('real history arriving removes the preview without changing original nodes or input state', async t => {
  const h = makeConversation(t, { hint: null });
  h.select('s1');
  userBubble(h, h.flow, '问题');
  h.inject();
  await h.flush();
  h.bridge().dispose();

  const cold = makeShell({ [SELECTED]: { sessionId: 's1' }, [KEY]: h.w.localStorage.getItem(KEY) });
  t.after(() => cold.dom.window.close());
  cold.w.performance.mark = () => {};
  const root = cold.d.createElement('div');
  root.setAttribute('data-conversation-content', '');
  root.setAttribute('data-conversation-variant', 'main');
  root.setAttribute('data-conversation-session', 's1');
  const flow = cold.d.createElement('div');
  flow.setAttribute('data-chat-flow', '');
  const hint = cold.d.createElement('div');
  hint.className = 'x_hint';
  hint.textContent = '载入历史…';
  flow.appendChild(hint);
  root.appendChild(flow);
  cold.d.querySelector('[data-slot="root"]').appendChild(root);
  cold.w.eval(SCRIPT);
  assert.ok(card(cold));

  const original = userBubble(cold, flow, '真实问题');
  const input = cold.d.createElement('textarea');
  input.value = '草稿';
  flow.appendChild(input);
  hint.remove();
  await new Promise(resolve => setTimeout(resolve, 380));
  assert.equal(card(cold), null, 'preview is removed when loading ends');
  assert.equal(original.textContent, '真实问题', 'original nodes are untouched');
  assert.equal(input.value, '草稿', 'input value is untouched');
  assert.equal(input.disabled, false, 'input is not disabled');
  cold.w.__dshAppHistoryPreview.dispose();
});

test('error and blank states are never covered by a preview', t => {
  const seed = {
    [SELECTED]: { sessionId: 's1' },
    [KEY]: JSON.stringify({ version: 1, scope: 'normal:web', origin: ORIGINAL_URL, records: [
      { id: 's1', at: now(), rows: [{ role: 'user', text: 'cached' }] },
    ] }),
  };
  const error = makeConversation(t, { hint: null });
  // Seed after fixture creation but before injection.
  for (const [k, v] of Object.entries(seed)) error.w.localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
  setError(error);
  error.inject();
  assert.equal(card(error), null, 'error state has no preview');
  error.bridge().dispose();

  const blank = makeConversation(t, { hint: null, phase: 'hero' });
  for (const [k, v] of Object.entries(seed)) blank.w.localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
  blank.inject();
  assert.equal(card(blank), null, 'blank hero state has no preview');
  blank.bridge().dispose();
});

test('a selected id that disagrees with the mounted DOM never cross-talks sessions', t => {
  const seeded = {
    [KEY]: JSON.stringify({ version: 1, scope: 'normal:web', origin: ORIGINAL_URL, records: [
      { id: 's1', at: now(), rows: [{ role: 'user', text: 's1-secret' }] },
      { id: 's2', at: now(), rows: [{ role: 'user', text: 's2-secret' }] },
    ] }),
  };
  const h = makeConversation(t, { id: 's1', hint: null });
  h.select('s2'); // official selection says s2, but the DOM tree still belongs to s1
  for (const [k, v] of Object.entries(seeded)) h.w.localStorage.setItem(k, v);
  h.inject();
  assert.equal(card(h, 's1'), null, 's1 tree must not be captured under s2');
  assert.equal(card(h, 's2'), null, 'no s2 tree exists to show');
  h.bridge().dispose();
});

// --- isolation ------------------------------------------------------------

test('normal and safe scopes are isolated from each other and from a remote origin', t => {
  const normal = makeConversation(t, { hint: null });
  normal.select('s1');
  userBubble(normal, normal.flow, 'normal-only');
  normal.inject();
  normal.bridge().refresh();
  assert.equal(getCache(normal).records[0].rows[0].text, 'normal-only');
  assert.equal(normal.w.localStorage.getItem(SAFE_KEY), null, 'normal scope does not write the safe key');

  const remote = makeConversation(t, { hint: null });
  remote.select('s1');
  const remoteDom = new JSDOM('<!doctype html><html><head></head><body><div data-slot="root"></div></body></html>', {
    url: 'http://10.0.0.1:3080', runScripts: 'outside-only',
  });
  t.after(() => remoteDom.window.close());
  remoteDom.window.performance.mark = () => {};
  remoteDom.window.eval(SCRIPT);
  assert.equal(remoteDom.window.__dshAppHistoryPreview, undefined, 'script does not initialize off the local origin');
  remote.inject();
  remote.bridge().dispose();

  // A script evaluated inside a nested frame sees window.top !== window.
  const framed = makeConversation(t, { hint: null });
  const iframe = framed.d.createElement('iframe');
  framed.d.body.appendChild(iframe);
  iframe.contentWindow.performance.mark = () => {};
  iframe.contentWindow.eval(SCRIPT);
  assert.equal(iframe.contentWindow.__dshAppHistoryPreview, undefined,
    'script does not initialize inside a frame');
  framed.inject();
  framed.bridge().dispose();

  const safe = makeConversation(t, { hint: null });
  safe.select('s1');
  safe.inject(SAFE_SCRIPT);
  assert.equal(safe.bridge().scope, 'safe:dsh-app-safe');
  assert.ok(safe.w.localStorage.getItem(SAFE_KEY) === null, 'safe scope has no normal-scope content');
  safe.bridge().dispose();
  normal.bridge().dispose();
});

test('stale, corrupt and oversized caches are ignored, never rendered', t => {
  const stale = makeConversation(t, { hint: null });
  stale.select('s1');
  stale.w.localStorage.setItem(KEY, JSON.stringify({ version: 1, scope: 'normal:web', origin: ORIGINAL_URL, records: [
    { id: 's1', at: now() - MAX_AGE - 1000, rows: [{ role: 'user', text: 'stale' }] },
  ] }));
  stale.inject();
  assert.equal(card(stale), null);
  stale.bridge().dispose();

  const corrupt = makeConversation(t, { hint: null });
  corrupt.select('s1');
  corrupt.w.localStorage.setItem(KEY, 'not JSON');
  corrupt.inject();
  assert.equal(card(corrupt), null);
  corrupt.bridge().dispose();

  const oversized = makeConversation(t, { hint: null });
  oversized.select('s1');
  oversized.w.localStorage.setItem(KEY, 'x'.repeat(MAX_STORE_CHARS + 1));
  oversized.inject();
  assert.equal(card(oversized), null);
  oversized.bridge().dispose();
});

// --- content safety -------------------------------------------------------

test('captured text is plain text: no HTML, link, image or action execution', async t => {
  const h = makeConversation(t, { hint: null });
  h.select('s1');
  const seat = userBubble(h, h.flow, '');
  const bubble = seat.querySelector('[data-message-bubble]');
  const img = h.d.createElement('img');
  img.src = 'http://127.0.0.1:3080/evil';
  const link = h.d.createElement('a');
  link.href = 'http://evil.invalid/click';
  link.textContent = 'click';
  bubble.append(img, link);
  bubble.appendChild(h.d.createTextNode('<b>bold-head</b> <script>evil()</script>'));
  let executed = false;
  h.w.evil = () => { executed = true; };
  h.inject();
  await h.flush();
  const rows = getCache(h).records[0].rows;
  assert.equal(rows[0].text.includes('<b>'), true, 'markup kept as literal text');
  h.bridge().dispose();

  const cold = makeShell({ [SELECTED]: { sessionId: 's1' }, [KEY]: h.w.localStorage.getItem(KEY) });
  t.after(() => cold.dom.window.close());
  cold.w.performance.mark = () => {};
  cold.w.evil = () => { executed = true; };
  const root = cold.d.createElement('div');
  root.setAttribute('data-conversation-content', '');
  root.setAttribute('data-conversation-variant', 'main');
  root.setAttribute('data-conversation-session', 's1');
  const flow = cold.d.createElement('div');
  flow.setAttribute('data-chat-flow', '');
  const hint = cold.d.createElement('div');
  hint.className = 'x_hint';
  hint.textContent = '载入历史…';
  flow.appendChild(hint);
  root.appendChild(flow);
  cold.d.querySelector('[data-slot="root"]').appendChild(root);
  cold.w.eval(SCRIPT);
  const preview = card(cold);
  assert.equal(preview.querySelector('img'), null, 'no image element');
  assert.equal(preview.querySelector('a'), null, 'no link element');
  assert.equal(preview.querySelector('script'), null, 'no script element');
  assert.equal(preview.querySelector('button').getAttribute('data-action'), null, 'no action button');
  assert.equal(executed, false, 'no script executed');
  assert.match(preview.querySelector('p').textContent, /<b>bold-head<\/b>/);
  cold.w.__dshAppHistoryPreview.dispose();
});

test('tool, hidden reasoning, and unsettled streaming nodes are not cached', async t => {
  const h = makeConversation(t, { hint: null });
  h.select('s1');
  userBubble(h, h.flow, 'keep-me');
  assistantBubble(h, h.flow, 'hidden reasoning', 'r1', { reasoning: true });
  const toolSeat = h.d.createElement('div');
  toolSeat.setAttribute('data-chat-flow-kind', 'assistant-step');
  toolSeat.setAttribute('data-chat-node-key', 'tool1');
  toolSeat.textContent = 'tool output';
  h.flow.appendChild(toolSeat);
  const streaming = h.d.createElement('div');
  streaming.setAttribute('data-chat-flow-kind', 'assistant-step');
  streaming.setAttribute('data-chat-node-key', 'stream1');
  const unsettled = h.d.createElement('div');
  unsettled.textContent = 'unsettled text'; // no data-text-interaction-source
  streaming.appendChild(unsettled);
  h.flow.appendChild(streaming);
  h.inject();
  await h.flush();
  const rows = getCache(h).records[0].rows;
  assert.deepEqual(rows.map(r => r.text), ['keep-me'], 'only the settled plain-text row is cached');
  h.bridge().dispose();
});

// --- bounds and failsoft --------------------------------------------------

test('LRU keeps at most four newest entries, eight rows and 16K per entry', async t => {
  const records = [];
  for (let i = 0; i < 4; i++) {
    const rows = [];
    for (let j = 0; j < 8; j++) rows.push({ role: j % 2 ? 'assistant' : 'user', text: `s${i}-r${j}` });
    records.push({ id: `s${i}`, at: now() - (6 - i) * 1000, rows });
  }
  const big = { role: 'user', text: 'x'.repeat(16384) };
  records[3].rows = [big];
  const h = makeConversation(t, { hint: null });
  h.select('s0');
  h.w.localStorage.setItem(KEY, JSON.stringify({ version: 1, scope: 'normal:web', origin: ORIGINAL_URL, records }));
  h.inject();
  // A fresh capture of a new session forces the persist/LRU path; rows beyond
  // 8 and an oversized entry must be trimmed to the documented bounds.
  h.root.setAttribute('data-conversation-session', 's4');
  h.select('s4');
  for (let j = 0; j < 10; j++) userBubble(h, h.flow, `live-${j}`, `u${j}`);
  h.bridge().refresh();
  const saved = getCache(h);
  assert.ok(saved.records.length <= 4, 'at most four entries are kept');
  assert.equal(saved.records[0].id, 's4', 'the newly captured session is newest');
  assert.ok(saved.records.length === 4, 'the store is trimmed to four entries');
  assert.equal(new Set(saved.records.map(r => r.id)).size, 4, 'no duplicate sessions');
  for (const record of saved.records) {
    assert.ok(record.rows.length <= 8, 'at most eight rows per entry');
    assert.ok(record.rows.reduce((n, r) => n + r.text.length, 0) <= 16384, 'at most 16K chars per entry');
  }
  const live = saved.records.find(r => r.id === 's4');
  assert.equal(live.rows.length, 8, 'live capture is capped at eight rows');

  // 98K store trim: seed three VALID records whose raw JSON stays under the
  // cap (each <= 16K chars, <= 8 rows). Newlines double under JSON.stringify,
  // bringing the raw seed close to the cap. Then capture a new session whose
  // text is 4096 quote characters (also doubled), pushing the store over 98K
  // so persist() must trim the oldest entry while keeping the new one.
  const seeded = [];
  for (let i = 0; i < 3; i++) {
    seeded.push({
      id: `h${i}`,
      at: now() - (10 - i) * 1000,
      rows: Array.from({ length: 3 }, (_, j) => ({ role: j % 2 ? 'assistant' : 'user', text: '\n'.repeat(4096) })),
    });
  }
  const rawSeed = JSON.stringify({ version: 1, scope: 'normal:web', origin: ORIGINAL_URL, records: seeded });
  assert.ok(rawSeed.length < MAX_STORE_CHARS, 'seed itself is under the cap so load() accepts it');
  const store = makeConversation(t, { hint: null });
  store.select('h0');
  store.w.localStorage.setItem(KEY, rawSeed);
  store.inject();
  store.root.setAttribute('data-conversation-session', 'h-new');
  store.select('h-new');
  // Quotes double under JSON.stringify, making the new entry ~32K serialized.
  for (let j = 0; j < 4; j++) userBubble(store, store.flow, '"'.repeat(4096), `q${j}`);
  store.bridge().refresh();
  const trimmed = getCache(store);
  assert.ok(store.w.localStorage.getItem(KEY).length <= MAX_STORE_CHARS, 'store stays under 98K');
  assert.equal(trimmed.records[0].id, 'h-new', 'newly captured record is kept');
  assert.equal(trimmed.records.some(r => r.id === 'h0'), false, 'oldest seeded record is evicted');
  store.bridge().dispose();
  h.bridge().dispose();
});

test('a rejecting storage and a QuotaExceeded failure fail soft', t => {
  const h = makeConversation(t, { hint: null });
  h.select('s1');
  userBubble(h, h.flow, 'text');
  let attempted = 0;
  const set = h.w.Storage.prototype.setItem;
  h.w.Storage.prototype.setItem = function (...args) {
    if (String(args[0]).startsWith('dsh.app.history.preview')) {
      attempted++;
      const err = new Error('quota');
      err.name = 'QuotaExceededError';
      throw err;
    }
    return set.apply(this, args);
  };
  t.after(() => { h.w.Storage.prototype.setItem = set; });
  h.inject();
  h.bridge().refresh();
  assert.ok(attempted > 0, 'persistence was attempted');
  assert.equal(h.bridge().stats.storageErrors > 0, true, 'failure is counted, not thrown');
  assert.equal(card(h), null, 'no preview is fabricated from a failed write');
  h.bridge().dispose();
});

// --- lifecycle / purity ---------------------------------------------------

test('reinjection is idempotent and dispose removes the bridge, timer and preview', async t => {
  const h = makeConversation(t, { hint: null });
  h.select('s1');
  userBubble(h, h.flow, 'text');
  h.inject();
  h.inject();
  assert.equal(h.w.__dshAppHistoryPreview.scope, 'normal:web');
  assert.equal(getCache(h).records.filter(r => r.id === 's1').length, 1, 'no duplicate entries');
  const bridge = h.bridge();
  bridge.dispose();
  assert.equal(typeof bridge.refresh, 'function', 'the public API stays callable');
  const before = h.w.localStorage.getItem(KEY);
  h.w.dispatchEvent(new h.w.Event('pageshow'));
  await new Promise(resolve => setTimeout(resolve, 380));
  assert.equal(h.w.localStorage.getItem(KEY), before, 'a disposed bridge no longer writes on pageshow');
});

test('self-driven DOM mutations do not schedule a MutationObserver loop', async t => {
  const h = makeConversation(t);
  h.select('s1');
  userBubble(h, h.flow, 'text');
  h.w.localStorage.setItem(KEY, JSON.stringify({ version: 1, scope: 'normal:web', origin: ORIGINAL_URL, records: [
    { id: 's1', at: now(), rows: [{ role: 'user', text: 'cached-text' }] },
  ] }));
  h.inject();
  assert.ok(card(h), 'loading state shows a real cached card to mutate');
  let scheduled = 0;
  const original = h.w.setTimeout;
  h.w.setTimeout = function (fn, ms) {
    if (ms === 350) scheduled++;
    return original.call(this, fn, ms);
  };
  t.after(() => { h.w.setTimeout = original; });
  const preview = card(h);
  assert.ok(preview, 'a live preview card exists');
  const p = preview.querySelector('p');
  assert.equal(p.textContent, 'cached-text', 'the card contains cached text');
  // Mutate only the bridge's own card; the observer must ignore it.
  p.textContent = p.textContent + '!';
  preview.setAttribute('data-content-phase', 'hero');
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(scheduled, 0, 'own DOM changes are not re-observed');
  h.bridge().dispose();
});

test('the cache key is origin+scope, not a session token', async t => {
  const h = makeConversation(t, { id: 'token-abc123', hint: null });
  h.select('token-abc123');
  userBubble(h, h.flow, 'text');
  h.inject();
  h.bridge().refresh();
  await h.flush();
  const keys = Object.keys(Object.fromEntries(
    Array.from({ length: h.w.localStorage.length }, (_, i) => h.w.localStorage.key(i))
      .map(k => [k, h.w.localStorage.getItem(k)])
  ));
  const cacheKeys = keys.filter(k => k.startsWith('dsh.app.history.preview'));
  assert.deepEqual(cacheKeys, [KEY], 'cache key has no token component');
  assert.equal(cacheKeys.every(k => !k.includes('token-abc123')), true);
  assert.equal(h.w.localStorage.getItem(SELECTED), JSON.stringify({ sessionId: 'token-abc123' }), 'official selection unchanged');
  h.bridge().dispose();
});

// --- regressions for reviewed defects (run red before the JS fix) ---------

test('dispose then reinject the same scope creates a new active bridge that shows the cache', async t => {
  const h = makeConversation(t, { hint: null });
  h.select('s1');
  userBubble(h, h.flow, '持久化内容');
  h.inject();
  h.bridge().refresh();
  assert.equal(getCache(h).records.length, 1, 'initial capture wrote a cache');
  h.bridge().dispose();

  // A cold loading paint in the same window after dispose. Reinjecting the
  // same scope must build a fresh, live bridge, not refresh a disposed one.
  setLoading(h);
  h.inject();
  assert.ok(card(h), 'reinjection after dispose must show the cached preview');
  const hint = h.flow.querySelector('.x_hint');
  assert.ok(hint, 'loading hint still present');
  hint.remove();
  await new Promise(resolve => setTimeout(resolve, 380));
  assert.equal(card(h), null, 'the new bridge observes DOM and removes the preview when loading ends');
  h.bridge().dispose();
});

test('a content change inside the throttle window is saved at the 1500ms trailing edge', async t => {
  const h = makeConversation(t, { hint: null });
  h.select('s1');
  const seat = userBubble(h, h.flow, 'first');
  h.inject();
  assert.equal(getCache(h).records[0].rows[0].text, 'first', 'initial capture saved');

  // Change content well inside SAVE_INTERVAL. The 350ms merged check will be
  // throttled; without a trailing timer the new text would never be persisted
  // until an unrelated DOM mutation happens after the interval.
  seat.querySelector('[data-message-bubble]').textContent = 'second';
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(getCache(h).records[0].rows[0].text, 'first', 'throttled merged check did not save yet');
  await new Promise(resolve => setTimeout(resolve, 1400));
  assert.equal(getCache(h).records[0].rows[0].text, 'second',
    'the 1500ms trailing edge saved the latest content without another DOM change');
  h.bridge().dispose();
});

test('reasoning under data-variant=think is not cached but the final assistant text is', async t => {
  const h = makeConversation(t, { hint: null });
  h.select('s1');
  const seat = h.d.createElement('div');
  seat.setAttribute('data-chat-flow-kind', 'assistant-step');
  seat.setAttribute('data-chat-node-key', 'a-think');
  // No data-chat-group-part: the official ReasoningRow lives inside a
  // [data-variant="think"] container, which must be excluded from the cache.
  const think = h.d.createElement('div');
  think.setAttribute('data-variant', 'think');
  const thinkSource = h.d.createElement('div');
  thinkSource.setAttribute('data-text-interaction-source', '');
  thinkSource.textContent = '内部思考不应缓存';
  think.appendChild(thinkSource);
  seat.appendChild(think);
  const finalSource = h.d.createElement('div');
  finalSource.setAttribute('data-text-interaction-source', '');
  finalSource.textContent = '最终正文应缓存';
  seat.appendChild(finalSource);
  h.flow.appendChild(seat);

  h.inject();
  h.bridge().refresh();
  const rows = getCache(h).records[0].rows;
  assert.equal(rows.length, 1, 'only the final assistant row is captured');
  assert.equal(rows[0].role, 'assistant');
  assert.equal(rows[0].text.includes('内部思考不应缓存'), false, 'think content is excluded');
  assert.equal(rows[0].text.includes('最终正文应缓存'), true, 'final body text is kept');
  h.bridge().dispose();
});

test('bounded prefix capture reads text via substringData, not a whole textContent block', async t => {
  const h = makeConversation(t, { hint: null });
  h.select('s1');
  const seat = h.d.createElement('div');
  seat.setAttribute('data-chat-flow-kind', 'user');
  seat.setAttribute('data-chat-node-key', 'u-prefix');
  const source = h.d.createElement('div');
  source.setAttribute('data-message-bubble', '');
  const text = h.d.createTextNode('前缀文本');
  source.appendChild(text);
  seat.appendChild(source);
  h.flow.appendChild(seat);

  // A whole-block textContent read must throw; the bridge should use the
  // bounded substringData path on the Text node instead.
  let wholeRead = 0;
  const proto = h.w.Node.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'textContent');
  Object.defineProperty(proto, 'textContent', {
    configurable: true,
    get() { wholeRead++; throw new Error('whole textContent read is forbidden'); },
    set(v) { desc.set.call(this, v); },
  });
  t.after(() => Object.defineProperty(proto, 'textContent', desc));
  let substringCalls = 0;
  const originalSubstring = h.w.Text.prototype.substringData;
  h.w.Text.prototype.substringData = function (...args) {
    substringCalls++;
    return originalSubstring.apply(this, args);
  };
  t.after(() => { h.w.Text.prototype.substringData = originalSubstring; });

  h.inject();
  assert.equal(substringCalls > 0, true, 'bounded substringData reads were used');
  assert.equal(wholeRead, 0, 'no whole-block textContent getter was read');
  const rows = getCache(h).records[0].rows;
  assert.equal(rows[0].text, '前缀文本', 'the text was still captured');
  h.bridge().dispose();
});
