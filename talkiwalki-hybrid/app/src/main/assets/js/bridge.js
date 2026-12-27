/* Structured JSON bridge to the native Android layer.
   Request:  {id, type, payload}      Response: {kind:'response', id, ok, data|error}
   Events:   {kind:'event', event, data}
   In a normal browser (no native layer) every call rejects with code NOT_NATIVE. */
(function () {
  'use strict';
  const native = typeof window.TalkiNative !== 'undefined' && window.TalkiNative && typeof window.TalkiNative.postMessage === 'function';
  const pending = new Map();
  const handlers = new Map();
  let counter = 0;

  const Bridge = {
    isNative: native,

    call(type, payload, timeoutMs) {
      return new Promise((resolve, reject) => {
        if (!native) { reject({ code: 'NOT_NATIVE', message: 'Native layer not available' }); return; }
        const id = 'm' + (++counter);
        const timer = setTimeout(() => { pending.delete(id); reject({ code: 'TIMEOUT', message: 'Native call timed out' }); }, timeoutMs || 20000);
        pending.set(id, { resolve, reject, timer });
        try {
          window.TalkiNative.postMessage(JSON.stringify({ id, type, payload: payload || {} }));
        } catch (e) {
          clearTimeout(timer); pending.delete(id);
          reject({ code: 'BRIDGE_ERROR', message: String(e) });
        }
      });
    },

    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
  };

  window.__talkiReceive = function (raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind === 'response' && typeof msg.id === 'string') {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.data); else p.reject(msg.error || { code: 'ERROR', message: 'Error' });
    } else if (msg.kind === 'event' && typeof msg.event === 'string') {
      (handlers.get(msg.event) || []).forEach((fn) => { try { fn(msg.data || {}); } catch (e) { console.error(e); } });
    }
  };

  window.Bridge = Bridge;
})();
