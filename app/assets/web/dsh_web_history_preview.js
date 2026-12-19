// Phone-shell first paint, not a Session cache or an alternative event log.
// Only the local, owner-authenticated WebView injects this bridge. It keeps a
// bounded, expiring TEXT preview of already rendered messages in that WebView's
// private origin storage. Nothing here feeds the model, sends a request, changes
// a message, authorizes an action, or marks the real history as ready.
(function () {
  'use strict';
  var scope = __DSH_HISTORY_PREVIEW_SCOPE__;
  if (window.top !== window || location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return;
  if (scope !== 'normal:web' && scope !== 'safe:dsh-app-safe') return;
  var previous = window.__dshAppHistoryPreview;
  if (previous && previous.scope === scope) { previous.refresh(); return; }
  if (previous && previous.dispose) previous.dispose();

  var VERSION = 1;
  var KEY = 'dsh.app.history.preview.v1:' + location.origin + ':' + scope;
  var SELECTED = 'dsh.sessions.current';
  var ROOT = '[data-conversation-content][data-conversation-variant="main"][data-conversation-session]';
  var OWN = '[data-dsh-app-history-preview]';
  var MAX_ENTRIES = 4;
  var MAX_ROWS = 8;
  var MAX_ROW_CHARS = 4096;
  var MAX_ENTRY_CHARS = 16384;
  var MAX_STORE_CHARS = 98304;
  var MAX_AGE = 48 * 60 * 60 * 1000;
  var SAVE_INTERVAL = 1500;
  var disposed = false, queued = null, trailing = null, lastScan = 0;
  var records = [], preview = null, style = null, activeId = null;
  var loading = false, dismissed = false, sawShell = false;
  var writable = true;
  var stats = { hits: 0, misses: 0, saved: 0, scans: 0, storageErrors: 0 };

  function idOf(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
      !/[\u0000-\u001f\u007f]/.test(value) ? value : null;
  }

  function selected() {
    try { return idOf((JSON.parse(localStorage.getItem(SELECTED) || '{}') || {}).sessionId); }
    catch (_) { return null; }
  }

  function clip(text, maximum) {
    if (text.length <= maximum) return text;
    // Never leave half a surrogate pair at the truncation boundary.
    var end = Math.max(0, maximum - 1);
    var unit = text.charCodeAt(end - 1);
    if (unit >= 0xd800 && unit <= 0xdbff) end--;
    return text.slice(0, end) + '\u2026';
  }

  function validRecord(record, now) {
    if (!record || idOf(record.id) === null || !Number.isFinite(record.at) ||
        record.at > now + 5 * 60 * 1000 || now - record.at > MAX_AGE ||
        !Array.isArray(record.rows) || record.rows.length === 0 || record.rows.length > MAX_ROWS) return false;
    var length = 0;
    for (var i = 0; i < record.rows.length; i++) {
      var row = record.rows[i];
      if (!row || (row.role !== 'user' && row.role !== 'assistant') ||
          typeof row.text !== 'string' || row.text.length === 0 || row.text.length > MAX_ROW_CHARS) return false;
      length += row.text.length;
    }
    return length <= MAX_ENTRY_CHARS;
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw || raw.length > MAX_STORE_CHARS) return;
      var data = JSON.parse(raw);
      if (!data || data.version !== VERSION || data.scope !== scope || data.origin !== location.origin ||
          !Array.isArray(data.records) || data.records.length > MAX_ENTRIES) return;
      var now = Date.now(), seen = new Set();
      records = data.records.filter(function (record) {
        if (!validRecord(record, now) || seen.has(record.id)) return false;
        seen.add(record.id);
        return true;
      });
    } catch (_) { stats.storageErrors++; }
  }

  function persist() {
    if (!writable) return false;
    try {
      records = records.filter(function (record) { return validRecord(record, Date.now()); })
        .sort(function (a, b) { return b.at - a.at; }).slice(0, MAX_ENTRIES);
      var text = JSON.stringify({ version: VERSION, scope: scope, origin: location.origin, records: records });
      while (text.length > MAX_STORE_CHARS && records.length > 0) {
        records.pop();
        text = JSON.stringify({ version: VERSION, scope: scope, origin: location.origin, records: records });
      }
      localStorage.setItem(KEY, text);
      return true;
    } catch (_) { writable = false; stats.storageErrors++; return false; }
  }

  function mark(name) {
    try { performance.mark('dsh-app-history-' + name); } catch (_) {}
  }

  function visible(element) {
    for (var node = element; node && node !== document.body; node = node.parentElement) {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false;
      var css = getComputedStyle(node);
      if (css.display === 'none' || css.visibility === 'hidden') return false;
    }
    return true;
  }

  function currentView() {
    var id = selected();
    if (id === null) return null;
    var roots = document.querySelectorAll(ROOT);
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      // The DOM owner AND the authoritative selection must agree. A previous
      // Session's still-mounted tree can never be captured under the new id.
      if (root.getAttribute('data-conversation-session') !== id || !visible(root)) continue;
      var flow = root.querySelector('[data-chat-flow]');
      if (!flow || !visible(flow)) continue;
      return { id: id, root: root, flow: flow };
    }
    return null;
  }

  function stateOf(view) {
    var children = view.flow.children;
    var hint = null;
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      if (child.matches(OWN)) continue;
      var classes = typeof child.className === 'string' ? child.className : '';
      if (classes.indexOf('_openError') !== -1) return { kind: 'error' };
      if (classes.indexOf('_hint') !== -1 &&
          /^(?:载入历史|加载历史|Loading history)/i.test(child.textContent.trim())) hint = child;
      else if (classes.indexOf('_hint') !== -1) return { kind: 'unknown' };
    }
    if (hint) return { kind: 'loading', hint: hint };
    if (view.root.getAttribute('data-content-phase') === 'hero') return { kind: 'blank' };
    return { kind: 'ready' };
  }

  function removePreview() {
    if (preview) preview.remove();
    preview = null;
  }

  function ensureStyle() {
    if (style && style.isConnected) return;
    style = document.createElement('style');
    style.setAttribute('data-dsh-app-history-preview', 'style');
    style.textContent =
      '[data-dsh-app-history-preview="card"]{box-sizing:border-box;margin:12px 0 20px;' +
      'border:1px solid var(--dsw-alias-border-l1,currentColor);border-radius:14px;' +
      'background:var(--dsw-alias-bg-base,inherit);color:inherit;overflow:hidden}' +
      '[data-dsh-app-history-preview="card"] header{display:flex;gap:12px;align-items:center;' +
      'justify-content:space-between;padding:10px 14px;font-size:12px;' +
      'color:var(--dsw-alias-label-secondary,inherit);border-bottom:1px solid var(--dsw-alias-border-l1,currentColor)}' +
      '[data-dsh-app-history-preview="card"] button{font:inherit;color:inherit;background:transparent;' +
      'border:0;padding:6px;cursor:pointer;flex-shrink:0}' +
      '[data-dsh-app-history-preview="card"] [data-dsh-app-history-messages]{max-height:min(52vh,480px);' +
      'overflow:auto;overscroll-behavior:contain;padding:12px 14px}' +
      '[data-dsh-app-history-preview="card"] article+article{margin-top:16px}' +
      '[data-dsh-app-history-preview="card"] small{display:block;font-size:11px;' +
      'color:var(--dsw-alias-label-secondary,inherit);margin-bottom:4px}' +
      '[data-dsh-app-history-preview="card"] p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55;' +
      'font:inherit;user-select:text}' +
      '[data-dsh-app-history-preview="card"] footer{padding:8px 14px;font-size:11px;' +
      'color:var(--dsw-alias-label-secondary,inherit)}';
    (document.head || document.documentElement).appendChild(style);
  }

  function showPreview(view, hint) {
    if (dismissed) return;
    if (preview && preview.parentElement === view.flow) return;
    removePreview();
    var record = records.find(function (item) { return item.id === view.id && validRecord(item, Date.now()); });
    if (!record) { stats.misses++; dismissed = true; mark('preview-miss'); return; }
    var zh = /^zh/i.test(document.documentElement.lang || '') || /[\u4e00-\u9fff]/.test(hint.textContent);
    ensureStyle();
    preview = document.createElement('section');
    preview.setAttribute('data-dsh-app-history-preview', 'card');
    preview.setAttribute('data-dsh-app-history-session', view.id);
    preview.setAttribute('aria-label', zh ? '最近历史的只读快照' : 'Read-only recent history preview');
    var header = document.createElement('header');
    var status = document.createElement('span');
    status.setAttribute('role', 'status');
    status.textContent = zh ? '上次内容 · 正在同步历史' : 'Previous content · Syncing history';
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = zh ? '收起' : 'Hide';
    close.setAttribute('aria-label', zh ? '隐藏历史快照' : 'Hide history preview');
    close.addEventListener('click', function () { dismissed = true; removePreview(); });
    header.append(status, close);
    var messages = document.createElement('div');
    messages.setAttribute('data-dsh-app-history-messages', '');
    record.rows.forEach(function (row) {
      var article = document.createElement('article');
      var role = document.createElement('small');
      role.textContent = row.role === 'user' ? (zh ? '你' : 'You') : (zh ? '助手' : 'Assistant');
      var text = document.createElement('p');
      // Deliberately no innerHTML, links, images, scripts, actions or tool rows.
      text.textContent = row.text;
      article.append(role, text);
      messages.appendChild(article);
    });
    var footer = document.createElement('footer');
    footer.textContent = zh ? '仅供阅读，可能不是最新内容；同步完成后自动替换。' :
      'Read-only and possibly out of date. Live history replaces this preview.';
    preview.append(header, messages, footer);
    view.flow.insertBefore(preview, hint.nextSibling);
    messages.scrollTop = messages.scrollHeight;
    stats.hits++;
    mark('preview-visible');
  }

  var TEXT_BUDGET = {};
  function textPrefix(source, maximum, budget) {
    var text = '', truncated = false;
    try {
      var walker = document.createTreeWalker(source, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          if (--budget.nodes < 0) throw TEXT_BUDGET;
          if (node.nodeType === 1) {
            if (node.matches('button, script, style, [hidden], [aria-hidden="true"], [data-variant="think"], ' +
                '[data-chat-group-part="reasoning"]')) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_SKIP;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      var node;
      while ((node = walker.nextNode())) {
        var remaining = maximum - text.length;
        if (remaining <= 0) { truncated = true; break; }
        // substringData bounds the native-to-JS copy even for one enormous Text
        // node. Reading textContent and truncating afterwards would not do so.
        text += node.substringData(0, Math.min(node.length, remaining));
        if (node.length > remaining) { truncated = true; break; }
      }
    } catch (error) {
      if (error !== TEXT_BUDGET) return '';
      truncated = true;
    }
    text = text.trim();
    if (text === '') return '';
    return truncated ? clip(text + '\u2026', maximum) : text;
  }

  function readRows(flow) {
    var seats = flow.querySelectorAll('[data-chat-flow-kind="user"][data-chat-node-key], ' +
      '[data-chat-flow-kind="assistant-step"][data-chat-node-key]');
    var rows = [], chars = 0;
    for (var i = seats.length - 1; i >= 0 && rows.length < MAX_ROWS; i--) {
      var seat = seats[i];
      if (!visible(seat) || seat.closest(OWN) || seat.getAttribute('data-chat-group-part') === 'reasoning') continue;
      var user = seat.getAttribute('data-chat-flow-kind') === 'user';
      var sources = user ? seat.querySelectorAll('[data-message-bubble]') :
        seat.querySelectorAll('[data-text-interaction-source]');
      var limit = Math.min(MAX_ROW_CHARS, MAX_ENTRY_CHARS - chars - 1);
      if (limit <= 0) break;
      var text = '', budget = { nodes: 256 };
      for (var j = 0; j < sources.length && j < 32 && text.length < limit && budget.nodes > 0; j++) {
        var source = sources[j];
        var parent = source.parentElement && source.parentElement.closest('[data-text-interaction-source]');
        if (!visible(source) || source.closest('[data-variant="think"], [data-chat-group-part="reasoning"]') ||
            source.closest('[data-chat-flow-kind]') !== seat || (parent && seat.contains(parent))) continue;
        var separator = text === '' ? '' : '\n\n';
        var remaining = limit - text.length - separator.length;
        if (remaining <= 0) break;
        var part = textPrefix(source, remaining, budget);
        if (part) text += separator + part;
      }
      text = clip(text, limit);
      if (!text) continue;
      rows.unshift({ role: user ? 'user' : 'assistant', text: text });
      chars += text.length;
    }
    return rows;
  }

  function capture(view, force) {
    var now = Date.now();
    if (now < lastScan) lastScan = 0;
    if (!force && now - lastScan < SAVE_INTERVAL) {
      // A quiet final update must not be lost merely because it arrived inside
      // the throttle window. Re-check the CURRENT Session at the trailing edge.
      if (trailing === null) trailing = setTimeout(function () {
        trailing = null;
        check(false);
      }, SAVE_INTERVAL - (now - lastScan) + 1);
      return;
    }
    if (trailing !== null) { clearTimeout(trailing); trailing = null; }
    lastScan = now;
    stats.scans++;
    var rows = readRows(view.flow);
    if (rows.length === 0) return;
    var old = records.find(function (record) { return record.id === view.id; });
    if (old && now - old.at < 60 * 60 * 1000 && JSON.stringify(old.rows) === JSON.stringify(rows)) return;
    var record = { id: view.id, at: now, rows: rows };
    if (!validRecord(record, now)) return;
    records = records.filter(function (item) { return item.id !== view.id; });
    records.unshift(record);
    if (persist()) {
      stats.saved++;
      mark('preview-saved');
    }
  }

  function check(force) {
    if (disposed) return;
    var shell = document.querySelector('[data-slot="root"]');
    if (shell) sawShell = true;
    else {
      // No authenticated application shell means no preview. After logout or
      // teardown purge only this scope's disposable snapshots.
      removePreview();
      if (sawShell) {
        records = [];
        try { localStorage.removeItem(KEY); } catch (_) {}
      }
      sawShell = false;
      return;
    }
    var view = currentView();
    if (!view) { activeId = null; loading = false; removePreview(); return; }
    if (activeId !== view.id) {
      activeId = view.id;
      loading = false;
      dismissed = false;
      removePreview();
    }
    var state = stateOf(view);
    if (state.kind === 'loading') {
      if (!loading) { loading = true; dismissed = false; mark('loading'); }
      if ((!preview || preview.parentElement !== view.flow) && !dismissed) showPreview(view, state.hint);
      return;
    }
    if (loading) { loading = false; mark(state.kind); }
    removePreview();
    if (state.kind === 'ready') capture(view, force);
    else if (state.kind === 'blank') {
      var before = records.length;
      records = records.filter(function (item) { return item.id !== view.id; });
      if (before !== records.length) persist();
    }
  }

  function schedule() {
    if (disposed || queued !== null) return;
    queued = setTimeout(function () { queued = null; check(false); }, 350);
  }

  function ownMutation(change) {
    var target = change.target.nodeType === 1 ? change.target : change.target.parentElement;
    if (target && target.closest && target.closest(OWN)) return true;
    var nodes = Array.from(change.addedNodes || []).concat(Array.from(change.removedNodes || []));
    return nodes.length > 0 && nodes.every(function (node) { return node.nodeType === 1 && node.matches(OWN); });
  }

  var observer = new MutationObserver(function (changes) {
    if (!changes.some(function (change) { return !ownMutation(change); })) return;
    // Do not leave an obsolete preview beside live messages for the debounce
    // interval. Removal is immediate; expensive capture remains coalesced.
    if (preview) {
      var view = currentView();
      if (!view || view.id !== activeId || stateOf(view).kind !== 'loading') removePreview();
    }
    schedule();
  });
  function onVisibility() { if (document.visibilityState === 'hidden') check(true); else schedule(); }
  function onPageHide() { check(true); }
  function onStorage(event) {
    if (event.key === SELECTED || event.key === null) schedule();
    if (event.key === null) { records = []; removePreview(); }
  }

  load();
  observer.observe(document.body || document.documentElement, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ['data-conversation-session', 'data-content-phase', 'class', 'hidden', 'aria-hidden'],
  });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', schedule);
  window.addEventListener('storage', onStorage);
  var api = window.__dshAppHistoryPreview = {
    scope: scope,
    stats: stats,
    refresh: function () { check(true); },
    dispose: function () {
      disposed = true;
      if (queued !== null) clearTimeout(queued);
      if (trailing !== null) clearTimeout(trailing);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', schedule);
      window.removeEventListener('storage', onStorage);
      removePreview();
      if (style) style.remove();
      if (window.__dshAppHistoryPreview === api) delete window.__dshAppHistoryPreview;
    },
  };
  check(false);
})();
