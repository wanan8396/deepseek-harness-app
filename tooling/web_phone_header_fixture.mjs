// Render the published React header components, with synthetic stores only.
// No live server, account, Session log or browser profile is read by this fixture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const React = require('react');
const jsx = require('react/jsx-runtime');
const { renderToStaticMarkup } = require('react-dom/server');
const prefix = process.env.DSH_OFFICIAL_PREFIX || '/opt/dsh';
const bundle = name => fs.readFileSync(path.join(prefix, 'node_modules/@deepseek-ai', name, 'lib/client.js'), 'utf8');
const source = {
  conversation: bundle('dsh-client-ui-conversation'),
  layout: bundle('dsh-client-ui-layout'),
  sidebar: bundle('dsh-client-ui-sidebar'),
  right: bundle('dsh-client-ui-sidebar-right'),
  primitives: bundle('dsh-client-ui-primitives'),
  theme: bundle('dsh-client-ui-theme'),
};

function moduleClasses(text, name) {
  const match = text.match(new RegExp(`\\b(?:var|let|const) ${name}=(\\{[^;]+?\\});`));
  assert(match, `Missing official class map: ${name}`);
  assert(!match[1].includes('${'), 'Class maps must remain static');
  return vm.runInNewContext(`(${match[1]})`, Object.create(null), { timeout: 1000 });
}

// Compile candidates without executing them: the first complete function is
// the original component body, including its nested callbacks and literals.
function component(text, name, context) {
  const start = text.indexOf(`function ${name}(`);
  assert(start >= 0, `Missing official component: ${name}`);
  for (let end = text.indexOf('}', start); end >= 0 && end < start + 40000; end = text.indexOf('}', end + 1)) {
    let script;
    try { script = new vm.Script(`(${text.slice(start, end + 1)})`); } catch { continue; }
    return script.runInNewContext(context, { timeout: 1000 });
  }
  throw Error(`Cannot extract official component: ${name}`);
}

