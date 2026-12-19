// Installed at DOCUMENT_START for the phone's loopback origin only.
// Keep the official selection in memory; leave every other storage key alone.
(function () {
  if (window.top !== window || window.__dshAppSessionPolicy) return;
  var KEY = 'dsh.sessions.current';
  var PENDING = 'dsh-app-open-pending';
  var proto = Storage.prototype;
  var get = proto.getItem;
  var set = proto.setItem;
  var remove = proto.removeItem;
  var clear = proto.clear;
  var local;
  var selected = null;
  var pending = null;
  try { pending = JSON.parse(get.call(window.sessionStorage, PENDING) || 'null'); } catch (e) {}
  try {
    local = window.localStorage;
    // Only an explicit in-flight navigation may carry selection across a hop.
    // The open bridge consumes this one-shot value on the destination document.
    if (pending && pending.hopped === true && typeof pending.session === 'string' && pending.session) {
      selected = JSON.stringify({ sessionId: pending.session });
    }
    remove.call(local, KEY);
  } catch (e) { return; }

  proto.getItem = function (key) {
    return this === local && String(key) === KEY ? selected : get.apply(this, arguments);
  };
  proto.setItem = function (key, value) {
    if (this === local && String(key) === KEY) { selected = String(value); return; }
    return set.apply(this, arguments);
  };
  proto.removeItem = function (key) {
    if (this === local && String(key) === KEY) { selected = null; return; }
    return remove.apply(this, arguments);
  };
  proto.clear = function () {
    if (this === local) selected = null;
    return clear.apply(this, arguments);
  };
  window.__dshAppSessionPolicy = true;
})();
