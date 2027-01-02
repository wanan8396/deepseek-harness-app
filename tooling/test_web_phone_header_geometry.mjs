// Offline browser geometry regression; never navigates to a live App or URL.
// DSH_HEADER_CHROME must name an isolated Chromium executable (CI has Chrome).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { headerFixture } from './web_phone_header_fixture.mjs';

const output = path.resolve(process.env.DSH_HEADER_OUTPUT || '.harness-tmp-phone-header');
fs.mkdirSync(output, { recursive: true });
const chrome = process.env.DSH_HEADER_CHROME;
assert(chrome, 'Set DSH_HEADER_CHROME to a dedicated Chromium executable');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-header-offline-'));
const args = JSON.parse(process.env.DSH_HEADER_CHROME_ARGS || '[]');
const browser = spawn(chrome, [...args, '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-extensions',
  '--remote-debugging-pipe', `--user-data-dir=${profile}`, 'about:blank'],
{ stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
const errors = [];
browser.stderr.on('data', data => errors.push(data.toString()));
const pending = new Map();
const events = new Map();
let nextId = 0, buffer = '', sessionId;
const commandTimeoutMs = Number(process.env.DSH_HEADER_CDP_TIMEOUT_MS || 30000);
const command = (method, params = {}, session = sessionId) => new Promise((resolve, reject) => {
  const id = ++nextId;
  const timer = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}\n${errors.join('')}`)); }, commandTimeoutMs);
  pending.set(id, { resolve, reject, timer });
  browser.stdio[3].write(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }) + '\0');
});
browser.stdio[4].on('data', data => {
  buffer += data.toString();
  let end;
  while ((end = buffer.indexOf('\0')) >= 0) {
    const json = buffer.slice(0, end); buffer = buffer.slice(end + 1);
    if (!json) continue;
    const message = JSON.parse(json);
    if (message.method && message.sessionId === sessionId) events.get(message.method)?.(message.params);
    const item = pending.get(message.id);
    if (!item) continue;
    pending.delete(message.id); clearTimeout(item.timer);
    message.error ? item.reject(Error(message.error.message)) : item.resolve(message.result);
  }
});
browser.on('error', error => { for (const item of pending.values()) { clearTimeout(item.timer); item.reject(error); } pending.clear(); });
browser.on('exit', (code, signal) => {
  for (const item of pending.values()) {
    clearTimeout(item.timer);
    item.reject(Error(`Chrome exited (${code ?? signal})\n${errors.join('')}`));
  }
  pending.clear();
});
const evaluate = async expression => {
  const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description || result.exceptionDetails?.text);
  return result.result.value;
};
const paint = () => evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
const once = method => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { events.delete(method); reject(Error(`Event timeout: ${method}`)); }, 15000);
  events.set(method, value => { clearTimeout(timer); events.delete(method); resolve(value); });
});
const css = fs.readFileSync(new URL('../app/assets/web/dsh_web_phone.css', import.meta.url), 'utf8');
const beforeIndex = process.argv.indexOf('--before-css');
const beforeCss = beforeIndex >= 0 ? fs.readFileSync(process.argv[beforeIndex + 1], 'utf8') : undefined;
const measurements = [];
async function setPage(options, style = css) {
  // setDocumentContent alone preserves Window globals and event handlers.
  // Start a new document so the injection's idempotence guard and fallback
  // button cannot accidentally retain the preceding fixture's state.
  const loaded = once('Page.loadEventFired');
  await command('Page.navigate', { url: 'about:blank' });
  await loaded;
  await command('Emulation.setDeviceMetricsOverride', { width: options.width, height: options.height, deviceScaleFactor: 1, mobile: true });
  const { frameTree } = await command('Page.getFrameTree');
  const html = headerFixture({ ...options, css: style });
  await command('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
  await paint();
}
async function measure() {
  return evaluate(`(()=>{const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2}};const left=document.querySelector('[data-shell-leading] [data-sidebar-opener],body>[data-dsh-app-sidebar-control]'),right=document.querySelector('[data-sidebar-right-expand]'),row=document.querySelector('[data-slot="conversation.header"] [class*="_titleRow"]');return {left:rect(left),right:rect(right),row:rect(row),title:rect(document.querySelector('[class*="_crumbCurrent"]')),navCount:document.querySelectorAll('[data-sidebar-opener]').length,rightCount:document.querySelectorAll('[data-sidebar-right-expand]').length,documentWidth:document.documentElement.scrollWidth,scrollWidth:row.scrollWidth,clientWidth:row.clientWidth,cornerMargin:right?getComputedStyle(right.closest('[data-conversation-header-corner]')).marginInlineStart:null,clicks:fixtureClicks}})()`);
}
async function screenshot(name) {
  const shot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(output, `${name}.png`), Buffer.from(shot.data, 'base64'));
}
try {
  const version = await command('Browser.getVersion', {}, undefined);
  const target = await command('Target.createTarget', { url: 'about:blank' }, undefined);
  sessionId = (await command('Target.attachToTarget', { targetId: target.targetId, flatten: true }, undefined)).sessionId;
  await command('Page.enable');
  // Explicit negative control: the preceding APK's CSS must reproduce both
  // reported defects, or this fixture is not a valid regression for them.
  if (beforeCss) {
    await setPage({ mode: 'active', width: 424, height: 933 }, beforeCss);
    const active = await measure();
    assert(Math.abs(active.left.cy - active.row.cy) >= 8, 'Old CSS must reproduce the vertical offset');
    await screenshot('before-active');
    await setPage({ mode: 'blank', width: 424, height: 933 }, beforeCss);
    const blank = await measure();
    assert(blank.right.cx < 160, 'Old CSS must reproduce the right-panel button crowded on the left');
    await screenshot('before-blank');
    measurements.push({ negativeControl: { active, blank } });
  }
  for (const width of [320, 363, 390, 424, 767, 812, 960]) {
    for (const mode of ['empty', 'blank', 'active', 'long']) {
      for (const dark of [false, true]) {
        const official = width < 768;
        const options = { width, height: official ? 933 : 424, mode, dark, official, safeTop: official ? 48 : 24, safeLeft: official ? 0 : 28 };
        await setPage(options);
        const m = await measure();
        const label = `${width}-${mode}-${dark ? 'dark' : 'light'}`;
        assert.equal(m.navCount, 1, `${label}: exactly one left navigation opener`);
        assert.equal(m.rightCount, mode === 'empty' ? 0 : 1, `${label}: keep the distinct official right-panel control`);
        assert(Math.abs(m.left.cy - m.row.cy) <= 0.5, `${label}: navigation and title row must share a centre: ${JSON.stringify(m)}`);
        if (m.title) assert(Math.abs(m.left.cy - m.title.cy) <= 0.5, `${label}: title baseline box stays centred with navigation`);
        assert(m.row.left >= m.left.right + 7.5, `${label}: scrolling contents must clear the navigation lane`);
        assert(m.documentWidth <= width, `${label}: header must not widen the document`);
        if (m.right) {
          assert(Math.abs(m.right.cy - m.left.cy) <= 0.5, `${label}: left and right buttons must align`);
          if (mode !== 'long' && m.scrollWidth <= m.clientWidth + 1) {
            assert(Math.abs(m.right.right - (width - 12)) <= 0.5, `${label}: right panel stays at the right edge: ${JSON.stringify(m)}`);
          }
        }
        if (mode === 'long') {
          await evaluate(`document.querySelector('[class*="_titleRow"]').scrollLeft=10000`);
          await paint();
          const scrolled = await measure();
          assert(Math.abs(scrolled.left.cx - m.left.cx) <= 0.5, `${label}: title scrolling does not move navigation`);
          assert(scrolled.row.left >= scrolled.left.right + 7.5, `${label}: scrolling retains the separate lane`);
          assert(scrolled.right.left >= scrolled.row.left - 0.5, `${label}: right panel remains inside the visible scrollport`);
          assert(scrolled.right.right <= width - 11.5, `${label}: right panel is reachable by scrolling`);
        }
        if (width === 424 && !dark && ['blank', 'active', 'empty'].includes(mode)) await screenshot(`after-${mode}`);
        measurements.push({ ...options, ...m });
      }
    }
  }
  // Blank -> active -> blank is a CSS/layout change within one mounted frame.
  await setPage({ mode: 'active', width: 424, height: 933 });
  for (const mode of ['blank', 'active', 'empty', 'blank', 'active']) {
    const html = headerFixture({ mode, css });
    await evaluate(`(()=>{const next=new DOMParser().parseFromString(${JSON.stringify(html)},'text/html');document.querySelector('[data-slot="conversation.header"]>header').replaceWith(next.querySelector('[data-slot="conversation.header"]>header'));document.querySelector('[data-phase]').setAttribute('data-phase',${JSON.stringify(mode === 'active' ? 'active' : 'hero')})})()`);
    await paint();
    const m = await measure();
    assert.equal(m.navCount, 1, `${mode}: changing Session state keeps the original single navigation opener`);
    assert(Math.abs(m.left.cy - m.row.cy) <= 0.5, `${mode}: changing Session state preserves alignment`);
    if (m.right) assert(Math.abs(m.right.right - 412) <= 0.5, `${mode}: changing Session state preserves the right edge`);
  }
  await evaluate(`document.querySelector('[data-sidebar-right-expand]').click()`);
  assert.equal((await measure()).clicks.right, 1, 'The official right-panel control stays actionable');
  await evaluate(`document.querySelector('[data-shell-leading] [data-sidebar-opener]').click()`);
  assert.equal(await evaluate('window.__dshApp.sidebarOpen()'), true);
  await evaluate(`document.querySelector('[data-sidebar-toggle]').click()`);
  assert.equal(await evaluate('window.__dshApp.sidebarOpen()'), false);
  assert.equal((await measure()).clicks.left, 2, 'One upstream toggle per tap');
  fs.writeFileSync(path.join(output, 'geometry.json'), JSON.stringify({ browser: version.product, cases: 56, stateTransitions: 5, buttonRouting: true, measurements }, null, 2) + '\n');
  console.log(`PHONE_HEADER_GEOMETRY_OK: 56 cases; ${version.product}; ${output}`);
} finally {
  fs.writeFileSync(path.join(output, 'browser.log'), errors.join(''));
  try { await command('Browser.close', {}, undefined); } catch { browser.kill('SIGTERM'); }
  for (const item of pending.values()) clearTimeout(item.timer);
}
