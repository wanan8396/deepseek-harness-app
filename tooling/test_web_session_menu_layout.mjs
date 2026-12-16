// Sidebar session actions must expand together, not scroll above archive/delete.
// Executes the shipped JS and CSS. jsdom has no layout: the official Menu's
// flex card, independently scrolling viewport and pinned footer are modeled
// explicitly below. These are geometry/selector regressions, not device tests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
const phone = readFileSync(new URL('../app/assets/web/dsh_web_phone.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../app/assets/web/dsh_web_phone.css', import.meta.url), 'utf8');
const actions = ['pin', 'rename', 'unread', 'branch', 'copy-id', 'archive', 'delete'];
const box = (left, top, width, height) => ({ x: left, y: top, left, top,
  right: left + width, bottom: top + height, width, height });

function fixture(t, { width = 363, height = 716, triggerTop = 420, slot = 'sidebar', lite = true,
  side = 'bottom', offsetX = 0, offsetY = 0 } = {}) {
  const dom = new JSDOM(`<!doctype html><html data-dsh-app-layout="drawer" ${lite ? 'data-dsh-app-lite' : ''}>
    <head><style>
      :root { --dsh-app-safe-top:36px; --dsh-app-safe-bottom:24px; }
      .fixture_viewport { max-height:160px; overflow-y:auto; }
    </style><style>${css}</style></head><body>
    <div data-slot="root"><div class="fixture_frame"><div class="fixture_sidebarCol">
      <aside data-slot="${slot}"><button id="trigger" data-context-menu-trigger aria-haspopup="menu" aria-expanded="true">…</button></aside>
    </div></div><div data-slot="shell.overlay"><span id="anchor" style="anchor-name:--dsh-menu-trigger-session"></span></div></div>
    <div id="menu" role="menu" data-context-menu data-anchor-side="${side}" style="position-anchor:--dsh-menu-trigger-session">
      <div class="fixture_viewport" role="presentation">${actions.slice(0, 5).map(a => `<button role="menuitem" data-action="${a}">${a}</button>`).join('')}</div>
      <div class="fixture_footer" role="presentation">${actions.slice(5).map(a => `<button role="menuitem" data-action="${a}">${a}</button>`).join('')}</div>
    </div></body></html>`, { runScripts: 'outside-only', url: 'https://fixture.invalid' });
  t.after(() => dom.window.close());
  const w = dom.window, d = w.document, menu = d.getElementById('menu');
  const viewport = menu.querySelector('.fixture_viewport'), trigger = d.getElementById('trigger');
  const anchor = d.getElementById('anchor');
  const state = { width, height, triggerTop, rowHeight: 40, rows: 5, footerChrome: 94 };
  let frames = [];
  w.matchMedia = () => ({ addEventListener() {} });
  w.requestAnimationFrame = fn => { frames.push(fn); return frames.length; };
  w.CSS = { escape: value => String(value) };
  w.PointerEvent = w.MouseEvent;
  Object.defineProperty(w, 'innerWidth', { get: () => state.width });
  Object.defineProperty(w, 'innerHeight', { get: () => state.height });
  const nativeStyle = w.getComputedStyle.bind(w);
  const number = (name, fallback = 0) => {
    const value = parseFloat(menu.style.getPropertyValue(name));
    return Number.isFinite(value) ? value : fallback;
  };
  // Resolve the two CSS variables as a browser would. Offsets model a transformed
  // fixed containing block without baking a second placement algorithm in here.
  w.getComputedStyle = el => {
    const style = nativeStyle(el);
    if (el !== menu) return style;
    return new Proxy(style, { get(target, key) {
      if (key === 'left') return number('--dsh-app-account-menu-left') + 'px';
      if (key === 'top') return number('--dsh-app-account-menu-top') + 'px';
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    } });
  };
  const naturalRows = () => state.rows * state.rowHeight;
  const visibleRows = () => {
    const viewportCap = parseFloat(nativeStyle(viewport).maxHeight);
    return Math.min(naturalRows(), Number.isFinite(viewportCap) ? viewportCap : Infinity,
      Math.max(0, number('--dsh-app-account-menu-height', Infinity) - state.footerChrome));
  };
  const cardHeight = () => state.footerChrome + visibleRows();
  Object.defineProperty(menu, 'scrollHeight', { get: cardHeight });
  Object.defineProperty(viewport, 'scrollHeight', { get: naturalRows });
  Object.defineProperty(viewport, 'clientHeight', { get: visibleRows });
  const syncAnchor = () => {
    anchor.style.left = (state.width - 64) + 'px';
    anchor.style.top = (state.triggerTop + 32) + 'px';
  };
  syncAnchor();
  w.Element.prototype.getBoundingClientRect = function () {
    if (this === trigger) return box(state.width - 64, state.triggerTop, 32, 32);
    if (this === menu) return box(number('--dsh-app-account-menu-left') + offsetX,
      number('--dsh-app-account-menu-top') + offsetY, 144, cardHeight());
    return box(0, 0, 0, 0);
  };
  const drain = async () => {
    for (let round = 0; round < 16; round++) {
      await Promise.resolve(); // deliver MutationObserver before the next frame
      if (!frames.length) return;
      const batch = frames;
      frames = [];
      batch.forEach(fn => fn(0));
    }
    assert.fail('menu layout did not converge within 16 frames');
  };
  w.eval(phone);
  t.after(() => { frames = []; });
  return { w, d, menu, viewport, trigger, state, drain, syncAnchor, cardHeight, naturalRows };
}

