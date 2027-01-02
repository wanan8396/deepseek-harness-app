// Phone right-panel close behavior, with synthetic official DOM attributes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
const script = readFileSync(new URL('../app/assets/web/dsh_web_phone.js', import.meta.url), 'utf8');

function fixture(t, { tabs = ['guide', 'file'], active = 'file', layout = 'drawer' } = {}) {
  const tabMarkup = tabs.map(id => {
    const guide = id === 'guide';
    return `<div role="tab" data-dockkit-tab="${id}" aria-selected="${id === active}">
      <span data-dockkit-tab-title><span data-sidebar-right-tab="${id}">${guide
        ? '<svg class="geFEbW_titleIcon"></svg>开始'
        : `${id}.ts`}</span></span>
      <button data-dockkit-tab-close="${id}" aria-label="关闭">×</button>
    </div>`;
  }).join('');
  const dom = new JSDOM(`<!doctype html><html lang="zh" data-dsh-app-lite data-dsh-app-layout="${layout}"><head></head><body>
    <div data-sidebar-right-session="fixture" data-sidebar-right-open data-sidebar-right-panel="fullscreen">
      <div data-dockkit-pane="pane1">${tabMarkup}
        <div data-sidebar-right-guide>开始</div>
      </div>
      <button data-sidebar-right-toggle aria-label="收起右侧边栏">收起</button>
    </div>
    <div data-dockkit-tab-menu><button data-dockkit-menu-close>关闭</button></div>
  </body></html>`, { url: 'https://fixture.invalid/', runScripts: 'outside-only' });
  const w = dom.window, d = w.document;
  const timers = new Set();
  const nativeSetTimeout = w.setTimeout.bind(w);
  const nativeClearTimeout = w.clearTimeout.bind(w);
  w.setTimeout = (fn, delay, ...args) => {
    const id = nativeSetTimeout(() => {
      timers.delete(id);
      fn(...args);
    }, delay);
    timers.add(id);
    return id;
  };
  w.clearTimeout = id => {
    timers.delete(id);
    nativeClearTimeout(id);
  };
  w.matchMedia = () => ({ addEventListener() {}, matches: false });
  w.requestAnimationFrame = fn => w.setTimeout(() => fn(0), 0);
  w.cancelAnimationFrame = id => w.clearTimeout(id);
  w.HTMLElement.prototype.scrollIntoView = () => {};
  const panel = d.querySelector('[data-sidebar-right-session]');
  let toggleClicks = 0;
  panel.querySelector('[data-sidebar-right-toggle]').addEventListener('click', () => {
    toggleClicks++;
    panel.removeAttribute('data-sidebar-right-open');
  });
  function closeTab(id) {
    const tab = d.querySelector(`[data-dockkit-tab="${id}"]`);
    if (!tab) return;
    const wasActive = tab.getAttribute('aria-selected') === 'true';
    tab.remove();
    d.querySelector(`[data-sidebar-right-tab="${id}"]`)?.remove();
    if (wasActive) {
      const next = d.querySelector('[data-dockkit-tab]');
      next?.setAttribute('aria-selected', 'true');
    }
  }
  d.querySelectorAll('[data-dockkit-tab-close]').forEach(button => {
    button.addEventListener('click', () => closeTab(button.getAttribute('data-dockkit-tab-close')));
  });
  let contextTab = null;
  d.querySelectorAll('[data-dockkit-tab]').forEach(tab => {
    tab.addEventListener('contextmenu', () => { contextTab = tab.getAttribute('data-dockkit-tab'); });
  });
  d.querySelector('[data-dockkit-menu-close]').addEventListener('click', () => {
    if (contextTab) closeTab(contextTab);
    contextTab = null;
  });
  w.eval(script);
  t.after(() => {
    for (const id of timers) nativeClearTimeout(id);
    timers.clear();
    w.close();
  });
  return {
    w, d, panel, closeTab,
    toggleClicks: () => toggleClicks,
    clickClose: id => d.querySelector(`[data-dockkit-tab-close="${id}"]`).click(),
  };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 80));

test('closing the active file tab returns to the conversation by collapsing the guide-only panel', async t => {
  const h = fixture(t);
  h.clickClose('file');
  await settle();
  assert.equal(h.toggleClicks(), 1);
  assert.equal(h.panel.hasAttribute('data-sidebar-right-open'), false);
});

test('closing a file while another content tab remains keeps the right panel open', async t => {
  const h = fixture(t, { tabs: ['guide', 'file', 'second'], active: 'file' });
  h.clickClose('file');
  await settle();
  assert.equal(h.toggleClicks(), 0);
  assert.equal(h.panel.hasAttribute('data-sidebar-right-open'), true);
  assert.equal(h.d.querySelectorAll('[data-dockkit-tab]').length, 2);
});

test('closing the guide tab does not mistake it for a content file', async t => {
  const h = fixture(t, { tabs: ['guide', 'file'], active: 'guide' });
  h.clickClose('guide');
  await settle();
  assert.equal(h.toggleClicks(), 0);
  assert.equal(h.panel.hasAttribute('data-sidebar-right-open'), true);
});

test('desktop layout and non-active tab closes are not changed', async t => {
  const desktop = fixture(t, { layout: 'desktop' });
  desktop.clickClose('file');
  await settle();
  assert.equal(desktop.toggleClicks(), 0);
  assert.equal(desktop.panel.hasAttribute('data-sidebar-right-open'), true);

  const inactive = fixture(t, { active: 'guide' });
  inactive.clickClose('file');
  await settle();
  assert.equal(inactive.toggleClicks(), 0);
  assert.equal(inactive.panel.hasAttribute('data-sidebar-right-open'), true);
});

test('closing the active file from the tab context menu also returns to the conversation', async t => {
  const h = fixture(t);
  const file = h.d.querySelector('[data-dockkit-tab="file"]');
  file.dispatchEvent(new h.w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  h.d.querySelector('[data-dockkit-menu-close]').click();
  await settle();
  assert.equal(h.toggleClicks(), 1);
  assert.equal(h.panel.hasAttribute('data-sidebar-right-open'), false);
});
