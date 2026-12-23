// Regression for rc2's document portal wrapper around DSH overlays.
// DSH 0.4.0-alpha.1 mounts dialogs as
//   body > div[data-document-portal] > div.<hash>_overlay > div.<hash>_panel
// instead of body > div.<hash>_overlay, so dsh_web_phone.css must match both.
// jsdom does not evaluate @media: rules (including CSSMediaRule contents) are
// collected from the CSSOM by selector matching only, then checked for the
// declarations the phone layout relies on.
// NODE_PATH=<jsdom>/node_modules node --test tooling/test_web_portal_overlay.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const { JSDOM } = createRequire(import.meta.url)('jsdom');
const css = readFileSync(new URL('../app/assets/web/dsh_web_phone.css', import.meta.url), 'utf8');

// Collect the rules of the phone stylesheet, descending into @media blocks.
// Parsed from the source text: cssstyle (jsdom) drops !important on
// shorthand values that contain var(), which the real browser keeps.
const rules = (() => {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const parseDeclarations = (block) => {
    const style = {}, important = new Set();
    for (const decl of block.split(';')) {
      const at = decl.indexOf(':');
      if (at < 0) continue;
      const prop = decl.slice(0, at).trim().toLowerCase();
      let value = decl.slice(at + 1).trim();
      const isImportant = /!important\s*$/i.test(value);
      value = value.replace(/!important\s*$/i, '').trim();
      if (/^0(px)?$/.test(value)) value = '0';
      if (prop) style[prop] = value;
      if (isImportant) important.add(prop);
    }
    return { style, important };
  };
  // Brace-matched walk: @media blocks nest, style rules do not.
  const walk = (text, media) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      const prelude = text.slice(i, open).trim().replace(/^\s+/, '');
      let depth = 1, j = open + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}') depth--;
        j++;
      }
      const block = text.slice(open + 1, j - 1);
      if (/^@media\b/i.test(prelude)) walk(block, [...media, prelude.replace(/^@media\s*/i, '')]);
      else if (!prelude.startsWith('@')) {
        const { style, important } = parseDeclarations(block);
        for (const selector of prelude.split(/,(?![^(]*\))/).map(s => s.trim()).filter(Boolean)) {
          out.push({ media, selector, style, important });
        }
      }
      i = j;
    }
  };
  walk(src, []);
  return out;
})();

const matches = (rule, el) => { try { return el.matches(rule.selector); } catch { return false; } };

// Every declaration (in source order) whose selector matches el.
function matched(el, rules, predicate) {
  const result = {};
  for (const rule of rules) {
    if (predicate && !predicate(rule)) continue;
    let hit = false;
    try { hit = el.matches(rule.selector); } catch { hit = false; }
    if (!hit) continue;
    for (const [prop, value] of Object.entries(rule.style)) {
      result[prop] = value;
      result[`${prop}!`] = rule.important.has(prop);
    }
  }
  return result;
}

const LITE_SETTINGS_PANEL = `<div class="x1_panel" role="dialog" data-shortcut-modal="settings">
  <nav class="x1_nav"><div class="x1_navList"><button class="x1_navCell">通用设置</button></div></nav>
  <div class="x1_content"><div class="x1_header"><button>打开配置文件</button><button>关闭</button></div>
  <div data-slot="settings.section"><div class="x1_section">row</div></div></div></div>`;
const LITE_SETTINGS_OVERLAY = `<div class="x1_overlay" role="presentation"><div class="x1_mask"></div>${LITE_SETTINGS_PANEL}</div>`;
const PLAIN_OVERLAY = `<div class="x2_overlay" role="presentation"><div class="x2_mask"></div><div class="x2_panel" role="dialog">dialog</div></div>`;

function setup(t, { portal = true, lite = true } = {}) {
  const body = portal ? `<div data-document-portal>${LITE_SETTINGS_OVERLAY}${PLAIN_OVERLAY}</div>` : `${LITE_SETTINGS_OVERLAY}${PLAIN_OVERLAY}`;
  const dom = new JSDOM(`<!doctype html><html data-dsh-app-layout="drawer" ${lite ? 'data-dsh-app-lite' : ''}><body>${body}</body></html>`, { url: 'https://fixture.invalid' });
  t.after(() => dom.window.close());
  const d = dom.window.document;
  return {
    d, rules,
    settingsOverlay: d.querySelector('.x1_overlay'),
    settingsMask: d.querySelector('.x1_mask'),
    settingsPanel: d.querySelector('[data-shortcut-modal="settings"]'),
    plainOverlay: d.querySelector('.x2_overlay'),
    plainPanel: d.querySelector('.x2_panel'),
    media: (r, ...parts) => parts.every(p => r.media.some(m => m.includes(p))),
    fromPortal: (r) => r.selector.includes('[data-document-portal]'),
  };
}

