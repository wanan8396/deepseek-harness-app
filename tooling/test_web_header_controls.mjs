// Actual official ownership/inert contract, with no device or account access.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
const css = readFileSync(new URL('../app/assets/web/dsh_web_phone.css', import.meta.url), 'utf8');
const script = readFileSync(new URL('../app/assets/web/dsh_web_phone.js', import.meta.url), 'utf8');

function fixture(t, { official = true, leading = true } = {}) {
  const dom = new JSDOM(`<!doctype html><html lang="zh" data-dsh-app-lite data-dsh-app-layout="drawer"><head><style>${css}</style></head><body>
    <div data-slot="root"><div class="test_frame" data-sidebar-collapsed data-rightbar-collapsed ${official ? 'data-sidebar-drawer' : ''}>
      <div class="test_sidebarCol"><aside data-slot="sidebar"><div class="test_root"><div class="test_logoRow">
        <button class="test_iconButton" aria-label="打开侧边栏" data-sidebar-toggle type="button"><svg data-icon="panel-left-outline"><path d="M2 2h16v16H2z"/></svg></button>
      </div></div></aside></div><main data-slot="main"></main>
      ${leading ? '<div class="test_leadingSeat" data-shell-leading><button data-sidebar-opener class="test_iconButton" type="button" aria-label="打开侧边栏"><svg data-icon="panel-left-outline"/></button></div>' : ''}
    </div></div></body></html>`, { url: 'https://fixture.invalid/', runScripts: 'outside-only' });
  const w = dom.window, d = w.document, frame = d.querySelector('.test_frame');
  const toggle = d.querySelector('[data-sidebar-toggle]');
  const nativeOpener = d.querySelector('[data-shell-leading] [data-sidebar-opener]');
  let frames = [], clicks = 0;
  w.matchMedia = () => ({ addEventListener() {} });
  w.requestAnimationFrame = fn => { frames.push(fn); return frames.length; };
  w.HTMLElement.prototype.scrollIntoView = () => {};
  const upstreamToggle = () => {
    clicks++;
    const collapsed = !frame.hasAttribute('data-sidebar-collapsed');
    frame.toggleAttribute('data-sidebar-collapsed', collapsed);
    toggle.setAttribute('aria-label', collapsed ? '打开侧边栏' : '收起侧边栏');
    if (official) {
      d.querySelector('.test_sidebarCol').toggleAttribute('inert', collapsed);
      d.querySelector('[data-shell-leading]')?.toggleAttribute('inert', !collapsed);
    }
  };
  toggle.addEventListener('click', upstreamToggle);
  nativeOpener?.addEventListener('click', upstreamToggle);
  if (official) d.querySelector('.test_sidebarCol').setAttribute('inert', '');
  w.eval(script);
  async function drain() {
    for (let i = 0; i < 12; i++) {
      await Promise.resolve();
      const batch = frames; frames = [];
      if (!batch.length) return;
      batch.forEach(fn => fn(0));
    }
    assert.fail('observer did not settle');
  }
  t.after(() => { frames = []; w.close(); });
  return { w, d, frame, toggle, nativeOpener, drain, clicks: () => clicks };
}

test('the original opener is visible, not inert while closed, and routes once upstream', async t => {
  const h = fixture(t);
  await h.drain();
  const parent = h.nativeOpener.parentElement;
  assert.equal(h.w.getComputedStyle(h.nativeOpener).visibility, 'visible');
  assert.equal(h.nativeOpener.closest('[inert]'), null);
  h.nativeOpener.click(); await h.drain();
  assert.equal(h.clicks(), 1);
  assert.equal(h.w.__dshApp.sidebarOpen(), true);
  assert.equal(h.nativeOpener.parentElement, parent, 'React owns the original portal');
  assert.equal(parent.hasAttribute('inert'), true, 'official open drawer disables underlying opener');
  h.toggle.click(); await h.drain();
  assert.equal(h.clicks(), 2);
  assert.equal(h.w.__dshApp.sidebarOpen(), false);
  assert.equal(parent.hasAttribute('inert'), false);
  assert.equal(h.d.querySelector('[data-dsh-app-sidebar-control]'), null);
});

