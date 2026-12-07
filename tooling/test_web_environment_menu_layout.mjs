// Environment-panel workspace menu placement (phone drawer layout).
// The workspace row lives in a floating session panel, outside the sidebar,
// header and composer. Its body portal must still be placed by the app; left
// to the browser there it lands in the page corner (the reported symptom).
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

function fixture(t, { inEnvironment = true } = {}) {
  const row = inEnvironment
    ? '<section data-slot="conversation.session.panel.environment">'
      + '<div data-slot="conversation.session.panel.environment.row" data-rect="24,900,900,56">'
      + '<span id="anchor" data-rect="802,948,0,0" style="position:absolute;left:802px;top:948px;anchor-name:--dsh-menu-trigger-env"></span>'
      + '<button id="trigger" data-context-menu-trigger aria-haspopup="menu" aria-expanded="true" data-rect="802,900,44,48">···</button>'
      + '</div></section>'
    : '<section data-slot="conversation.session.somewhere">'
      + '<div data-rect="24,900,900,56">'
      + '<span id="anchor" data-rect="802,948,0,0" style="position:absolute;left:802px;top:948px;anchor-name:--dsh-menu-trigger-env"></span>'
      + '<button id="trigger" data-context-menu-trigger aria-haspopup="menu" aria-expanded="true" data-rect="802,900,44,48">···</button>'
      + '</div></section>';
  const dom = new JSDOM(`<!doctype html><html data-dsh-app-lite data-dsh-app-layout="drawer"><body>
    <div data-slot="root"><div class="test_frame"><div class="test_sidebarCol"><aside data-slot="sidebar"></aside></div></div></div>
    <div class="test_panel">${row}</div>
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
  // A phone viewport, so the row below the fold is inside the placed range.
  Object.defineProperty(w, 'innerWidth', { value: 1272, configurable: true });
  Object.defineProperty(w, 'innerHeight', { value: 2800, configurable: true });
  w.PointerEvent = w.MouseEvent;
  // jsdom has no layout: honour explicit data-rect, otherwise report nothing.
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

function placement(w, menu) {
  const r = menu.getBoundingClientRect();
  return { marked: menu.hasAttribute('data-dsh-app-anchor-popup'), left: r.left, top: r.top,
    right: r.right, bottom: r.bottom };
}

test('the environment workspace menu is placed by the app, next to its row', (t) => {
  const h = fixture(t);
  const value = placement(h.w, h.menu);
  assert.equal(value.marked, true, 'menu portal must be claimed by the app');
  assert.ok(Number.isFinite(value.left) && Number.isFinite(value.top), `menu must get viewport coordinates: ${JSON.stringify(value)}`);
  // The reported failure left the portal at its flow position in the corner.
  assert.ok(value.top < 1200, `menu must not fall to the page bottom: ${value.top}`);
  assert.ok(Math.abs(value.top - 812) <= 6, `menu must open by its trigger row: ${value.top}`);
  assert.ok(value.left >= 600 && value.left + 160 <= h.w.innerWidth - 8, `menu must stay by its trigger column: ${value.left}`);
});

test('a menu outside the claimed regions is still left to the webpage', (t) => {
  const h = fixture(t, { inEnvironment: false });
  assert.equal(placement(h.w, h.menu).marked, false);
  assert.equal(placement(h.w, h.menu).top, 1600);
});
