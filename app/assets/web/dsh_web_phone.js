// DSH Web on a touch screen: behaviour that CSS alone can't give the drawer
// layout in dsh_web_phone.css. Injected by dsh-app's WebView page after every
// load; idempotent. Exposes window.__dshApp for the app's own buttons.
//
// The drawer is the app's, not the official sidebar's toggle: the official
// sidebar stays expanded underneath and the drawer only slides
// (html[data-dsh-app-layout="drawer"] + the app's data-dsh-app-drawer on the
// frame). Toggling the official one swaps the icon rail for the full sidebar
// — every conversation row mounted, styled and laid out in the frame the
// drawer starts to move, then the grid's column animating under it — which
// is what made opening and closing the drawer stutter. Kept expanded, opening
// is one transform on the compositor.
(function () {
  if (window.__dshApp) return;
  var OPEN = 'data-dsh-app-drawer';

  // The app picks the layout from the frame width (web_view_page.dart) and
  // keeps it current through rotations and resizes. Below 768px DSH 0.2.2 on
  // has a drawer of its own and ties `inert` on the page and the sidebar to its
  // state, so nothing can slide over it: the app's buttons drive that one.
  function drawer() {
    if (document.documentElement.getAttribute('data-dsh-app-layout') !== 'drawer') return false;
    var f = frame();
    return !f || !f.hasAttribute('data-sidebar-drawer');
  }

  function frame() {
    return document.querySelector('[data-slot="root"] > [class*="_frame"]');
  }
  // The official sidebar: expanded, or folded into its icon rail.
  function expanded() {
    var f = frame();
    return !!f && !f.hasAttribute('data-sidebar-collapsed');
  }
  // A right panel (files, terminal…) shares the row: the official layout
  // folds the sidebar for it, and so does the drawer once it closes.
  function rightPanel() {
    var f = frame();
    return !!f && !f.hasAttribute('data-rightbar-collapsed');
  }
  // The toggle is the icon button in the sidebar's logo row, in both the rail
  // and the expanded state (its label is localized, so find it by place).
  function toggleButton() {
    return document.querySelector(
      '[data-slot="sidebar"] [class*="_logoRow"] button[class*="_iconButton"]'
    );
  }
  // The official drawer autofocuses its toggle while the column is sliding
  // open. A keyboard-originated focus makes Tooltip measure the still
  // off-screen anchor and clamp its bubble to the left margin, over New
  // Session. On a touch drawer that hint is not actionable: the scrim and
  // swipe close it. Suppress only the toggle's own non-pinned portal tooltip
  // while the drawer is up; its aria-label keeps the button accessible.
  function suppressToggleTooltip(menu) {
    var html = document.documentElement;
    var active = html.hasAttribute('data-dsh-app-lite') &&
      html.getAttribute('data-dsh-app-layout') === 'drawer' && sidebarOpen();
    var hide = false;
    if (active && menu.getAttribute('role') === 'tooltip' && !menu.hasAttribute('data-pinned')) {
      var toggle = toggleButton();
      var label = toggle && toggle.getAttribute('aria-label');
      // Tooltip renders the text in its label span and may append shortcut
      // keycaps; compare the label itself so a longer, unrelated tooltip is
      // never mistaken for the toggle's.
      var labelNode = menu.querySelector('[class*="_label"]');
      var text = String((labelNode || menu).textContent || '').trim();
      var owns = menu.closest('[data-slot="sidebar"]') ||
        (menu.parentElement === document.body && menu.hasAttribute('data-portal'));
      hide = !!owns && !!label && text === label;
    }
    if (hide) {
      if (!menu.hasAttribute('data-dsh-app-suppress-tooltip')) menu.setAttribute('data-dsh-app-suppress-tooltip', '');
    } else if (menu.hasAttribute('data-dsh-app-suppress-tooltip')) {
      menu.removeAttribute('data-dsh-app-suppress-tooltip');
    }
  }
  function syncToggleTooltips() {
    var tooltips = document.querySelectorAll('[role="tooltip"]');
    for (var i = 0; i < tooltips.length; i++) suppressToggleTooltip(tooltips[i]);
  }
  var toggling = false;
  function setExpanded(open) {
    if (expanded() === open) return;
    var b = toggleButton();
    if (!b) return;
    toggling = true;
    try {
      b.click();
    } finally {
      toggling = false;
    }
  }

  function sidebarOpen() {
    if (!drawer()) return expanded();
    var f = frame();
    return !!f && f.hasAttribute(OPEN);
  }
  function setSidebar(open) {
    // The official layout (tablets): its own sidebar, its own toggle.
    if (!drawer()) return setExpanded(open);
    var f = frame();
    if (!f || f.hasAttribute(OPEN) === open) return;
    if (open) {
      // Folded for a right panel, or not yet expanded: expand first (the
      // one time the rows mount), then slide.
      setExpanded(true);
      f.setAttribute(OPEN, '');
      moveKeyboardFocus(true);
    } else {
      f.removeAttribute(OPEN);
      // Folded behind the slide, where it can't be seen.
      if (rightPanel()) setTimeout(function () { if (!sidebarOpen()) setExpanded(false); }, 360);
    }
    syncToggleTooltips();
  }
  function headerOpener() {
    return document.querySelector('[data-shell-leading] [data-sidebar-opener]');
  }
  var fallbackOpener = null;
  function syncHeaderOpener() {
    var html = document.documentElement;
    var active = html.hasAttribute('data-dsh-app-lite') &&
      html.getAttribute('data-dsh-app-layout') === 'drawer' && drawer() && frame() && !headerOpener();
    var nativeToggle = active && toggleButton();
    if (!nativeToggle || !document.body) {
      if (fallbackOpener) { fallbackOpener.remove(); fallbackOpener = null; }
      return;
    }
    if (!fallbackOpener) {
      var svg = nativeToggle.querySelector('svg');
      if (!svg) return;
      fallbackOpener = document.createElement('button');
      fallbackOpener.type = 'button';
      fallbackOpener.setAttribute('data-dsh-app-sidebar-control', '');
      fallbackOpener.setAttribute('data-sidebar-opener', '');
      fallbackOpener.appendChild(svg.cloneNode(true));
      fallbackOpener.addEventListener('click', function () { setSidebar(!sidebarOpen()); });
      document.body.appendChild(fallbackOpener);
    }
    if (fallbackOpener.className !== nativeToggle.className) fallbackOpener.className = nativeToggle.className;
    var label = /^en(?:-|$)/i.test(html.lang || '') ? 'Open sidebar' : '打开侧边栏';
    if (fallbackOpener.getAttribute('aria-label') !== label) {
      fallbackOpener.setAttribute('aria-label', label);
      fallbackOpener.title = label;
    }
    var open = sidebarOpen();
    if (fallbackOpener.hidden !== open) fallbackOpener.hidden = open;
  }
  function moveKeyboardFocus(open) {
    if (!open || document.activeElement !== toggleButton()) return;
    var f = frame();
    if (f && f.hasAttribute('data-sidebar-drawer')) return;
    var opener = headerOpener();
    if (opener) opener.focus({ preventScroll: true });
  }
  // Route the native header opener before the layout's own toggle. The
  // original element, label, icon and focus behavior are unchanged; only its
  // phone-layout target is the same drawer as the sidebar's close control.
  // The official close button remains entirely upstream.
  document.addEventListener('click', function (e) {
    if (!document.documentElement.hasAttribute('data-dsh-app-lite') || !window.__dshApp) return;
    var b = e.target && e.target.closest && e.target.closest('[data-shell-leading] [data-sidebar-opener]');
    if (!b || e.defaultPrevented || !drawer()) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    setSidebar(!sidebarOpen());
  }, true);

  // Ready for the drawer: the official sidebar expanded underneath (unless a
  // right panel needs its track), the drawer closed. Again whenever the
  // layout changes (rotation, a resize across the official breakpoint, which
  // folds the sidebar again).
  var settleTimer = 0;
  function settle(tries) {
    clearTimeout(settleTimer);
    if (!drawer()) return;
    var f = frame();
    if (!f || !toggleButton()) {
      if (tries > 0) settleTimer = setTimeout(function () { settle(tries - 1); }, 200);
      return;
    }
    if (!f.hasAttribute(OPEN)) setExpanded(!rightPanel());
  }
  settle(50);

  // The official toggle inside the open drawer closes the drawer: folding
  // the sidebar into its rail would only show the rail in the drawer.
  document.addEventListener(
    'click',
    function (e) {
      // Suppress the click generated by a claimed swipe before any drawer
      // button or row handler sees it. Bridge-generated clicks have detail=0.
      if (e.detail > 0 && Date.now() < swipeClickUntil) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (toggling || !drawer() || !e.target || !e.target.closest) return;
      var b = e.target.closest('[data-slot="sidebar"] [class*="_logoRow"] button[class*="_iconButton"]');
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      setSidebar(!sidebarOpen());
    },
    true
  );

  // A touch beside the open drawer closes it when it lifts and goes no
  // further (the page under the scrim must not react; a drag on the scrim
  // doesn't scroll it either, as on a native drawer). Judged by position,
  // not by event target: on Android a tap on the scrim doesn't reliably
  // target it.
  var pending = false;
  var swallowClick = false;
  function outsideDrawer(e) {
    if (!drawer() || !sidebarOpen()) return false;
    var f = frame();
    var side = f.querySelector('[class*="_sidebarCol"]');
    if (!side || e.clientX <= side.getBoundingClientRect().right) return false;
    // On the scrim (the drawer's column) or what lies under it; a menu or a
    // dialog over the scrim (a row's more menu reaches past the drawer's
    // edge) isn't outside.
    var t = e.target;
    return t === side || (f.contains(t) && !side.contains(t));
  }
  document.addEventListener(
    'pointerdown',
    function (e) {
      if (!outsideDrawer(e)) return;
      e.preventDefault();
      e.stopPropagation();
      pending = true;
    },
    true
  );
  function lifted(e) {
    if (!pending) return;
    pending = false;
    e.stopPropagation();
    // The click that follows the lift goes nowhere either.
    swallowClick = true;
    setTimeout(function () { swallowClick = false; }, 400);
    setSidebar(false);
  }
  document.addEventListener('pointerup', lifted, true);
  document.addEventListener('pointercancel', lifted, true);
  ['mousedown', 'mouseup', 'touchend'].forEach(function (type) {
    document.addEventListener(
      type,
      function (e) {
        if (pending || swallowClick) e.stopPropagation();
      },
      true
    );
  });
  document.addEventListener(
    'click',
    function (e) {
      // The app's own click on the official toggle.
      if (toggling) return;
      if (swallowClick) {
        swallowClick = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!drawer() || !sidebarOpen()) return;
      // Picking a destination closes the drawer; menus and row actions don't.
      var side = frame().querySelector('[class*="_sidebarCol"]');
      if (!side || !side.contains(e.target)) return;
      if (e.target.closest('[class*="_rowActions"], [aria-haspopup], [aria-expanded]')) return;
      var dest = e.target.closest(
        '[role="treeitem"][class*="_sessionRow"], button[class*="_newSession"], button[class*="_brand"], button[class*="_panelRow"]'
      );
      if (dest) setTimeout(function () { setSidebar(false); }, 80);
    },
    true
  );

  // Touch navigation uses the same drawer and Back actions as the buttons.
  // Claim only horizontal single-finger drags. Leave vertical scrolling,
  // text selection and viewer gestures alone; the shell disables page zoom.
  var swipe = null;
  var swipeClickUntil = 0;
  var swipeSlop = 12;
  var swipeDistance = 64;
  var swipeRatio = 1.5;

  function selectionActive() {
    var selection = window.getSelection && window.getSelection();
    return !!selection && !selection.isCollapsed;
  }
  function ownsHorizontalTouch(target) {
    if (!target || !target.closest) return true;
    if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
      '[role="slider"], [role="scrollbar"], [role="tablist"], canvas, video, audio, iframe, ' +
      '.xterm, .monaco-editor, .cm-editor, [draggable="true"], [data-dsh-no-swipe]')) return true;
    for (var el = target; el && el !== document.documentElement; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowX)) return true;
    }
    return false;
  }
  function backTarget() {
    return typeof window.__dshAppBack === 'function' ? window.__dshAppBack(true) : 'none';
  }
  function swipeContext() {
    var f = frame();
    if (!f || document.documentElement.getAttribute('data-dsh-app-layout') !== 'drawer') return null;
    return { frame: f, open: sidebarOpen(), back: backTarget() };
  }
  function sameSwipeContext(s) {
    var now = swipeContext();
    return now && now.frame === s.context.frame && now.open === s.context.open && now.back === s.context.back;
  }
  function touchFor(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i];
    return null;
  }
  function swipeAction(context, dx) {
    // An overlay owns navigation, even when a drawer is open underneath it.
    if (context.back === 'layer' || context.back === 'popup') return dx > 0 ? 'back' : null;
    if (context.open) return dx < 0 ? 'close' : null;
    if (dx < 0) return null;
    return context.back === 'none' ? 'open' : 'back';
  }
  function cancelSwipe() {
    if (swipe && swipe.action) swipeClickUntil = Date.now() + 450;
    swipe = null;
  }
  document.addEventListener('touchstart', function (e) {
    // A new deliberate touch is not the click left over from the last swipe.
    swipeClickUntil = 0;
    cancelSwipe();
    if (e.defaultPrevented || e.touches.length !== 1 || selectionActive() || ownsHorizontalTouch(e.target)) return;
    var context = swipeContext();
    if (!context) return;
    var touch = e.touches[0];
    swipe = { id: touch.identifier, x: touch.clientX, y: touch.clientY, at: Date.now(), context: context, action: null };
  }, { capture: true, passive: true });
  document.addEventListener('touchmove', function (e) {
    var s = swipe;
    if (!s) return;
    var touch = touchFor(e.touches, s.id);
    if (e.touches.length !== 1 || !touch || e.defaultPrevented || !e.cancelable || selectionActive()) return cancelSwipe();
    var dx = touch.clientX - s.x, dy = touch.clientY - s.y;
    if (!s.action) {
      // Long presses and a gesture that starts vertically stay with the page,
      // even if the finger turns sideways later.
      if (Date.now() - s.at > 450) return cancelSwipe();
      if (Math.max(Math.abs(dx), Math.abs(dy)) < swipeSlop) return;
      if (Math.abs(dx) < Math.abs(dy) * swipeRatio) return cancelSwipe();
      s.action = swipeAction(s.context, dx);
      if (!s.action) return cancelSwipe();
    }
    e.preventDefault();
    e.stopPropagation();
  }, { capture: true, passive: false });
  document.addEventListener('touchend', function (e) {
    var s = swipe;
    if (!s) return;
    var touch = touchFor(e.changedTouches, s.id);
    cancelSwipe();
    if (!s.action) return;
    // Claiming a drag suppresses its click even when it ends short or reverses.
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    if (!touch || e.touches.length || Date.now() - s.at > 1000 || !sameSwipeContext(s)) return;
    var dx = touch.clientX - s.x, dy = touch.clientY - s.y;
    if (Math.abs(dx) < swipeDistance || Math.abs(dx) < Math.abs(dy) * swipeRatio || swipeAction(s.context, dx) !== s.action) return;
    if (s.action === 'close') setSidebar(false);
    else if (s.action === 'open') setSidebar(true);
    else if (typeof window.__dshAppBack === 'function') window.__dshAppBack();
  }, { capture: true, passive: false });
  document.addEventListener('touchcancel', cancelSwipe, { capture: true, passive: true });
  window.addEventListener('resize', cancelSwipe, { passive: true });
  window.addEventListener('pagehide', cancelSwipe, { passive: true });
  document.addEventListener('visibilitychange', cancelSwipe);

  // The app offsets <body> under its floating bar; <html> shows above it, so
  // keep it the page colour (light/dark switches included). The layout the
  // app sets on <html> readies the drawer.
  function syncBackground() {
    // A load can finish before <body> exists (the injection then ran without
    // it and must not stop here: window.__dshApp below marks it done).
    if (!document.body) return;
    var bg = getComputedStyle(document.body).backgroundColor;
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && document.documentElement.style.backgroundColor !== bg) {
      document.documentElement.style.backgroundColor = bg;
    }
  }
  syncBackground();
  var layout = document.documentElement.getAttribute('data-dsh-app-layout');
  new MutationObserver(function () {
    syncBackground();
    var now = document.documentElement.getAttribute('data-dsh-app-layout');
    if (now === layout) return;
    layout = now;
    // Leaving the drawer layout: nothing of the app's stays on the frame.
    if (now !== 'drawer') {
      var f = frame();
      if (f) f.removeAttribute(OPEN);
    }
    // After the official layout has measured the new width.
    settleTimer = setTimeout(function () { settle(10); }, 300);
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'data-theme', 'data-color-scheme', 'data-dsh-app-layout'],
  });
  var watch = { attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-scheme'] };
  function watchBody() {
    syncBackground();
    new MutationObserver(syncBackground).observe(document.body, watch);
  }
  if (document.body) watchBody();
  else document.addEventListener('DOMContentLoaded', watchBody);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
    setTimeout(syncBackground, 50);
  });

  // rc2 portals have three explicit links: position-anchor, contextual
  // anchorPoint (a zero-size named span), and tooltip aria-describedby. Resolve
  // those contracts, never the first menu/dialog or a localized label.
  var accountMenuQueued = false;
  var contextTriggers = new WeakMap();
  var contextPresses = new WeakMap();
  var pendingContextPress = null;
  var contextPressGeneration = 0;
  // Official content that owns a named-anchor portal. Every official region
  // publishes a data-slot, so the app places any portal anchored inside one:
  // a fixed list of regions kept missing new panels (the environment row, the
  // hero workspace chip, file deliverables…) and their menus landed in the
  // page corner. Portals whose anchor is not in official content stay upstream.
  var MENU_ANCHOR_SCOPE = '[data-slot]';
  document.addEventListener('contextmenu', function (event) {
    var generation = ++contextPressGeneration;
    // A long press can open the official context menu anywhere in official
    // content: a sidebar row, but also a file path in the preview panel. Bind
    // the host region and the exact press point; the menu still belongs to the
    // webpage and this never consumes the event or picks an action.
    var row = event.target && event.target.closest && event.target.closest('[data-slot]');
    pendingContextPress = null;
    if (!row || event.target.closest('[data-context-menu-trigger]')) return;
    var rect = row.getBoundingClientRect();
    var x = event.clientX, y = event.clientY;
    if (x === 0 && y === 0) { x = rect.left; y = rect.bottom; }
    var before = new Set(document.querySelectorAll('body > [data-context-menu]'));
    // Observe the official dispatch after its own handler. Never consume the
    // event, open a menu or select/delete a row on the page's behalf.
    requestAnimationFrame(function () {
      if (generation !== contextPressGeneration || !event.defaultPrevented || !row.isConnected) return;
      pendingContextPress = { row: row, x: x, y: y, dx: x - rect.left, dy: y - rect.top, before: before, at: Date.now() };
      scheduleAccountMenu();
    });
  }, true);
  function portalSet(menu, prop, value) {
    if (menu.style.getPropertyValue(prop) !== value) menu.style.setProperty(prop, value);
  }
  // CSS anchor positioning is an inline declaration on the portal and its
  // anchor. Read the authored declaration as well: a browser that does not
  // expose the property through CSSStyleDeclaration must still be placed here.
  function declaredStyle(el, prop) {
    var value = el.style.getPropertyValue(prop) || el.style[prop.replace(/-([a-z])/g, function (_, c) {
      return c.toUpperCase();
    })] || '';
    if (!value) {
      var match = new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+)').exec(el.getAttribute('style') || '');
      if (match) value = match[1];
    }
    return String(value).trim();
  }
  function portalPlace(menu, a, bounds, side, align, gap, submenu) {
    var above = Math.max(0, Math.min(a.top - gap, bounds.bottom) - bounds.top);
    var below = Math.max(0, bounds.bottom - Math.max(a.bottom + gap, bounds.top));
    var needed = Math.min(menu.scrollHeight, 160);
    var sidebarContext = menu.hasAttribute('data-dsh-app-sidebar-menu') && menu.hasAttribute('data-context-menu');
    if (sidebarContext) {
      // A constrained card's scrollHeight omits rows hidden in its independently
      // scrolling viewport. Include that missing height as well as the pinned
      // archive/delete footer; 160px only fitted the first few session actions.
      var viewport = menu.querySelector(':scope > [class*="_viewport"]');
      needed = Math.max(menu.scrollHeight, menu.getBoundingClientRect().height);
      if (viewport) needed += Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    }
    var up = side === 'top' ? above >= needed || above >= below : below < needed && above > below;
    var horizontal = side === 'right' || side === 'left';
    var page = submenu === 'page';
    // Session actions may straddle their trigger when neither side alone fits.
    // Use the whole safe viewport and clamp below, rather than squeezing the
    // main rows above the footer. Only a genuinely short viewport must scroll.
    var height = horizontal || submenu || sidebarContext ? bounds.bottom - bounds.top : up ? above : below;
    portalSet(menu, '--dsh-app-account-menu-height', Math.max(0, height) + 'px');
    portalSet(menu, '--dsh-app-account-menu-width', Math.max(0, bounds.right - bounds.left) + 'px');
    var r = menu.getBoundingClientRect();
    var left = align === 'end' ? a.right - r.width : align === 'center' ? (a.left + a.right - r.width) / 2 : a.left;
    var top = up ? a.top - r.height - gap : a.bottom + gap;
    if (horizontal || submenu) {
      left = page ? a.left : side === 'left' ? a.left - r.width - gap : a.right + gap;
      if (!page && left + r.width > bounds.right && a.left - r.width - gap >= bounds.left) left = a.left - r.width - gap;
      top = a.top + (submenu && !page ? parseFloat(menu.style.getPropertyValue('--dsh-submenu-row-offset')) || 0 : 0);
    }
    left = Math.max(bounds.left, Math.min(left, bounds.right - r.width));
    top = Math.max(bounds.top, Math.min(top, bounds.bottom - r.height));
    // A transformed body can be the fixed containing block. Convert measured
    // viewport coordinates back to that block, without changing the body/root.
    var positioned = getComputedStyle(menu);
    var offsetX = r.left - (parseFloat(positioned.left) || 0);
    var offsetY = r.top - (parseFloat(positioned.top) || 0);
    portalSet(menu, '--dsh-app-account-menu-left', (left - offsetX) + 'px');
    portalSet(menu, '--dsh-app-account-menu-top', (top - offsetY) + 'px');
  }
  // Bind one official long press to the menu it opened: a fresh portal absent
  // from the press snapshot whose named anchor sits on the press point.
  function pressFor(menu, anchor) {
    var press = contextPresses.get(menu);
    if (press) {
      if (press.row && press.row.isConnected) return press;
      contextPresses.delete(menu);
      return null;
    }
    var pending = pendingContextPress;
    if (!pending || pending.before.has(menu)) return null;
    if (!anchor) {
      // Some long-press menus publish no named anchor at all: accept the fresh
      // portal the press produced, within a short window.
      if (Date.now() - (pending.at || 0) > 1500) return null;
      contextPresses.set(menu, pending);
      pendingContextPress = null;
      return pending;
    }
    var left = parseFloat(declaredStyle(anchor, 'left'));
    var top = parseFloat(declaredStyle(anchor, 'top'));
    if (!Number.isFinite(left) || !Number.isFinite(top) ||
        Math.abs(left - pending.x) >= 2 || Math.abs(top - pending.y) >= 2) return null;
    contextPresses.set(menu, pending);
    pendingContextPress = null;
    return pending;
  }
  function accountMenuLayout() {
    // Also re-evaluate the autofocus tooltip when a frame attribute changes
    // (official drawer open/closed, layout switch, rotation), not only on
    // body childList mutations.
    syncToggleTooltips();
    var html = document.documentElement;
    var active = html.hasAttribute('data-dsh-app-lite') &&
      html.getAttribute('data-dsh-app-layout') === 'drawer';
    var anchors = active ? document.querySelectorAll('[style*="anchor-name"]') : [];
    var menus = document.querySelectorAll('body > [data-anchor-side], body > [role="menu"], body > [role="dialog"][style*="position-anchor"], body > [role="tooltip"][data-portal], [data-dsh-app-anchor-popup]');
    var s = getComputedStyle(html), edge = 8;
    var vv = window.visualViewport;
    var bounds = {
      left: Math.max(vv ? vv.offsetLeft : 0, parseFloat(s.getPropertyValue('--dsh-app-inset-left')) || 0) + edge,
      right: Math.min(vv ? vv.offsetLeft + vv.width : innerWidth, innerWidth - (parseFloat(s.getPropertyValue('--dsh-app-inset-right')) || 0)) - edge,
      top: Math.max(vv ? vv.offsetTop : 0, parseFloat(s.getPropertyValue('--dsh-app-safe-top')) || 0) + edge,
      bottom: Math.min(vv ? vv.offsetTop + vv.height : innerHeight, innerHeight - (parseFloat(s.getPropertyValue('--dsh-app-safe-bottom')) || 0)) - edge,
    };
    for (var i = 0; i < menus.length; i++) {
      var menu = menus[i], anchor = null, trigger = null;
      var tooltip = menu.getAttribute('role') === 'tooltip';
      if (tooltip) suppressToggleTooltip(menu);
      var submenu = menu.getAttribute('data-submenu-layout');
      var name = declaredStyle(menu, 'position-anchor') || declaredStyle(menu, '--dsh-submenu-parent');
      for (var j = 0; active && name && j < anchors.length; j++) {
        var names = declaredStyle(anchors[j], 'anchor-name').split(',');
        if (names.some(function (entry) { return entry.trim() === name; })) { anchor = anchors[j]; break; }
      }
      if (active && tooltip && menu.id) {
        var described = document.querySelectorAll('[data-composer-stat][aria-describedby], [data-composer-stat] [aria-describedby]');
        for (var d = 0; d < described.length; d++) {
          if ((described[d].getAttribute('aria-describedby') || '').split(/\s+/).indexOf(menu.id) >= 0) { anchor = described[d]; break; }
        }
      }
      var pressedPoint = pressFor(menu, anchor);
      if (anchor && menu.hasAttribute('data-context-menu')) {
        // ContextMenuButton passes rect.left/bottom as anchorPoint. The named
        // span is in shell.overlay, not next to the clicked row. Bind only the
        // exact expanded trigger matching that point; retain it while scrolling.
        trigger = contextTriggers.get(menu);
        if (!trigger || !trigger.isConnected) {
          var candidates = document.querySelectorAll(
            MENU_ANCHOR_SCOPE.split(', ').map(function (scope) {
              return scope + ' [data-context-menu-trigger][aria-expanded="true"]';
            }).join(', ')
          );
          var x = parseFloat(anchor.style.left), y = parseFloat(anchor.style.top);
          var matched = [];
          for (var c = 0; c < candidates.length; c++) {
            var cr = candidates[c].getBoundingClientRect();
            if (Math.abs(cr.left - x) < 2 && Math.abs(cr.bottom - y) < 2) matched.push(candidates[c]);
          }
          trigger = matched.length === 1 ? matched[0] : null;
          if (trigger) contextTriggers.set(menu, trigger);
        }
        var press = pressedPoint;
        if (!trigger && press) {
          trigger = press.row;
          if (!trigger.isConnected) contextPresses.delete(menu);
        }
        anchor = trigger;
      }
      // A context menu whose named anchor is a zero-size point (or is absent
      // after a long press) is placed at the press point itself.
      if (!anchor && pressedPoint && pressedPoint.row && pressedPoint.row.isConnected) anchor = pressedPoint.row;
      var scope = anchor && anchor.closest(MENU_ANCHOR_SCOPE + ', [data-dsh-app-anchor-popup]');
      if (!trigger && anchor && !tooltip && !submenu) trigger = anchor.matches('[aria-haspopup]') ? anchor : anchor.querySelector('[aria-haspopup]');
      // ContextMeter is a sibling of the stats slot, not data-composer-stat.
      // Its independent named anchor and dialog trigger must both match.
      var contextMeter = anchor && /^--dsh-context-/.test(name) && menu.getAttribute('role') === 'dialog' &&
        anchor.closest('[data-composer-dock]') && trigger && trigger.getAttribute('aria-haspopup') === 'dialog';
      if (contextMeter) scope = anchor;
      // PermissionSelect's portal is outside its composer slot. Unlike Menu's
      // other callers its button exposes open state only through the chevron.
      var permission = anchor && /^--dsh-menu-trigger-/.test(name) && menu.getAttribute('role') === 'menu' &&
        menu.getAttribute('data-anchor-side') === 'top' && anchor.closest('[data-slot="conversation.input.permission"]') &&
        anchor.querySelector('button[class*="_trigger"] [class*="_chevron"]');
      if (permission) scope = anchor;
      // Settings preferences use the same named Menu portal as the composer,
      // but live in the settings modal, outside the conversation/sidebar slots.
      // Bind the exact expanded button; never fall back to a visible menu.
      var settingsMenu = anchor && /^--dsh-menu-trigger-/.test(name) && menu.getAttribute('role') === 'menu' &&
        anchor.closest('[data-shortcut-modal="settings"]') && trigger && trigger.getAttribute('aria-haspopup') === 'menu';
      if (settingsMenu) scope = anchor;
      var closing = /^(dismiss|replace)$/.test(menu.getAttribute('data-menu-phase') || '');
      var a = anchor && anchor.getBoundingClientRect();
      var pressed = pressedPoint;
      if (pressed && (!a || a.width <= 0 || a.height <= 0 || anchor === pressed.row)) {
        a = { left: pressed.x, right: pressed.x + 1, top: pressed.y, bottom: pressed.y + 1, width: 1, height: 1 };
      } else if (a && pressed) {
        var px = a.left + pressed.dx, py = a.top + pressed.dy;
        a = { left: px, right: px + 1, top: py, bottom: py + 1, width: 1, height: 1 };
      }
      if (!active || !scope || anchor.closest('[inert],[hidden]') ||
          (trigger && trigger.getAttribute('aria-expanded') === 'false' && !closing) || getComputedStyle(menu).display === 'none' ||
          !a || a.width <= 0 || a.height <= 0 || a.right <= bounds.left || a.left >= bounds.right || a.bottom <= bounds.top || a.top >= bounds.bottom) {
        menu.removeAttribute('data-dsh-app-account-menu');
        menu.removeAttribute('data-dsh-app-sidebar-menu');
        menu.removeAttribute('data-dsh-app-anchor-popup');
        menu.removeAttribute('data-dsh-app-context-popup');
        continue;
      }
      if (!menu.hasAttribute('data-dsh-app-anchor-popup')) menu.setAttribute('data-dsh-app-anchor-popup', '');
      if (contextMeter && !menu.hasAttribute('data-dsh-app-context-popup')) menu.setAttribute('data-dsh-app-context-popup', '');
      if (!contextMeter) menu.removeAttribute('data-dsh-app-context-popup');
      if (anchor.closest('[data-slot="sidebar"]') && !menu.hasAttribute('data-dsh-app-sidebar-menu')) menu.setAttribute('data-dsh-app-sidebar-menu', '');
      if (trigger && trigger.hasAttribute('data-signed-out') && !menu.hasAttribute('data-dsh-app-account-menu')) menu.setAttribute('data-dsh-app-account-menu', '');
      portalPlace(menu, a, bounds, submenu ? 'right' : menu.getAttribute('data-anchor-side') || menu.getAttribute('data-side') || 'top',
        tooltip ? menu.getAttribute('data-align') || 'center' : menu.getAttribute('data-anchor-align') || 'start', tooltip || contextMeter ? 8 : 4, submenu);
    }
  }
  function scheduleAccountMenu() {
    if (accountMenuQueued) return;
    accountMenuQueued = true;
    requestAnimationFrame(function () { accountMenuQueued = false; syncHeaderOpener(); accountMenuLayout(); });
  }
  new MutationObserver(scheduleAccountMenu).observe(document.documentElement, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ['style', 'class', 'role', 'aria-expanded', 'aria-describedby', 'data-submenu-layout', 'data-anchor-side', 'data-anchor-align', 'inert', 'hidden', 'data-dsh-app-layout', 'data-dsh-app-lite', 'data-dsh-app-drawer', 'data-sidebar-drawer', 'data-sidebar-collapsed'],
  });
  // Mark the autofocus tooltip synchronously on insertion, before its
  // ResizeObserver makes it visible, so the stale bubble never paints.
  if (document.body) {
    new MutationObserver(function () {
      // The window can be closing while queued mutations still deliver.
      if (document && document.body) syncToggleTooltips();
    }).observe(document.body, { childList: true });
  } else {
    document.addEventListener('DOMContentLoaded', function () { syncToggleTooltips(); });
  }
  syncToggleTooltips();
  document.addEventListener('scroll', scheduleAccountMenu, { capture: true, passive: true });
  document.addEventListener('transitionend', scheduleAccountMenu, { passive: true });
  window.addEventListener('resize', scheduleAccountMenu, { passive: true });
  window.addEventListener('pageshow', scheduleAccountMenu, { passive: true });
  document.addEventListener('visibilitychange', scheduleAccountMenu);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleAccountMenu, { passive: true });
  scheduleAccountMenu();

  // On the phone layout the right panel is fullscreen. Its built-in guide
  // ("开始") is a launcher, not the place to land after closing the file or
  // document the person opened from a conversation. If the active content
  // tab is closed and only the guide remains, use the official collapse
  // button so the conversation underneath is shown again.
  var rightClosePending = 0;
  var rightCloseTimer = 0;
  var rightContextTab = null;
  function isGuideTab(tab) {
    return !!(tab && tab.querySelector('[data-dockkit-tab-title] svg[class*="_titleIcon"]'));
  }
  function checkRightClose() {
    rightCloseTimer = 0;
    if (!rightClosePending) return;
    var panel = document.querySelector('[data-sidebar-right-session][data-sidebar-right-open]');
    if (!panel) {
      rightClosePending = 0;
      return;
    }
    var tabs = panel.querySelectorAll('[data-dockkit-tab]');
    if (tabs.length === 1) {
      var active = panel.querySelector('[data-dockkit-tab][aria-selected="true"]');
      if (isGuideTab(active)) {
        var toggle = panel.querySelector('[data-sidebar-right-toggle]');
        rightClosePending = 0;
        if (toggle) toggle.click();
        return;
      }
    }
    if (Date.now() - rightClosePending > 600) {
      rightClosePending = 0;
      return;
    }
    rightCloseTimer = setTimeout(checkRightClose, 30);
  }
  function rememberRightClose(tab) {
    var html = document.documentElement;
    if (!html.hasAttribute('data-dsh-app-lite') || html.getAttribute('data-dsh-app-layout') !== 'drawer') return;
    if (!tab || isGuideTab(tab) || tab.getAttribute('aria-selected') !== 'true') return;
    rightClosePending = Date.now();
    if (rightCloseTimer) clearTimeout(rightCloseTimer);
    rightCloseTimer = setTimeout(checkRightClose, 0);
  }
  document.addEventListener('click', function (e) {
    if (!document.documentElement.hasAttribute('data-dsh-app-lite') || !e.target || !e.target.closest) return;
    var close = e.target.closest('[data-dockkit-tab-close]');
    if (close) {
      rememberRightClose(close.closest('[data-dockkit-tab]'));
      return;
    }
    if (e.target.closest('[data-dockkit-menu-close]')) {
      rememberRightClose(rightContextTab);
      rightContextTab = null;
    }
  }, true);
  document.addEventListener('contextmenu', function (e) {
    if (!document.documentElement.hasAttribute('data-dsh-app-lite') || !e.target || !e.target.closest) return;
    var tab = e.target.closest('[data-dockkit-tab]');
    if (tab) rightContextTab = tab;
  }, true);

  window.__dshApp = {
    toggleSidebar: function () { setSidebar(!sidebarOpen()); },
    closeSidebar: function () { setSidebar(false); },
    sidebarOpen: sidebarOpen,
  };
})();