function assertExpanded(h) {
  const r = h.menu.getBoundingClientRect();
  assert.equal(h.viewport.clientHeight, h.viewport.scrollHeight, 'all primary actions must fit without scrolling');
  assert.equal(r.height, h.state.footerChrome + h.naturalRows(), 'pinned footer must not replace the full list');
  assert.ok(r.top >= 44 && r.bottom <= h.state.height - 32, `card outside safe viewport: ${JSON.stringify(r)}`);
  assert.deepEqual([...h.menu.querySelectorAll('[data-action]')].map(e => e.dataset.action), actions,
    'upstream action order and footer must be preserved');
}

test('session menu flips above a low row instead of scrolling over archive/delete', async t => {
  const h = fixture(t);
  await h.drain();
  assert.equal(h.menu.hasAttribute('data-dsh-app-sidebar-menu'), true);
  assert.equal(h.w.getComputedStyle(h.viewport).maxHeight, 'none');
  assertExpanded(h);
  assert.ok(h.menu.getBoundingClientRect().bottom <= h.state.triggerTop - 4, 'complete card opens above trigger');
});

test('a high session row still opens a complete menu below it', async t => {
  const h = fixture(t, { triggerTop: 80 });
  await h.drain();
  assertExpanded(h);
  assert.equal(h.menu.getBoundingClientRect().top, 116);
});

test('neither side alone fits: the full card can straddle its trigger', async t => {
  const h = fixture(t, { height: 480, triggerTop: 220 });
  await h.drain();
  assertExpanded(h);
});

test('more rows and resized safe viewport are remeasured without stale clipping', async t => {
  const h = fixture(t);
  await h.drain();
  h.state.rows = 9;
  h.w.dispatchEvent(new h.w.Event('resize'));
  await h.drain();
  assertExpanded(h);
  h.state.rows = 5;
  h.state.height = 640;
  h.state.triggerTop = 350;
  h.syncAnchor();
  h.w.dispatchEvent(new h.w.Event('resize'));
  await h.drain();
  assertExpanded(h);
});

test('short landscape/keyboard viewport retains scrolling only when physically necessary', async t => {
  const h = fixture(t, { width: 800, height: 280, triggerTop: 100 });
  await h.drain();
  const r = h.menu.getBoundingClientRect();
  assert.ok(r.top >= 44 && r.bottom <= 248, 'even a tall menu stays in the safe viewport');
  assert.equal(h.viewport.clientHeight, 204 - h.state.footerChrome);
  assert.ok(h.viewport.clientHeight < h.viewport.scrollHeight);
  assert.equal(h.w.getComputedStyle(h.viewport).overflowY, 'auto', 'short-screen fallback must stay usable');
});

test('transformed containing block and repeated resize events do not move or churn the menu', async t => {
  const h = fixture(t, { offsetX: 12, offsetY: 20 });
  await h.drain();
  assertExpanded(h);
  const first = h.menu.getBoundingClientRect();
  let changes = 0;
  const observer = new h.w.MutationObserver(records => { changes += records.length; });
  observer.observe(h.menu, { attributes: true, attributeFilter: ['style'] });
  for (let i = 0; i < 20; i++) h.w.dispatchEvent(new h.w.Event('resize'));
  await h.drain();
  observer.disconnect();
  assert.deepEqual(h.menu.getBoundingClientRect(), first);
  assert.equal(changes, 0, 'settled layout must not rewrite styles on each frame');
});

test('non-sidebar menus and the full edition keep upstream viewport caps', async t => {
  for (const options of [{ slot: 'conversation.session.header' }, { lite: false }]) {
    const h = fixture(t, options);
    await h.drain();
    assert.equal(h.w.getComputedStyle(h.viewport).maxHeight, '160px');
    if (options.lite === false) assert.equal(h.menu.hasAttribute('data-dsh-app-anchor-popup'), false);
    else assert.equal(h.menu.hasAttribute('data-dsh-app-sidebar-menu'), false);
  }
});

test('closing a session menu releases the expansion selector', async t => {
  const h = fixture(t);
  await h.drain();
  h.trigger.setAttribute('aria-expanded', 'false');
  await h.drain();
  assert.equal(h.menu.hasAttribute('data-dsh-app-sidebar-menu'), false);
  assert.equal(h.w.getComputedStyle(h.viewport).maxHeight, '160px');
});
