// Opening the official phone drawer autofocuses its collapse button.
// Tooltip captures the anchor while the drawer is still translated off-screen,
// then places its bubble at the left margin, over New Session. Suppress only
// that non-pinned toggle tooltip while the Lite drawer is open; keep the
// toggle's aria-label and all other tooltips. Real DOM/JS + CSS, no browser.
// NODE_PATH=<prefix>/node_modules node --test tooling/test_web_sidebar_tooltip.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
const phone = readFileSync(new URL('../app/assets/web/dsh_web_phone.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../app/assets/web/dsh_web_phone.css', import.meta.url), 'utf8');

function fixture(t, { lite = true, layout = 'drawer', collapsed = false, official = true } = {}) {
  const dom = new JSDOM(`<!doctype html><html data-dsh-app-layout="${layout}" ${lite ? 'data-dsh-app-lite' : ''}>
    <head><style>${css}</style></head><body>
    <div data-slot="root"><div class="x_frame" ${official ? 'data-sidebar-drawer' : ''} ${collapsed ? 'data-sidebar-collapsed' : ''}>
      <div class="x_sidebarCol"><aside data-slot="sidebar"><div class="x_root" ${official ? 'role="dialog" data-shortcut-modal="sidebar" aria-modal="true"' : ''}>
        <div class="x_logoRow"><span class="x_brand">deepseek HARNESS</span>
          <button class="x_iconButton x_toggle" type="button" data-sidebar-toggle aria-label="收起侧边栏" data-modal-autofocus></button>
        </div>
        <button class="x_newSession" type="button" aria-label="新建会话">新会话</button>
      </div></aside></div>
    </div></div></body></html>`, { url: 'https://fixture.invalid', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const w = dom.window, d = w.document;
  let frames = [];
  w.matchMedia = () => ({ addEventListener() {} });
  w.requestAnimationFrame = fn => { frames.push(fn); return frames.length; };
  w.CSS = { escape: v => String(v) };
  w.PointerEvent = w.MouseEvent;
  w.eval(phone);
  const drain = async () => {
    for (let round = 0; round < 8; round++) {
      await Promise.resolve();
      if (!frames.length) return;
      const batch = frames;
      frames = [];
      batch.forEach(fn => fn(0));
    }
  };
  t.after(() => { frames = []; });
  return { w, d, frame: d.querySelector('.x_frame'), toggle: d.querySelector('[data-sidebar-toggle]'), drain };
}

function tooltip(h, text = '收起侧边栏', { pinned = false } = {}) {
  const el = h.d.createElement('span');
  el.setAttribute('role', 'tooltip');
  el.setAttribute('data-portal', 'true');
  el.setAttribute('data-side', 'right');
  el.setAttribute('data-align', 'center');
  if (pinned) el.setAttribute('data-pinned', 'true');
  el.className = 'x_bubble';
  el.textContent = text;
  h.d.body.append(el);
  return el;
}

test('autofocus collapse tooltip is marked and hidden while the phone drawer is open', async t => {
  const h = fixture(t);
  assert.equal(h.w.__dshApp.sidebarOpen(), true);
  const tip = tooltip(h);
  await h.drain();
  assert.equal(tip.hasAttribute('data-dsh-app-suppress-tooltip'), true);
  assert.equal(h.w.getComputedStyle(tip).display, 'none');
  assert.equal(h.toggle.getAttribute('aria-label'), '收起侧边栏', 'button semantics stay available');
});

test('a toggle tooltip with shortcut keycaps beside the label is still matched', async t => {
  const h = fixture(t);
  const tip = tooltip(h, '');
  const label = h.d.createElement('span');
  label.className = 'x_label';
  label.textContent = '收起侧边栏';
  const keys = h.d.createElement('span');
  keys.className = 'x_keys';
  keys.innerHTML = '<kbd>Ctrl</kbd><kbd>B</kbd>';
  tip.replaceChildren(label, keys);
  await h.drain();
  assert.equal(tip.hasAttribute('data-dsh-app-suppress-tooltip'), true);
  assert.equal(h.w.getComputedStyle(tip).display, 'none');
});

test('other sidebar and portal tooltips are not suppressed', async t => {
  const h = fixture(t);
  const other = tooltip(h, '更多');
  const longer = tooltip(h, '收起侧边栏的全部返回');
  const unrelated = tooltip(h, '打开配置文件');
  await h.drain();
  for (const tip of [other, longer, unrelated]) {
    assert.equal(tip.hasAttribute('data-dsh-app-suppress-tooltip'), false);
    assert.notEqual(h.w.getComputedStyle(tip).display, 'none');
  }
});

test('a pinned tooltip and non-portal duplicates are left to upstream', async t => {
  const h = fixture(t);
  const pinned = tooltip(h, '收起侧边栏', { pinned: true });
  const inline = h.d.createElement('span');
  inline.setAttribute('role', 'tooltip');
  inline.className = 'x_bubble';
  inline.textContent = '收起侧边栏';
  h.d.body.append(inline);
  await h.drain();
  assert.equal(pinned.hasAttribute('data-dsh-app-suppress-tooltip'), false);
  assert.equal(inline.hasAttribute('data-dsh-app-suppress-tooltip'), false);
});

test('closing the drawer, or leaving Lite/drawer layout, releases the suppression', async t => {
  const h = fixture(t);
  const tip = tooltip(h);
  await h.drain();
  assert.equal(tip.hasAttribute('data-dsh-app-suppress-tooltip'), true);
  h.frame.setAttribute('data-sidebar-collapsed', '');
  await h.drain();
  assert.equal(tip.hasAttribute('data-dsh-app-suppress-tooltip'), false);
  assert.notEqual(h.w.getComputedStyle(tip).display, 'none');
  h.frame.removeAttribute('data-sidebar-collapsed');
  await h.drain();
  assert.equal(tip.hasAttribute('data-dsh-app-suppress-tooltip'), true);
  h.d.documentElement.removeAttribute('data-dsh-app-lite');
  await h.drain();
  assert.equal(tip.hasAttribute('data-dsh-app-suppress-tooltip'), false);
});

test('full edition and desktop layout are unchanged', async t => {
  const full = fixture(t, { lite: false });
  const fullTip = tooltip(full);
  await full.drain();
  assert.equal(fullTip.hasAttribute('data-dsh-app-suppress-tooltip'), false);
  const desktop = fixture(t, { layout: 'desktop' });
  const desktopTip = tooltip(desktop);
  await desktop.drain();
  assert.equal(desktopTip.hasAttribute('data-dsh-app-suppress-tooltip'), false);
});

test('the marked tooltip disappears if it is replaced or removed', async t => {
  const h = fixture(t);
  const tip = tooltip(h);
  await h.drain();
  assert.equal(tip.hasAttribute('data-dsh-app-suppress-tooltip'), true);
  tip.remove();
  const replacement = tooltip(h, '收起侧边栏');
  await h.drain();
  assert.equal(replacement.hasAttribute('data-dsh-app-suppress-tooltip'), true);
});
