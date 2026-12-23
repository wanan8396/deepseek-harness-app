// Execute the pristine npm client's actual React, renderer, menus and services.
// DSH_OFFICIAL_PREFIX=/path/to/npm-prefix NODE_PATH=/path/to/jsdom/node_modules node --test tooling/test_web_official_contract.mjs
// Transport is synthetic; no profile, account, engine or user Session is opened.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';

const prefix = process.env.DSH_OFFICIAL_PREFIX;
const integration = (name, fn) => test(name, { skip: !prefix && 'Set DSH_OFFICIAL_PREFIX to test the pristine npm client' }, fn);
const asset = name => readFileSync(new URL(`../app/assets/web/${name}`, import.meta.url), 'utf8');
const pkg = name => path.join(prefix, 'node_modules/@deepseek-ai', name);
const read = (name, file) => readFileSync(path.join(pkg(name), file), 'utf8');

function harness(t) {
  const { JSDOM, VirtualConsole } = createRequire(import.meta.url)('jsdom');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', error => errors.push(error));
  vc.on('error', (...args) => errors.push(args.map(String).join(' ')));
  const dom = new JSDOM('<!doctype html><html data-dsh-app-lite data-dsh-app-layout="drawer"><head></head><body><div id="root"></div></body></html>', {
    url: 'http://127.0.0.1:3080', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc,
  });
  const w = dom.window, d = w.document;
  const observers = [], Observer = w.MutationObserver;
  w.MutationObserver = class extends Observer { constructor(callback) { super(callback); observers.push(this); } };
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  w.HTMLElement.prototype.getClientRects = function () { return this.isConnected && !this.closest('[hidden],[inert]') ? [{}] : []; };
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.CSS ??= {};
  w.CSS.supports ??= () => false;
  w.CSS.escape ??= value => String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  w.PointerEvent ??= w.MouseEvent;
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  const manifests = new Map(), cache = new Map(), aliases = new Map();
  const key = (id, chunk = 'client.js') => `${id}:${chunk}`;
  w.__ModuleLoader__ = { load(manifest) { manifests.set(key(manifest.id, manifest.chunk), manifest); } };

  // The frontend owns Cordis and the real snapshot store, but the client supplies
  // React through the replaceable ui-react module row, not frontend globals.
  // Expose the static-module roster before (and instead of) the boot side effect.
  const assets = path.join(pkg('dsh-web-frontend'), 'dist/assets');
  const core = readFileSync(path.join(assets, readdirSync(assets).find(name => /^index-.*\.js$/.test(name))), 'utf8');
  const roster = core.match(/function ([\w$]+)\(\)\{return Object\.values\(\{"@deepseek-ai\/cordis"/);
  const boot = core.search(/const [\w$]+=globalThis\.dshDesktopBoot/);
  assert(roster && boot > 0, 'Published static-module roster and boot seam must be identifiable');
  w.eval(core.slice(0, boot).replaceAll('import.meta.url', JSON.stringify('http://127.0.0.1:3080/fixture-core.js')) + `;window.__contractStatic=${roster[1]}();`);
  for (const manifest of w.__contractStatic) w.__ModuleLoader__.load(manifest);
  assert.equal(JSON.parse(read('dsh', 'package.json')).version, '0.4.0-alpha.1');

  const expose = {
    'dsh-client-ui-renderer': 'ScopeBindingProvider,RootStandardProvider,HostContext',
    'dsh-api-session-controller': 'ClientSessions',
    'dsh-client-ui-workspace': 'UiWorkspaceService,SessionNodeItem,registerSessionMenus,zh,en',
    'dsh-client-ui-context-menu': 'MenuOverlay',
    'dsh-client-ui-sidebar': 'SidebarRoot,zh,en',
    'dsh-client-ui-settings-general': 'SettingsPanel',
  };
  function register(id) {
    if (manifests.has(key(id))) return;
    const name = id.replace('@deepseek-ai/', '');
    let source = read(name, name === 'dsh-api-gateway' ? 'lib/client.browser.js' : 'lib/client.js');
    if (expose[name]) {
      const at = source.lastIndexOf('return module.exports');
      assert(at >= 0, `Factory export seam for ${name}`);
      source = source.slice(0, at) + `exports.__contract={${expose[name]}};` + source.slice(at);
    }
    w.eval(source);
  }
  function resolve(id, owner, chunk) {
    if (id.startsWith('./')) return load(owner, id.slice(2));
    if (aliases.has(id)) return aliases.get(id)();
    return load(id.replace(/\/client$/, ''), chunk);
  }
  function load(id, chunk = 'client.js') {
    const k = key(id, chunk);
    if (cache.has(k)) return cache.get(k);
    if (!manifests.has(k)) {
      if (chunk === 'client.js') register(id);
      else w.eval(read(id.replace('@deepseek-ai/', ''), `lib/${chunk}`));
    }
    const manifest = manifests.get(k);
    assert(manifest, `Published module ${k}`);
    const localRequire = request => resolve(request, id);
    const result = manifest.factory(localRequire);
    cache.set(k, result);
    for (const [name, factory] of Object.entries(manifest.provides || {})) aliases.set(name, () => factory(localRequire));
    return result;
  }
  load('@deepseek-ai/dsh-client-ui-react');
  const React = resolve('react');
  const ReactDOM = resolve('react-dom');
  const client = resolve('react-dom/client');
  assert.equal(React.version, '19.3.1');
  const roots = [];
  t.after(async () => {
    for (const root of roots) ReactDOM.flushSync(() => root.unmount());
    for (const observer of observers) observer.disconnect();
    await new Promise(resolve => w.setTimeout(resolve, 100));
    dom.window.close();
  });
  const render = (element, container = d.getElementById('root')) => {
    const root = client.createRoot(container); roots.push(root);
    ReactDOM.flushSync(() => root.render(element));
    return root;
  };
  const tick = async () => { await new Promise(resolve => w.setTimeout(resolve, 40)); };
  return { w, d, errors, React, ReactDOM, render, load, resolve, tick };
}

integration('official npm React provider resolves the real sessions service and clears only the deleted main Session', async t => {
  const h = harness(t), { w, d, React, ReactDOM } = h;
  const store = h.resolve('@deepseek-ai/dsh-client-store');
  const { ClientSessions } = h.load('@deepseek-ai/dsh-api-session-controller').__contract;
  const { UiWorkspaceService } = h.load('@deepseek-ai/dsh-client-ui-workspace').__contract;
  const { ScopeBindingProvider } = h.load('@deepseek-ai/dsh-client-ui-renderer').__contract;
  const id = 'session-842ba281-53d0-4b65-be5e-268ed63bd333', other = 'session-11111111-2222-4333-8444-555555555555';
  const provided = {};
  const sessions = new ClientSessions({ effect() {}, reflect: { provide: (name, value) => { provided[name] = value; } } }, {});
  assert.equal(provided.sessions, sessions);
  for (const sessionId of [id, other]) sessions.handleSessionAdded({ sessionId, title: sessionId, cwd: '/fixture', running: false, blank: false, updatedAt: 1 });
  await h.tick();
  let released = 0, panel = 'plugins';
  // Execute the published clearMain itself, over synthetic owned references.
  const workspace = Object.create(UiWorkspaceService.prototype);
  workspace.mainReference = { sessionId: id, release() { released++; } };
  workspace.selection = store.createSnapshotStore({ sessionId: id }, { persist: { name: 'dsh.sessions.current' } });
  workspace.recentViews = { show() {} };
  workspace.ctx = { layout: { selectPanel(value) { panel = value; } } };
  const originalRetention = sessions.retainInfo.bind(sessions);
  sessions.retainInfo = key => key === workspace.mainReference?.sessionId ? { getSnapshot: () => ({ retainedBy: { mainView: 1 } }) } : originalRetention(key);
  const binding = { hooks: { sessions: sessions.list }, keyedHooks: {}, props: {}, ctx: { get: key => ({ sessions, uiWorkspace: workspace })[key] } };
  function Rows() {
    const list = React.useSyncExternalStore(sessions.list.subscribe, sessions.list.getSnapshot);
    return React.createElement('div', { 'data-slot': 'root' }, list.ids.map(sessionId => React.createElement('div', {
      key: sessionId, 'data-row-key': `session:${sessionId}`, className: sessionId === id ? 'actual_menuOpen' : '',
    }, React.createElement('span', { 'data-session-title': '' }, sessionId))));
  }
  h.render(React.createElement(ScopeBindingProvider, { binding }, React.createElement(Rows)));
  const menu = d.createElement('div'); menu.role = 'menu';
  menu.innerHTML = '<button role="menuitem"><span>归档会话</span></button>'; d.body.append(menu);
  const sent = [];
  w.DshAppSessionDelete = { postMessage: value => sent.push(JSON.parse(value)) };
  w.eval(asset('dsh_web_session_delete.js'));
  await h.tick();
  menu.querySelector('[data-dsh-app-delete]').click();
  d.querySelector('.dsh-session-dialog-submit').click();
  assert.equal(sent[0].sessionId, id);
  ReactDOM.flushSync(() => w.__dshAppSessionDeleted({ ok: true, sessionId: id }));
  await h.tick();
  assert.equal(sessions.list.getSnapshot().byId[id], undefined);
  assert.ok(sessions.list.getSnapshot().byId[other]);
  assert.equal(d.querySelector(`[data-row-key="session:${id}"]`), null);
  assert.equal(workspace.mainReference, undefined);
  assert.equal(released, 1);
  assert.equal(panel, null);
  assert.deepEqual(JSON.parse(w.localStorage.getItem('dsh.sessions.current')), {});
  assert.equal(d.querySelector('dialog[open]'), null);
  assert.deepEqual(h.errors, []);
});

integration('official npm SidebarRoot drives the drawer and keeps More actions separate from destinations', async t => {
  const h = harness(t), { w, d, React, ReactDOM } = h;
  const { SidebarRoot, zh } = h.load('@deepseek-ai/dsh-client-ui-sidebar').__contract;
  let collapsed = true, selected = null, root;
  const tText = key => zh[key] || key;
  const props = {
    width: 286, drawer: true, animating: false, startSession() {},
    toggleSidebar() { collapsed = !collapsed; paint(); }, selectPanel(id) { selected = id; }, setPinned() {}, trackEntryClick() {},
    useRemoteAccess: () => true, usePanels: fn => fn([{ id: 'plugins', label: '插件' }, { id: 'schedules', label: '自动化任务' }]),
    useEntryPins: fn => fn([]), useEntryActions: fn => fn(true), useShortcuts: fn => fn([]), usePanelInfo: fn => fn({ activePanelId: selected }),
    t: tText, renderSlot: (_key, _owner, options) => options?.children || options?.fallback || null,
    renderFactorySlot: () => null,
  };
  const element = () => React.createElement('div', { 'data-slot': 'root' }, React.createElement('div', {
    className: 'published_frame', 'data-sidebar-drawer': '', 'data-sidebar-collapsed': collapsed ? '' : undefined, 'data-rightbar-collapsed': '',
  }, React.createElement('div', { className: 'published_sidebarCol', inert: collapsed }, React.createElement('aside', { 'data-slot': 'sidebar' }, React.createElement(SidebarRoot, { ...props, collapsed }))),
  React.createElement('main', { 'data-slot': 'main' }, React.createElement('div', { 'data-slot': 'main.conversation' }, 'Conversation'))));
  function paint() { ReactDOM.flushSync(() => root.render(element())); }
  root = h.render(element());
  w.eval(asset('dsh_web_back.js')); w.eval(asset('dsh_web_phone.js'));
  assert.equal(w.__dshApp.sidebarOpen(), false);
  w.__dshApp.toggleSidebar();
  assert.equal(collapsed, false);
  assert.equal(w.__dshAppBack(true), 'drawer');
  assert.equal(d.querySelector('[data-shortcut-modal="sidebar"]').getAttribute('aria-modal'), 'true');
  d.querySelector('button[aria-label="更多"]').click();
  await h.tick();
  assert.ok(d.querySelector('[role="menu"]'), 'Published sidebar More opens a menu');
  assert.equal(w.__dshAppBack(), 'layer');
  await h.tick();
  assert.equal(collapsed, false, 'Back closes More before navigation');
  assert.equal(w.__dshAppBack(), 'drawer');
  assert.equal(collapsed, true);
  assert.deepEqual(h.errors, []);
});

integration('official context-menu footer with keyboard shortcuts identifies only a Session, not archive-all workspaces', async t => {
  const h = harness(t), { w, d, React } = h;
  const { MenuOverlay } = h.load('@deepseek-ai/dsh-client-ui-context-menu').__contract;
  const { registerSessionMenus, SessionNodeItem, zh } = h.load('@deepseek-ai/dsh-client-ui-workspace').__contract;
  const { ScopeBindingProvider } = h.load('@deepseek-ai/dsh-client-ui-renderer').__contract;
  const store = h.resolve('@deepseek-ai/dsh-client-store');
  const providers = [];
  const status = Object.assign(store.createSnapshotStore(new Map()), { readingReady: store.createSnapshotStore(true) });
  const ctx = {
    locale: { bind: () => key => zh[key] || key }, effect: fn => fn(),
    contextMenus: { register: provider => { providers.push(provider); } },
    workspaces: { list: store.createSnapshotStore({ archivedSessionIds: [], pinnedSessionIds: [] }) },
    remoteAccess: { source: () => store.createSnapshotStore(true) }, uiSession: { sessionStatus: status },
  };
  registerSessionMenus(ctx, {});
  const target = { kind: 'session', value: { sessionId: 'session-842ba281-53d0-4b65-be5e-268ed63bd333', displayTitle: 'Portal target' } };
  const items = providers.filter(p => p.target === 'session').flatMap(p => p.resolve(target.value));
  const state = store.createSnapshotStore({ target, point: { x: 20, y: 100 }, items, notice: null, occurrence: 1, closing: false, replacing: false });
  const binding = { hooks: { sessions: store.createSnapshotStore({ ids: [], byId: {} }) }, keyedHooks: {}, props: {} };
  const sent = [];
  w.DshAppSessionDelete = { postMessage: value => sent.push(JSON.parse(value)) };
  h.render(React.createElement(ScopeBindingProvider, { binding }, React.createElement(React.Fragment, null,
    React.createElement('aside', { 'data-slot': 'sidebar' }, React.createElement(SessionNodeItem, {
      node: { id: target.value.sessionId, title: 'Portal target', updatedAt: 1, running: false, blank: false, archived: false, children: [] },
      currentId: null, now: 1, onOpen() {}, onRenameRequest() {},
      renderSlot: () => null, renderFactorySlot: () => null, useContextMenuOpener: () => true,
      useContextMenu: () => ({ getTriggerProps: () => ({}) }), useSessionAccess: () => true,
      t: key => zh[key] || key,
    })), React.createElement(MenuOverlay, {
      useStore: select => React.useSyncExternalStore(state.subscribe, () => select(state.getSnapshot())),
      actions: { notify() {} }, renderSlot: () => null, close() {}, select() {}, returnFocus: null,
      useCatalog: select => select([{ id: 'session.archive', keys: ['Ctrl', 'Shift', 'A'] }]), t: key => key,
    }))));
  w.eval(asset('dsh_web_session_delete.js'));
  await h.tick();
  const menu = d.querySelector('[role="menu"]');
  assert.ok(menu?.hasAttribute('data-context-menu'), `Published Menu portal is mounted: ${h.errors.join('\n')}`);
  const entry = menu.querySelector('[data-dsh-app-delete]');
  assert.ok(entry, `Archive footer must remain recognized with its real shortcut: ${menu.textContent}`);
  assert.equal(entry.textContent, '删除对话');
  assert.equal(entry.hasAttribute('aria-keyshortcuts'), false);
  assert.equal(entry.querySelector('[class*="_shortcut"]'), null);
  entry.click();
  assert.equal(d.querySelector('.dsh-session-dialog-target').textContent, 'Portal target');
  d.querySelector('.dsh-session-dialog-submit').click();
  assert.equal(sent[0].sessionId, target.value.sessionId);
  const all = d.createElement('div'); all.role = 'menu'; all.innerHTML = `<button role="menuitem">${zh['menu.archiveAllSessions']}</button>`; d.body.append(all);
  w.__dshAppSessionDelete(); await h.tick();
  assert.equal(all.querySelector('[data-dsh-app-delete]'), null);
  assert.deepEqual(h.errors, []);
});

integration('official settings panel retains configuration action and Escape/Back dismissal', async t => {
  const h = harness(t), { w, d, React, ReactDOM } = h;
  const { SettingsPanel } = h.load('@deepseek-ai/dsh-client-ui-settings-general').__contract;
  let closed = 0, root;
  root = h.render(React.createElement(SettingsPanel, {
    rows: [{ id: 'general', label: '通用设置' }], activeId: 'general', onSelect() {},
    onClose() { closed++; ReactDOM.flushSync(() => root.render(null)); },
    renderSlot: key => key === 'settings.action' ? React.createElement('div', { 'data-slot': key }, React.createElement('button', null, '打开配置文件')) : key,
    renderFactorySlot: () => null,
  }));
  assert.ok(d.querySelector('[data-shortcut-modal="settings"][role="dialog"] [data-slot="settings.action"] button'));
  w.eval(asset('dsh_web_back.js'));
  assert.equal(w.__dshAppBack(true), 'layer');
  assert.equal(w.__dshAppBack(), 'layer');
  assert.equal(closed, 1);
  assert.equal(d.querySelector('[data-shortcut-modal="settings"]'), null);
  assert.deepEqual(h.errors, []);
});

integration('RC1 execution host contributes to the environment row and welcome options used by phone menus', () => {
  // 0.4.0-alpha.1 keeps the environment row in the execution host and moves
  // the welcome hero options into the conversation module.
  assert.ok(read('dsh-client-ui-exec-host', 'lib/client.js').includes('conversation.session.panel.environment.row'),
    'Missing official execution host slot: conversation.session.panel.environment.row');
  const conversation = read('dsh-client-ui-conversation', 'lib/client.js');
  for (const slot of ['conversation.hero.options', 'conversation.hero.workspace']) {
    assert.ok(conversation.includes(slot), `Missing official conversation slot: ${slot}`);
  }
});

integration('official SessionData preserves the native deletion directory and v4 generation contract', () => {
  const source = read('dsh-session-persistence-jsonl', 'src/format.ts');
  // Execute the published pure path helpers after Node's type erasure; imports
  // are not run (the persistence backend and its native addon are out of scope).
  const from = source.indexOf('export function encodeSegment(');
  const until = source.indexOf('/**\n * Serialize a current event batch', from);
  assert(from > 0 && until > from);
  const js = stripTypeScriptTypes(source.slice(from, until)).replaceAll('export function ', 'function ');
  const api = new Function('join', 'SESSION_FORMAT_VERSION', 'generationLogFilename', `${js}; return {projectKey, sessionDir, logPath};`)(path.join, 4, (version, compression) => `session.v${version}.jsonl${compression === 'zstd' ? '.zstd' : ''}`);
  const id = 'session-842ba281-53d0-4b65-be5e-268ed63bd333';
  assert.match(read('dsh-session', 'src/types.ts'), /SESSION_FORMAT_VERSION = 4/);
  assert.equal(api.sessionDir('/fixture/.dsh/sessions', '/root/workspace', id), `/fixture/.dsh/sessions/--root-workspace--/${id}`);
  assert.equal(api.logPath('/fixture/.dsh/sessions', '/root/workspace', id, 'zstd'), `/fixture/.dsh/sessions/--root-workspace--/${id}/session.v4.jsonl.zstd`);
  assert.equal(api.sessionDir('/fixture/.dsh/sessions', undefined, id), `/fixture/.dsh/sessions/_no-cwd/${id}`);
  assert.equal(api.projectKey('/' + 'a'.repeat(400)).length, 255);
});
