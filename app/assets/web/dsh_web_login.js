// A computer Host's anonymous login page: fit the whole sign-in card into the
// WebView without normal vertical scrolling, while keeping the page's own
// login, pairing and validation behavior untouched. The app shows its own
// localized back control after this script reports "login".
(function () {
  'use strict';

  function report(state) {
    try {
      if (window.DshAppLogin) window.DshAppLogin.postMessage(state);
    } catch (_) {}
  }

  if (window.__dshAppLoginFit) return;
  window.__dshAppLoginFit = true;

  var card = document.getElementById('auth-card');
  if (!card) {
    report('app');
    return;
  }
  report('login');

  var style = document.createElement('style');
  style.id = 'dsh-app-login-fit';
  style.textContent = [
    'html, body { min-height: 100% !important; height: 100% !important; overflow: hidden !important; overscroll-behavior: none !important; }',
    'body.dsh-app-login .page { box-sizing: border-box !important; min-height: 0 !important; height: 100dvh !important; padding: calc(__DSH_LOGIN_TOP__px + 64px) 16px max(16px, env(safe-area-inset-bottom)) !important; align-items: flex-start !important; overflow: hidden !important; }',
    'body.dsh-app-login .methods { gap: 12px !important; }',
    'body.dsh-app-login .methods > * { padding: 16px !important; }',
    'body.dsh-app-login #auth-card, body.dsh-app-login #qr-pending { transform-origin: center center !important; will-change: transform; }',
    'body.dsh-app-login-editing .page { overflow: auto !important; align-items: flex-start !important; }',
    'body.dsh-app-login-editing #auth-card, body.dsh-app-login-editing #qr-pending { transform: none !important; }',
  ].join('\n');
  document.head.appendChild(style);
  document.body.classList.add('dsh-app-login');

  var page = document.querySelector('.page');
  var pending = document.getElementById('qr-pending');
  var raf = 0;
  var observer;
  var watch;

  function editing() {
    var active = document.activeElement;
    var tag = active && active.tagName ? active.tagName.toLowerCase() : '';
    return tag === 'input' || tag === 'textarea' || tag === 'select';
  }

  function visibleTarget() {
    if (card && !card.hidden) return card;
    if (pending && !pending.hidden) return pending;
    return null;
  }

  function fit() {
    raf = 0;
    var target = visibleTarget();
    if (!target || !page) return;
    if (editing()) {
      document.body.classList.add('dsh-app-login-editing');
      if (card) card.style.transform = '';
      if (pending) pending.style.transform = '';
      return;
    }
    document.body.classList.remove('dsh-app-login-editing');
    // Measure without the previous scale. This is local CSS only; the
    // official form fields and submit behavior are never rewritten.
    if (card) card.style.transform = '';
    if (pending) pending.style.transform = '';
    var computed = window.getComputedStyle(page);
    var padTop = parseFloat(computed.paddingTop) || 0;
    var padBottom = parseFloat(computed.paddingBottom) || 0;
    var padLeft = parseFloat(computed.paddingLeft) || 0;
    var padRight = parseFloat(computed.paddingRight) || 0;
    var availableH = page.clientHeight - padTop - padBottom;
    var availableW = page.clientWidth - padLeft - padRight;
    var rect = target.getBoundingClientRect();
    if (rect.height <= 0 || rect.width <= 0 || availableH <= 0 || availableW <= 0) return;
    var scale = Math.min(1, availableH / rect.height, availableW / rect.width);
    if (!isFinite(scale) || scale <= 0.05) scale = 1;
    if (scale < 0.995) target.style.transform = 'scale(' + scale.toFixed(4) + ')';
  }

  function schedule() {
    if (!raf) raf = window.requestAnimationFrame(fit);
  }

  function cleanup() {
    document.body.classList.remove('dsh-app-login', 'dsh-app-login-editing');
    if (style.parentNode) style.parentNode.removeChild(style);
    if (observer && observer.disconnect) observer.disconnect();
    if (watch && watch.disconnect) watch.disconnect();
    if (card) card.style.transform = '';
    if (pending) pending.style.transform = '';
    report('app');
  }

  if (window.ResizeObserver) {
    observer = new ResizeObserver(schedule);
    observer.observe(card);
    if (pending) observer.observe(pending);
    var pairing = card.querySelector('dsh-device-pairing');
    if (pairing) observer.observe(pairing);
  }
  window.addEventListener('resize', schedule);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', schedule);
    window.visualViewport.addEventListener('scroll', schedule);
  }
  document.addEventListener('focusin', schedule);
  document.addEventListener('focusout', schedule);
  if (window.MutationObserver) {
    watch = new MutationObserver(function () {
      if (!document.getElementById('auth-card')) cleanup();
    });
    watch.observe(document.body, { childList: true, subtree: true });
  }
  schedule();
  window.setTimeout(schedule, 250);
  window.setTimeout(schedule, 1000);
  window.setTimeout(schedule, 2500);
})();