test('the original seat uses local coordinates, not doubled system-safe offsets', t => {
  const h = fixture(t);
  const style = h.w.getComputedStyle(h.nativeOpener.parentElement);
  assert.equal(style.top, '20px');
  assert.equal(style.left, '12px');
  assert.equal(h.w.getComputedStyle(h.frame).getPropertyValue('--dsh-frame-leading-clearance').trim(), '48px');
});

test('custom drawer keeps an existing official portal and intercepts only its drawer route', async t => {
  const h = fixture(t, { official: false });
  await h.drain();
  const count = h.clicks(), parent = h.nativeOpener.parentElement;
  h.nativeOpener.click(); await h.drain();
  assert.equal(h.w.__dshApp.sidebarOpen(), true);
  assert.equal(h.clicks(), count, 'no second native column toggle');
  h.toggle.click(); await h.drain();
  assert.equal(h.w.__dshApp.sidebarOpen(), false);
  assert.equal(h.nativeOpener.parentElement, parent);
});

test('landscape without an official leading seat has one same-style opener', async t => {
  const h = fixture(t, { official: false, leading: false });
  await h.drain();
  const opener = h.d.querySelector('[data-dsh-app-sidebar-control]');
  assert(opener);
  assert.equal(opener.parentElement, h.d.body, 'no insertion into React managed children');
  assert.equal(opener.className, h.toggle.className);
  assert.equal(opener.querySelector('svg').outerHTML, h.toggle.querySelector('svg').outerHTML);
  assert.equal(opener.getAttribute('aria-label'), '打开侧边栏');
  opener.click(); await h.drain();
  assert.equal(h.w.__dshApp.sidebarOpen(), true);
  assert.equal(opener.hidden, true);
  h.toggle.click(); await h.drain();
  assert.equal(h.w.__dshApp.sidebarOpen(), false);
  assert.equal(opener.hidden, false);
  h.d.documentElement.lang = 'en';
  h.w.dispatchEvent(new h.w.Event('resize')); await h.drain();
  assert.equal(opener.getAttribute('aria-label'), 'Open sidebar');
  h.d.documentElement.setAttribute('data-dsh-app-layout', 'desktop'); await h.drain();
  assert.equal(h.d.querySelector('[data-dsh-app-sidebar-control]'), null);
});

test('frame replacement and returning to an official seat retire only the fallback', async t => {
  const h = fixture(t, { official: false, leading: false });
  await h.drain();
  const fallback = h.d.querySelector('[data-dsh-app-sidebar-control]');
  const leading = h.d.createElement('div');
  leading.setAttribute('data-shell-leading', '');
  leading.innerHTML = '<button data-sidebar-opener>Official</button>';
  h.frame.appendChild(leading); await h.drain();
  assert.equal(fallback.isConnected, false);
  assert.equal(leading.parentElement, h.frame);
  h.frame.remove(); await h.drain();
  assert.equal(h.d.querySelector('[data-dsh-app-sidebar-control]'), null);
});

test('the drawer does not reserve the old whale footer', () => {
  assert.doesNotMatch(css, /padding-bottom:\s*calc\(var\(--dsh-app-safe-bottom, 0px\) \+ (?:48px|var\(--dsh-app-control-height)/);
  assert.match(css, /padding-bottom: var\(--dsh-app-inset-bottom, 0px\)/);
});

test('blank and active headers reserve the navigation lane outside the scrollport', () => {
  const leading = css.match(/\[data-conversation-header-leading\]\s*\{([^}]*)\}/);
  assert(leading);
  assert.match(leading[1], /min-width:\s*28px\s*!important/);
  const row = css.match(/\[data-slot="conversation\.header"\] \[class\*="_titleRow"\]\s*\{([^}]*)\}/);
  assert(row, 'both the direct empty row and Session row must match');
  assert.match(row[1], /min-height:\s*48px\s*!important/);
  assert.match(row[1], /padding-inline-start:\s*0\s*!important/);
});

test('the official right-panel control keeps its own right-aligned corner', () => {
  const corner = css.match(/\[data-conversation-header-corner\]\s*\{([^}]*)\}/);
  assert(corner);
  assert.match(corner[1], /margin-inline-start:\s*auto\s*!important/);
  assert.doesNotMatch(corner[1], /margin:\s*0/, 'must not erase the blank header auto margin');
});