test('rc2 portal: lite settings overlay clears status bar and hides mask', (t) => {
  const ctx = setup(t, { portal: true, lite: true });
  const overlay = matched(ctx.settingsOverlay, rules, r => ctx.media(r, '760px'));
  assert.equal(overlay['position'], 'fixed', `portal settings overlay must be fixed: ${JSON.stringify(overlay)}`);
  assert.equal(overlay['position!'], true);
  assert.equal(overlay['top'], '0', 'portal settings overlay top must be 0');
  assert.equal(overlay['top!'], true);
  assert.equal(overlay['bottom'], '0');
  const pad = overlay['padding'] || '';
  assert.match(pad, /var\(--dsh-app-safe-top/, 'portal settings overlay must pad safe-top');
  assert.match(pad, /var\(--dsh-app-safe-bottom/, 'portal settings overlay must pad safe-bottom');
  assert.equal(overlay['padding!'], true, 'safe-area padding must stay !important');
  // The portal-scoped rules themselves must exist (not only an older broad rule).
  const portalHits = rules.filter(r => ctx.fromPortal(r) && matches(r, ctx.settingsOverlay));
  const safeHits = portalHits.filter(r => (r.style.padding || '').includes('--dsh-app-safe-top'));
  assert.ok(safeHits.length > 0, 'portal selector must carry safe-top padding');
  assert.ok(safeHits.every(r => r.important.has('padding')), 'portal safe-area padding must stay !important');
  assert.ok(safeHits.every(r => ctx.media(r, '760px', '600px')), 'portal safe-area rule sits in the phone/short media query');
  assert.ok(portalHits.some(r => r.style.position === 'fixed' && r.important.has('position')), 'portal selector must carry position: fixed !important');
  assert.ok(portalHits.some(r => r.style.top === '0' && r.important.has('top')), 'portal selector must carry top: 0 !important');
  const mask = matched(ctx.settingsMask, rules, ctx.fromPortal);
  assert.equal(mask['display'], 'none', 'portal settings mask must be hidden');
  assert.equal(mask['display!'], true, 'mask display: none must stay !important');
  assert.ok(rules.some(r => ctx.fromPortal(r) && r.selector.includes('[class*="_mask"]') && ctx.media(r, '760px') && r.style.display === 'none' && r.important.has('display')), 'portal settings mask rule must exist in the phone media query');
  const panel = matched(ctx.settingsPanel, rules, r => ctx.media(r, '760px'));
  assert.equal(panel['display'], 'grid');
  assert.match(panel['grid-template'] || '', /lite-title lite-actions/);
  assert.equal(panel['height'], '100%');
  const drawerSettings = rules.filter(r => ctx.fromPortal(r) && matches(r, ctx.settingsOverlay) && r.selector.includes(':has([data-slot="settings.section"])'));
  assert.ok(drawerSettings.some(r => r.style.top === '0' && r.important.has('top') && (ctx.media(r, '600px') || ctx.media(r, '760px'))), 'drawer full-screen sheet portal selector must exist with top: 0');
});

test('rc2 portal: plain overlay keeps app insets and auto height', (t) => {
  const ctx = setup(t, { portal: true, lite: true });
  const hits = rules.filter(r => ctx.fromPortal(r) && matches(r, ctx.plainOverlay) && r.media.length === 0);
  assert.ok(hits.length > 0, 'portal wrapper rule must match a plain overlay');
  const style = matched(ctx.plainOverlay, rules, r => ctx.fromPortal(r) && r.media.length === 0);
  assert.equal(style['top'], 'var(--dsh-app-inset-top, 0px)');
  assert.equal(style['bottom'], 'var(--dsh-app-inset-bottom, 0px)');
  assert.equal(style['height'], 'auto');
  assert.equal(style['top!'], true, 'inset rules stay !important');
  assert.equal(style['height!'], true);
  const panel = matched(ctx.plainPanel, rules, r => ctx.media(r, '760px'));
  assert.equal(panel['max-width'], 'calc(100vw - 24px)');
  assert.ok(rules.some(r => ctx.fromPortal(r) && r.selector.includes('[class*="_panel"]:not(:has(> nav))') && ctx.media(r, '760px')), 'dialog panel portal selector must exist');
});

test('legacy direct body > overlay still matches (compat)', (t) => {
  const ctx = setup(t, { portal: false, lite: true });
  assert.equal(ctx.settingsOverlay.parentElement, ctx.d.body);
  const overlay = matched(ctx.settingsOverlay, rules, r => ctx.media(r, '760px'));
  assert.equal(overlay['position'], 'fixed');
  assert.equal(overlay['top'], '0');
  assert.match(overlay['padding'] || '', /var\(--dsh-app-safe-top/);
  assert.equal(overlay['padding!'], true);
  const mask = matched(ctx.settingsMask, rules);
  assert.equal(mask['display'], 'none');
  const plain = matched(ctx.plainOverlay, rules, r => r.media.length === 0);
  assert.equal(plain['top'], 'var(--dsh-app-inset-top, 0px)');
  assert.equal(plain['height'], 'auto');
});
