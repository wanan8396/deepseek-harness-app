// A real "delete conversation" entry in DSH Web's own Session menus.
//
// Archiving leaves the Session on disk; this removes it. The page cannot touch
// the guest filesystem, so the whole action goes through the shell: the bridges
// report the Session this menu belongs to, Android refuses anything the
// listing would not offer, and the page only re-renders afterwards.
//
// The menu itself stays the webpage's: this adds one `[role="menuitem"]` beside
// archive, marked with `data-dsh-app-delete` so a second pass never doubles it.
// Injected after every load; idempotent.
(function () {
  if (window.__dshAppSessionDelete) { window.__dshAppSessionDelete(); return; }

  var CHANNEL = window.DshAppSessionDelete;
  if (!CHANNEL || window.top !== window) return;

  var FAILED = '请刷新会话列表后重试。';
  var ROW = '[data-row-key^="session:"], [data-session-id]';

  // The official context menu is a portal (rc.5 and alpha.4). Use the document's marked opener
  // (also available on long press via _menuOpen) or the menu's own props. The
  // currently selected conversation can be different, so it is never a fallback.
  function owningRow(menu) {
    var nested = menu.closest(ROW);
    if (nested) return nested;
    var candidates = Array.from(document.querySelectorAll(
      '[data-row-key^="session:"][class*="_menuOpen"], [data-context-menu-trigger][aria-expanded="true"]',
    )).map(function (node) { return node.closest(ROW); }).filter(Boolean);
    return candidates.length && candidates.every(function (row) { return idOf(row) === idOf(candidates[0]); })
      ? candidates[0] : null;
  }

  function idOf(row) {
    if (!row) return '';
    var key = row.getAttribute('data-row-key') || '';
    return row.getAttribute('data-session-id') || (key.indexOf('session:') === 0 ? key.slice(8) : '');
  }

  function menuTarget(menu) {
    var key = Object.keys(menu).find(function (name) {
      return name.indexOf('__reactFiber$') === 0 || name.indexOf('__reactInternalInstance$') === 0;
    });
    for (var depth = 0, fiber = menu[key]; fiber && depth < 40; depth++, fiber = fiber.return) {
      var props = fiber.memoizedProps;
      if (!props) continue;
      var target = props.target && (props.target.value || props.target);
      var values = [target, props.value, props];
      for (var i = 0; i < values.length; i++) {
        var value = values[i];
        if (value && typeof value.sessionId === 'string' && value.sessionId) return value;
      }
    }
    return null;
  }

  function sessionFor(menu) {
    var row = owningRow(menu);
    var target = menuTarget(menu);
    var sessionId = target ? target.sessionId : idOf(row);
    if (!sessionId) return null;
    if (idOf(row) !== sessionId) {
      row = document.querySelector('[data-row-key="' + CSS.escape('session:' + sessionId) + '"]');
    }
    var label = row && row.querySelector(':scope > [data-session-title], :scope > [class$="_title"]');
    return {
      id: sessionId,
      title: (label && textOf(label)) || (target && typeof target.displayTitle === 'string' ? target.displayTitle.trim() : ''),
      opener: row && (row.querySelector('[data-context-menu-trigger][aria-expanded="true"]') || row),
    };
  }

  // Resolve the project on the native worker at confirmation time. A page can
  // stay open while sessions move, and Android's app UID cannot enumerate
  // directories created with mode 0700 by a running Root engine. Do not cache
  // that inventory or scan the entire sessions tree on every DOM mutation.
  function ask(sessionId) {
    if (!CHANNEL) return false;
    try {
      CHANNEL.postMessage(JSON.stringify({ project: '', sessionId: sessionId }));
      return true;
    } catch (e) {
      return false;
    }
  }

  var activeDialog = null;
  var pendingDelete = null;
  var sessionAdapter = null;
  var sessionList = null;
  var stopListProjection = null;
  var projectingList = false;
  var deletedIds = new Set();

  // A page opened without a selected conversation has only the root binding.
  // Project acknowledged removals through its existing observable list, with
  // no DOM surgery or persistent tombstones. Preserve every unrelated field.
  function projectDeletedIds() {
    if (projectingList || !sessionList || !deletedIds.size) return;
    var state = sessionList.getSnapshot();
    if (!state || !Array.isArray(state.ids) || !state.byId) return;
    var present = Array.from(deletedIds).filter(function (id) {
      return state.ids.indexOf(id) !== -1 || Object.prototype.hasOwnProperty.call(state.byId, id);
    });
    if (!present.length) return;
    var byId = Object.assign({}, state.byId);
    var projections = Object.assign({}, state.projectionsBySession || {});
    present.forEach(function (id) { delete byId[id]; delete projections[id]; });
    projectingList = true;
    try {
      sessionList.set(Object.assign({}, state, {
        ids: state.ids.filter(function (id) { return !deletedIds.has(id); }),
        byId: byId, projectionsBySession: projections,
      }));
    } finally { projectingList = false; }
  }

  function rememberList(source) {
    if (!source || typeof source.getSnapshot !== 'function' || typeof source.set !== 'function' ||
        typeof source.subscribe !== 'function' || (source === sessionList && stopListProjection)) return;
    var state = source.getSnapshot();
    if (!state || !Array.isArray(state.ids) || !state.byId) return;
    if (stopListProjection) stopListProjection();
    sessionList = source;
    stopListProjection = source.subscribe(projectDeletedIds);
  }
  window.addEventListener('pagehide', function () {
    if (stopListProjection) stopListProjection();
    stopListProjection = null;
  });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted && sessionList) {
      rememberList(sessionList);
      projectDeletedIds();
    }
  });

  // The renderer publishes its existing scoped Cordis context through
  // ScopeBindingContext.Provider. Reuse its Session removal notification:
  // this updates the real observable list, not a hidden or detached DOM row.
  // Keep a resolved service pair for a later deletion after clearMain removes
  // the last selected scope. A new document starts with a fresh cache.
  function resolveSessionAdapter(anchor) {
    var nodes = [anchor, document.querySelector('[data-slot="root"]'), document.querySelector('[data-slot="main"]')];
    for (var n = 0; n < nodes.length; n++) {
      var node = nodes[n];
      if (!node) continue;
      var key = Object.keys(node).find(function (name) { return name.indexOf('__reactFiber$') === 0; });
      for (var depth = 0, fiber = node[key]; fiber && depth < 80; depth++, fiber = fiber.return) {
        var props = fiber.memoizedProps;
        if (!props) continue;
        var bindings = [props.value, props.binding];
        for (var i = 0; i < bindings.length; i++) {
          var binding = bindings[i];
          if (!binding || !binding.hooks || !binding.keyedHooks || !binding.props) continue;
          try { rememberList(binding.hooks.sessions); } catch (e) {}
          if (!binding.ctx) continue;
          try {
            var sessions = binding.ctx.get('sessions');
            var workspace = binding.ctx.get('uiWorkspace');
            if (sessions && typeof sessions.handleSessionRemoved === 'function' &&
                typeof sessions.retainInfo === 'function' && sessions.list &&
                typeof sessions.list.getSnapshot === 'function' && workspace &&
                typeof workspace.clearMain === 'function') {
              rememberList(sessions.list);
              sessionAdapter = { sessions: sessions, workspace: workspace };
              return sessionAdapter;
            }
          } catch (e) {}
        }
      }
    }
    return sessionAdapter;
  }

  function settleDeletedSession(sessionId, adapter) {
    try {
      if (adapter) {
        // Read at completion, not when the confirmation opened: the person may
        // have selected another conversation while the native request ran.
        var retained = adapter.sessions.retainInfo(sessionId).getSnapshot().retainedBy;
        var current = retained && retained.mainView > 0 &&
          adapter.workspace.mainReference && adapter.workspace.mainReference.sessionId === sessionId;
        adapter.sessions.handleSessionRemoved(sessionId);
        if (current) adapter.workspace.clearMain();
      } else {
        if (!sessionList) return false;
        var row = sessionList.getSnapshot().byId[sessionId];
        // A snapshot-only fallback must not leave a deleted main reference alive.
        if (row && row.retainedBy && row.retainedBy.mainView > 0) return false;
      }
      deletedIds.add(sessionId);
      projectDeletedIds();
      return true;
    } catch (e) {
      return false;
    }
  }

  function part(parent, tag, cls, text) {
    var node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    parent.appendChild(node);
    return node;
  }

  function openDialog(session, message, heading) {
    if (activeDialog) return;
    var dialog = document.createElement('dialog');
    if (typeof dialog.showModal !== 'function') return;
    dialog.setAttribute('data-dsh-app-session-dialog', '');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'dsh-session-dialog-title');
    dialog.setAttribute('aria-describedby', session ? 'dsh-session-dialog-target dsh-session-dialog-note' : 'dsh-session-dialog-note');

    var surface = part(dialog, 'div', 'dsh-session-dialog-surface');
    var header = part(surface, 'div', 'dsh-session-dialog-header');
    part(header, 'h2', 'dsh-session-dialog-title', heading || (session ? '删除这个对话？' : '暂时无法删除对话'))
      .id = 'dsh-session-dialog-title';
    var closeIconBtn = part(header, 'button', 'dsh-session-dialog-close');
    closeIconBtn.type = 'button';
    closeIconBtn.setAttribute('aria-label', '关闭');
    var closeSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    closeGlyph(closeSvg);
    closeIconBtn.appendChild(closeSvg);
    if (session) {
      var shortId = session.id.replace(/^session-/, '').slice(0, 8) + '…';
      part(surface, 'p', 'dsh-session-dialog-target', session.title || '会话 ID · ' + shortId)
        .id = 'dsh-session-dialog-target';
    }
    part(surface, 'p', 'dsh-session-dialog-note', session
      ? '此对话将从本机永久删除，无法恢复。如需保留记录，请选择「归档」。' : message)
      .id = 'dsh-session-dialog-note';
    var status = part(surface, 'p', 'dsh-session-dialog-result');
    status.setAttribute('role', 'status');
    var actions = part(surface, 'div', 'dsh-session-dialog-actions');
    var dismiss = part(actions, 'button', 'dsh-session-dialog-cancel', session ? '取消' : '关闭');
    dismiss.type = 'button';
    dismiss.autofocus = true;
    dismiss.setAttribute('data-dsh-session-dismiss', '');
    function close() {
      if (activeDialog !== dialog) return;
      activeDialog = null;
      dialog.close();
      dialog.remove();
      if (session && session.opener) requestAnimationFrame(function () {
        if (!activeDialog && session.opener.isConnected) session.opener.focus({ preventScroll: true });
      });
    }
    dismiss.addEventListener('click', close);
    closeIconBtn.addEventListener('click', close);
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) close();
    });
    dialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      close();
    });
    dialog.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    });
    if (session) {
      var submit = part(actions, 'button', 'dsh-session-dialog-submit', '删除对话');
      submit.type = 'button';
      submit.addEventListener('click', function () {
        if (activeDialog !== dialog || pendingDelete) return;
        pendingDelete = {
          id: session.id, dialog: dialog, submit: submit, dismiss: dismiss, status: status,
          adapter: session.adapter || resolveSessionAdapter(session.opener), close: close,
        };
        submit.disabled = true;
        submit.textContent = '正在删除…';
        dismiss.textContent = '关闭';
        status.removeAttribute('data-error');
        status.textContent = '删除请求已提交，关闭此弹窗不会取消删除。';
        if (!ask(session.id)) deleteFailed(FAILED);
      });
    }
    document.body.appendChild(dialog);
    activeDialog = dialog;
    try {
      dialog.showModal();
      dismiss.focus({ preventScroll: true });
    } catch (e) {
      activeDialog = null;
      dialog.remove();
    }
  }

  function deleteFrom(menu) {
    if (activeDialog || pendingDelete) return;
    var session = sessionFor(menu);
    if (session) session.adapter = resolveSessionAdapter(menu);
    // Close the upstream menu through its normal outside-pointer handler. The
    // target and title are captured first because the handler unmounts the menu.
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    openDialog(session, '未识别到这个菜单所属的会话，请重新打开该会话的菜单后再试。');
  }

  function deleteFailed(message) {
    var request = pendingDelete;
    pendingDelete = null;
    if (activeDialog !== request.dialog) {
      openDialog(null, message);
      return;
    }
    request.submit.disabled = false;
    request.submit.textContent = '删除对话';
    request.dismiss.textContent = '取消';
    request.status.textContent = message;
    request.status.setAttribute('data-error', '');
    request.dismiss.focus({ preventScroll: true });
  }

  // Apply only this request's successful reply in-place. Reloading the document
  // re-enters Flutter's startup cover and destroys unrelated page state.
  window.__dshAppSessionDeleted = function (payload) {
    if (!pendingDelete) return;
    var value;
    try { value = typeof payload === 'string' ? JSON.parse(payload) : payload; } catch (e) {}
    if (value && value.sessionId && value.sessionId !== pendingDelete.id) return;
    if (!value || value.ok !== true || value.sessionId !== pendingDelete.id) {
      deleteFailed(value && typeof value.message === 'string' ? value.message : FAILED);
      return;
    }
    var request = pendingDelete;
    pendingDelete = null;
    if (settleDeletedSession(value.sessionId, request.adapter || resolveSessionAdapter(null))) {
      request.close();
      return;
    }
    // An unfamiliar renderer still must not turn a completed deletion into a
    // forced reload or invite another destructive attempt. Keep a close-only
    // acknowledgement; no fake removal from the page's React-owned DOM.
    if (activeDialog !== request.dialog) {
      openDialog(null, '当前列表将在下次刷新时更新。', '对话已删除');
    } else {
      request.dialog.querySelector('.dsh-session-dialog-title').textContent = '对话已删除';
      request.dialog.querySelector('.dsh-session-dialog-note').textContent = '当前列表将在下次刷新时更新。';
      request.status.textContent = '';
      request.submit.remove();
      request.dismiss.textContent = '关闭';
      request.dismiss.focus({ preventScroll: true });
    }
  };

  // The Session menu's own archive row. It must be the whole phrase: a loose
  // /归档/ test also matches the sort menu's 「隐藏已归档」, which is a filter,
  // not a Session action, and that is not where a deletion belongs.
  // Both states of the same row: an active Session offers 归档会话, an archived
  // one offers 取消归档. A deletion belongs after either.
  var ARCHIVE = /^(归档会话|取消归档|Archive (conversation|session)|Unarchive|アーカイブ|보관)$/i;

  function textOf(node) {
    return (node.textContent || '').replace(/\s+/g, ' ').trim();
  }

  // alpha.4 MenuRow appends aria-hidden ShortcutKeys to the button. Match
  // the visible action label, not textContent containing e.g. CtrlShiftA.
  function itemText(item) {
    return textOf(item.querySelector('[class*="_itemLabel"]') || item);
  }

  function archiveItem(menu) {
    var items = menu.querySelectorAll('[role="menuitem"]');
    for (var i = 0; i < items.length; i++) {
      if (items[i].hasAttribute('data-dsh-app-delete')) continue;
      if (ARCHIVE.test(itemText(items[i]))) return items[i];
    }
    return null;
  }

  // Only a Session menu offers 「复制 Session ID」/「分叉会话」; a filter or sort
  // menu does not. Requiring one of those keeps the row out of the wrong popup.
  var SESSION_MENU = /^(复制 Session ID|Copy Session ID|分叉会话|Fork|重命名|Rename|置顶会话|Pin)/i;

  function isSessionMenu(menu) {
    if (archiveItem(menu)) return true;
    var items = menu.querySelectorAll('[role="menuitem"]');
    for (var i = 0; i < items.length; i++) {
      if (SESSION_MENU.test(itemText(items[i]))) return true;
    }
    return false;
  }

  // A trash-can outline drawn into the row's existing <svg>, so the icon keeps
  // the menu's size, stroke and colour inheritance.
  function trashGlyph(svg) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var ns = 'http://www.w3.org/2000/svg';
    function el(name, attrs) {
      var node = document.createElementNS(ns, name);
      for (var key in attrs) node.setAttribute(key, attrs[key]);
      return node;
    }
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    // Lid, body and the two inner lines.
    svg.appendChild(el('path', { d: 'M4 7h16' }));
    svg.appendChild(el('path', { d: 'M10 4h4a1 1 0 0 1 1 1v2H9V5a1 1 0 0 1 1-1z' }));
    svg.appendChild(el('path', { d: 'M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12' }));
    svg.appendChild(el('path', { d: 'M10 11v6M14 11v6' }));
  }

  function closeGlyph(svg) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var ns = 'http://www.w3.org/2000/svg';
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M6 6l12 12M18 6L6 18');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.appendChild(path);
  }

  // The destructive colour: the theme's error token when it defines one, so
  // light and dark both stay legible, with a fixed red as the fallback.
  function colourDanger(entry) {
    var red = null;
    try {
      var probe = document.createElement('span');
      probe.style.color = 'var(--dsw-alias-state-error-primary, var(--dsh-color-danger, var(--color-danger, var(--error, #d92d20))))';
      probe.style.display = 'none';
      document.body.appendChild(probe);
      var resolved = getComputedStyle(probe).color;
      document.body.removeChild(probe);
      if (resolved && resolved !== 'rgba(0, 0, 0, 0)' && resolved !== 'transparent') red = resolved;
    } catch (e) {}
    var target = entry.querySelectorAll('[role], span, div');
    var nodes = [entry];
    for (var i = 0; i < target.length; i++) nodes.push(target[i]);
    for (var j = 0; j < nodes.length; j++) {
      // Only leaf-ish nodes carry the label; colouring the row too is harmless.
      nodes[j].style.color = red || '#d92d20';
      nodes[j].setAttribute('data-dsh-app-danger', '');
    }
    var svgs = entry.querySelectorAll('svg');
    for (var k = 0; k < svgs.length; k++) svgs[k].style.color = red || '#d92d20';
  }

  function decorate() {
    var menus = document.querySelectorAll('[role="menu"]');
    for (var i = 0; i < menus.length; i++) {
      var menu = menus[i];
      if (menu.querySelector('[data-dsh-app-delete]')) {
        // A re-render can keep the row but drop our inline colour; re-apply.
        var kept = menu.querySelector('[data-dsh-app-delete]');
        if (!kept.hasAttribute('data-dsh-app-danger') || !kept.querySelector('[data-dsh-app-danger]')) colourDanger(kept);
        continue;
      }
      var anchor = archiveItem(menu);
      if (!anchor) continue;
      if (!isSessionMenu(menu)) continue;
      var entry = anchor.cloneNode(true);
      entry.setAttribute('data-dsh-app-delete', '');
      entry.setAttribute('data-dsh-app-menu-action', 'delete');
      // Delete does not own the official Archive command's key binding.
      entry.removeAttribute('aria-keyshortcuts');
      entry.querySelectorAll('[class*="_shortcut"]').forEach(function (shortcut) { shortcut.remove(); });
      // Keep the menu's own styling: only the label changes.
      var labelled = entry.querySelectorAll('*');
      var replaced = false;
      for (var j = 0; j < labelled.length && !replaced; j++) {
        var node = labelled[j];
        if (node.children.length === 0 && (node.textContent || '').trim()) {
          node.textContent = '删除对话';
          replaced = true;
        }
      }
      if (!replaced) entry.textContent = '删除对话';
      // Keep the archive row's icon slot so spacing and alignment stay the
      // menu's own; only the glyph becomes a trash can.
      var icons = entry.querySelectorAll('svg');
      if (icons.length) {
        for (var k = 1; k < icons.length; k++) icons[k].remove();
        trashGlyph(icons[0]);
      }
      // Deletion is destructive: label and glyph use the error colour, taken
      // from the page's own theme variable when it has one.
      colourDanger(entry);
      entry.addEventListener(
        'click',
        function (event) {
          event.preventDefault();
          event.stopPropagation();
          var owner = event.currentTarget.closest('[role="menu"]');
          if (owner) deleteFrom(owner);
        },
        true,
      );
      if (anchor.parentElement) anchor.parentElement.insertBefore(entry, anchor.nextSibling);
    }
  }

  var queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () {
      queued = false;
      if (!sessionAdapter || !sessionList) resolveSessionAdapter(null);
      decorate();
    });
  }

  window.__dshAppSessionDelete = schedule;
  new MutationObserver(schedule).observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['role', 'aria-hidden', 'hidden', 'style'],
  });
  schedule();
})();
