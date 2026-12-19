import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

const policy = readFileSync(new URL('../app/assets/web/dsh_web_session_policy.js', import.meta.url), 'utf8');
const state = readFileSync(new URL('../app/assets/web/dsh_web_state.js', import.meta.url), 'utf8');
const KEY = 'dsh.sessions.current';
const PENDING = 'dsh-app-open-pending';

function boot(disk = new Map(), tab = new Map()) {
  const context = { disk, tab, messages: [] };
  runInNewContext(`
    class Storage {
      constructor(data) { this.data = data; }
      getItem(key) { return this.data.get(String(key)) ?? null; }
      setItem(key, value) { this.data.set(String(key), String(value)); }
      removeItem(key) { this.data.delete(String(key)); }
      clear() { this.data.clear(); }
    }
    this.Storage = Storage;
    this.window = this;
    this.top = this;
    this.localStorage = new Storage(disk);
    this.sessionStorage = new Storage(tab);
    this.DshAppState = {postMessage: message => messages.push(JSON.parse(message))};
  `, context);
  runInNewContext(policy, context);
  return { context, disk, tab, run: script => runInNewContext(script, context) };
}

test('old selection is removed before boot, all other data remains', () => {
  const disk = new Map([[KEY, '{"sessionId":"old"}'], ['draft', 'unfinished'], ['auth-setting', 'keep']]);
  const page = boot(disk);
  assert.equal(page.run(`localStorage.getItem('${KEY}')`), null);
  assert.equal(disk.has(KEY), false);
  assert.equal(disk.get('draft'), 'unfinished');
  assert.equal(disk.get('auth-setting'), 'keep');
});

test('live selection is memory-only and a new document is blank', () => {
  const page = boot();
  page.run(`localStorage.setItem('${KEY}', '{"sessionId":"live"}')`);
  assert.equal(page.run(`localStorage.getItem('${KEY}')`), '{"sessionId":"live"}');
  assert.equal(page.disk.has(KEY), false);
  const reopened = boot(page.disk);
  assert.equal(reopened.run(`localStorage.getItem('${KEY}')`), null);
  page.run(`localStorage.removeItem('${KEY}')`);
  assert.equal(page.run(`localStorage.getItem('${KEY}')`), null);
});

test('only explicit one-shot session hops retain their target', () => {
  const tab = new Map([[PENDING, JSON.stringify({session: 'notification', hopped: true})]]);
  const page = boot(new Map(), tab);
  assert.equal(page.run(`localStorage.getItem('${KEY}')`), '{"sessionId":"notification"}');
  assert.equal(page.disk.has(KEY), false);
  page.run(`sessionStorage.removeItem('${PENDING}')`); // open bridge consumes it
  assert.equal(boot(page.disk, tab).run(`localStorage.getItem('${KEY}')`), null);
  const ordinary = boot(new Map(), new Map([[PENDING, '{"session":"old","hopped":false}']]));
  assert.equal(ordinary.run(`localStorage.getItem('${KEY}')`), null);
});

test('state bridge still reports sidebar selections and clear; unrelated storage works', () => {
  const page = boot();
  page.run(state);
  page.run(`localStorage.setItem('${KEY}', '{"sessionId":"history"}')`);
  page.run(`localStorage.setItem('theme', 'dark'); sessionStorage.setItem('${KEY}', 'unrelated');`);
  assert.equal(page.disk.get('theme'), 'dark');
  assert.equal(page.tab.get(KEY), 'unrelated');
  assert.equal(page.disk.has(KEY), false);
  assert.deepEqual(page.context.messages.map(m => m.session), [null, 'history']);
  page.run(policy); // reinjection is a no-op, never loses the live selection
  assert.equal(page.run(`localStorage.getItem('${KEY}')`), '{"sessionId":"history"}');
  page.run(`localStorage.clear()`);
  assert.deepEqual(page.context.messages.map(m => m.session), [null, 'history', null]);
});

test('malformed pending navigation cannot restore stale selection', () => {
  const page = boot(new Map([[KEY, '{"sessionId":"stale"}']]), new Map([[PENDING, '{broken']]));
  assert.equal(page.run(`localStorage.getItem('${KEY}')`), null);
  assert.equal(page.disk.has(KEY), false);
  assert.equal(page.context.__dshAppSessionPolicy, true);
});
