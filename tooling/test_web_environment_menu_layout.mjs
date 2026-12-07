// Phone drawer: body portals anchored in official content are placed by the app.
// A fixed region list kept missing panels (environment row, hero workspace chip,
// file deliverables), so their menus fell to the page corner. Any official
// data-slot region must be covered; content without a slot stays upstream.
// jsdom has no layout: geometry is explicit fixture data, not a WebView test.
// NODE_PATH=<prefix>/node_modules node --test tooling/test_web_environment_menu_layout.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
const phone = readFileSync(new URL('../app/assets/web/dsh_web_phone.js', import.meta.url), 'utf8');

function rect(stub) {
  return { x: stub.left, y: stub.top, left: stub.left, top: stub.top,
    right: stub.left + stub.width, bottom: stub.top + stub.height,
    width: stub.width, height: stub.height, toJSON() { return this; } };
}

function fixture(t, { slot = 'conversation.session.panel.environment.row' } = {}) {
  const host = slot
    ? `<section data-slot="${slot}"><div data-rect="24,900,900,56">`
    : '<div class="third_party_panel" data-rect="24,900,900,56">';
  const close = slot ? '</div></section>' : '</div>';
  const dom = new JSDOM(`<!doctype html><html data-dsh-app-lite data-dsh-app-layout="drawer"><body>
    <div data-slot="root"><div class="test_frame"><div class="test_sidebarCol"><aside data-slot="sidebar"></aside></div></div></div>
    <div class="test_panel">${host}
      <span id="anchor" data-rect="802,948,0,0" style="position:absolute;left:802px;top:948px;anchor-name:--dsh-menu-trigger-env"></span>
      <button id="trigger" data-context-menu-trigger aria-haspopup="menu" aria-expanded="true" data-rect="802,900,44,48">···</button>
    ${close}</div>
    <div id="menu" role="menu" data-context-menu data-anchor-side="top" data-anchor-align="start"
         style="position-anchor:--dsh-menu-trigger-env" data-rect="520,1600,160,84">
      <button role="menuitem">在文件夹显示</button>
      <button role="menuitem">复制文件夹路径</button>
    </div>
  </body></html>`, { url: 'https://fixture.invalid', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const w = dom.window, d = w.document;
  w.matchMedia = () => ({ addEventListener() {} });
  // Frames are drained explicitly: the app schedules placement on rAF, and a
  // callback must never run against a closed window.
  let frames = [];
  w.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  w.CSS = { escape: v => String(v) };
  w.PointerEvent = w.MouseEvent;
  // A phone viewport, so the row below the fold is inside the placed range.
  Object.defineProperty(w, 'innerWidth', { value: 1272, configurable: true });
  Object.defineProperty(w, 'innerHeight', { value: 2800, configurable: true });
  // Portals flow at their mount point and the shipped stylesheet offsets them
  // by the two variables. Model that: rect = flow point + applied variable.
  w.Element.prototype.getBoundingClientRect = function () {
    const value = (this.getAttribute && this.getAttribute('data-rect')) || '';
    const parts = value.split(',').map(Number);
    if (parts.length !== 4) return rect({ left: 0, top: 0, width: 0, height: 0 });
    const offset = (name, fallback) => {
      const applied = parseFloat(this.style.getPropertyValue(name));
      return fallback + (Number.isFinite(applied) ? applied : 0);
    };
    if (this.id === 'menu') {
      return rect({ left: offset('--dsh-app-account-menu-left', parts[0]),
        top: offset('--dsh-app-account-menu-top', parts[1]), width: parts[2], height: parts[3] });
    }
    return rect({ left: parts[0], top: parts[1], width: parts[2], height: parts[3] });
  };
  w.eval(phone);
  for (let round = 0; round < 4 && frames.length; round += 1) {
    const batch = frames;
    frames = [];
    batch.forEach((fn) => fn(0));
  }
  t.after(() => { frames = []; });
  return { w, d, menu: d.getElementById('menu'), anchor: d.getElementById('anchor'), trigger: d.getElementById('trigger') };
}

function placement(menu) {
  const r = menu.getBoundingClientRect();
  return { marked: menu.hasAttribute('data-dsh-app-anchor-popup'), left: r.left, top: r.top,
    right: r.right, bottom: r.bottom };
}

for (const slot of [
  'conversation.session.panel.environment.row',
  'conversation.hero.workspace',
  'conversation.session.panel.section.actions',
  'deliverables.file.actions',
  'connectors.actions',
]) {
  test(`an official region menu is placed by its row: ${slot}`, (t) => {
    const h = fixture(t, { slot });
    const value = placement(h.menu);
    assert.equal(value.marked, true, 'menu portal must be claimed by the app');
    assert.ok(Math.abs(value.top - 812) <= 6, `menu must open by its trigger row: ${value.top}`);
    assert.ok(value.left >= 600 && value.left + 160 <= h.w.innerWidth - 8, `menu must stay by its trigger column: ${value.left}`);
  });
}

test('a menu whose anchor is not in official content is still left to the webpage', (t) => {
  const h = fixture(t, { slot: null });
  assert.equal(placement(h.menu).marked, false);
  assert.equal(placement(h.menu).top, 1600);
});