function stylesheet(text, marker) {
  const literals = [...text.matchAll(/text:context=>(`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*")/g)]
    .map(m => m[1]).filter(literal => literal.includes(marker));
  assert.equal(literals.length, 1, `Expected one official stylesheet: ${marker}`);
  assert(!literals[0].includes('${'), 'Stylesheet must remain static');
  return vm.runInNewContext(literals[0], Object.create(null), { timeout: 1000 });
}

const conv = moduleClasses(source.conversation, 'ConversationRoot_module_css_default');
const layout = moduleClasses(source.layout, 'AppFrame_module_css_default');
const leading = moduleClasses(source.sidebar, 'HeaderLeadingControls_module_css_default');
const sidebar = moduleClasses(source.sidebar, 'SidebarRoot_module_css_default');
const right = moduleClasses(source.right, 'ExpandButton_module_css_default');
const buttons = moduleClasses(source.primitives, 'Button_module_css_default');
const clsx = (...values) => values.filter(Boolean).join(' ');
const base = { react: React, react_jsx_runtime: jsx, clsx };
const Button = React.forwardRef(component(source.primitives, 'Button', { ...base, Button_module_css_default: buttons }));
const panelIcon = ({ size = 16, ...props }) => jsx.jsx('svg', {
  ...props, width: size, height: size, viewBox: '0 0 16 16', 'data-icon': 'panel-left-outline',
  children: jsx.jsx('path', { d: 'M3 1.5h10a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1ZM6 2v12', fill: 'none', stroke: 'currentColor' }),
});
const primitives = { Button, Tooltip: ({ children }) => children, IconPanelLeftOutlineRegular: panelIcon };
const HeaderLeadingControls = component(source.sidebar, 'HeaderLeadingControls', {
  ...base, HeaderLeadingControls_module_css_default: leading,
  _deepseek_ai_dsh_client_ui_primitives_client: primitives,
  document: { documentElement: { hasAttribute: () => false } },
});
const ExpandButton = component(source.right, 'ExpandButton', {
  ...base, ExpandButton_module_css_default: right,
  _deepseek_ai_dsh_client_ui_primitives_client: primitives,
});
const ConversationHeader = component(source.conversation, 'ConversationHeader', {
  ...base, ConversationRoot_module_css_default: conv,
  conversationPhase: session => session.blank ? 'blank' : 'active',
});
const ViewTabLabel = component(source.conversation, 'ViewTabLabel', {
  ...base, ConversationRoot_module_css_default: conv,
  _deepseek_ai_dsh_client_ui_primitives_client: primitives, labelNeedsTooltip: () => false,
});
const ConversationSessionHeader = component(source.conversation, 'ConversationSessionHeader', {
  ...base, ConversationRoot_module_css_default: conv, FIXED_VIEW_ID: 'chat', ViewTabLabel,
  resolveActiveView: (tabs, selected) => tabs.find(tab => tab.id === selected) || tabs[0],
  equalBreadcrumbs: () => false,
});

const officialCss = [
  stylesheet(source.theme, 'body{--dsw-static-amber-100:'),
  stylesheet(source.layout, `.${layout.frame}{`),
  stylesheet(source.sidebar, `.${leading.controls}{`),
  stylesheet(source.sidebar, `.${sidebar.root}{`),
  stylesheet(source.primitives, `.${buttons.button}{`),
  stylesheet(source.right, `.${right.button}{`),
  stylesheet(source.conversation, `.${conv.titleCluster}{`),
].join('\n');
const phoneScript = fs.readFileSync(new URL('../app/assets/web/dsh_web_phone.js', import.meta.url), 'utf8');
const translations = { 'toggle.open': '打开侧边栏', 'chrome.expandAria': '展开右侧面板', 'header.more': '更多', 'session.hierarchy': '会话路径' };
const t = key => translations[key] || key;
const slot = (name, children) => jsx.jsx('div', { 'data-slot': name, children });
const noOp = () => {};

export function headerFixture({ mode = 'active', official = true, dark = false, css, safeTop = 48, safeLeft = 0, safeRight = 0 } = {}) {
  const blank = mode === 'blank' || mode === 'empty';
  const sessionId = mode === 'empty' ? undefined : 'fixture';
  const long = mode === 'long';
  const session = { blank };
  const useShortcuts = select => select([]);
  const renderSlot = (name, props = {}) => {
    if (name === 'conversation.session.header') return slot(name, jsx.jsx(ConversationSessionHeader, {
      ...props, sessionId, renderSlot,
      renderFactorySlot: (_name, p) => jsx.jsx(Button, { size: 'sm', 'aria-label': p.label, children: '⋯' }),
      useSessions: () => [{ id: 'fixture', displayTitle: long ? 'A very long synthetic workspace and conversation title '.repeat(3) : 'hi' }],
      useConversationViews: select => select([{ id: 'chat', label: '对话' }, { id: 'trajectory', label: '轨迹' }]),
      useStore: select => select({ view: 'chat' }),
      useContextMenu: () => ({ getTriggerProps: () => ({}) }),
      useEntryPins: () => [], useEntryActions: () => false,
      open: noOp, selectView: noOp, setPinned: noOp, t,
    }));
    if (name === 'conversation.session.header.corner') return slot(name, jsx.jsx(ExpandButton, {
      sessionId, useStore: select => select({ bySession: {} }),
      actions: { setExpanded: noOp }, useShortcuts, useMobile: () => true, t,
    }));
    if (name === 'conversation.session.header.actions') return slot(name, jsx.jsx(Button, {
      size: 'sm', children: long ? 'Synthetic model / running status' : 'N3模式破甲',
    }));
    if (name === 'conversation.session.header.utilities') return slot(name, jsx.jsx('span', {
      className: 'fixture_utilities', children: jsx.jsx(Button, { size: 'sm', 'aria-label': '合成工具', children: '☷' }),
    }));
    return slot(name, null);
  };
  const header = jsx.jsx(ConversationHeader, {
    sessionId, useSession: select => select(session),
    useConversation: select => select({}), renderSlot,
  });
  const navigation = jsx.jsx(HeaderLeadingControls, {
    toggleSidebar: noOp, startSession: noOp, trackEntryClick: noOp,
    useRemoteAccess: () => true, useShortcuts, t,
  });
  const tree = slot('root', jsx.jsxs('div', {
    className: layout.frame, 'data-sidebar-drawer': official || undefined,
    'data-sidebar-collapsed': true, 'data-rightbar-collapsed': true,
    style: { gridTemplateColumns: '0px minmax(0, 1fr) minmax(0, 0px)' },
    children: [
      jsx.jsx('div', { className: layout.sidebarCol, inert: official ? true : undefined,
        children: slot('sidebar', jsx.jsx('div', { className: sidebar.root, children: jsx.jsx('div', { className: sidebar.logoRow, children: jsx.jsx('button', {
          className: sidebar.iconButton, 'data-sidebar-toggle': true, 'aria-label': '收起侧边栏', children: panelIcon({}),
        }) }) })) }),
      jsx.jsx('div', { className: layout.centerCol, children: jsx.jsx('div', { className: layout.mainPanel,
        children: slot('main', jsx.jsx('div', { className: conv.root, 'data-phase': blank ? 'hero' : 'active', children: slot('conversation.header', header) })) }) }),
      official && jsx.jsx('div', { className: layout.leadingSeat, 'data-shell-leading': true, children: navigation }),
    ],
  }));
  const markup = renderToStaticMarkup(tree);
  const reset = `html,body{margin:0;height:100%;font:14px Arial,sans-serif}body{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}[data-slot]{display:contents}#root{position:fixed;top:${safeTop}px;bottom:24px;left:${safeLeft}px;right:${safeRight}px}.fixture_utilities{display:inline-flex;align-items:center}:root{--dsh-app-safe-top:${safeTop}px;--dsh-app-safe-bottom:24px;--dsh-app-inset-top:${safeTop}px;--dsh-app-inset-bottom:24px;--dsh-app-inset-left:${safeLeft}px;--dsh-app-inset-right:${safeRight}px;--dsh-app-lead:0px}`;
  const events = `window.fixtureClicks={left:0,right:0};document.addEventListener('click',e=>{if(e.target.closest('[data-sidebar-right-expand]'))fixtureClicks.right++;if(!e.target.closest('[data-shell-leading] [data-sidebar-opener],[data-sidebar-toggle]'))return;fixtureClicks.left++;const f=document.querySelector('[data-slot="root"]>[class*="_frame"]');f.toggleAttribute('data-sidebar-collapsed');const open=!f.hasAttribute('data-sidebar-collapsed');if(f.hasAttribute('data-sidebar-drawer')){f.querySelector('[data-shell-leading]')?.toggleAttribute('inert',open);f.querySelector('[class*="_sidebarCol"]').toggleAttribute('inert',!open)}});`;
  return `<!doctype html><html lang="zh" data-dsh-app-lite data-dsh-app-layout="drawer"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline official header fixture</title><style>${reset}</style><style>${officialCss}</style><style>${css}</style></head><body ${dark ? 'data-ds-dark-theme' : ''}><div id="root">${markup}</div><script>${events}</script><script>${phoneScript}</script></body></html>`;
}
