/* Push-to-talk button: hold to talk, release to stop.
   Safety: releases on pointer cancel/leave, focus loss, page hide, and after MAX_MS
   so a lost touch-up event can never cause permanent transmission. */
(function () {
  'use strict';
  const MAX_MS = 60000;

  const Ptt = {
    el: null, label: null, active: false, enabled: false, timer: null, handlers: null,

    attach(el, labelEl) {
      this.el = el; this.label = labelEl;
      const down = (ev) => {
        if (!this.enabled || this.active) return;
        ev.preventDefault();
        try { el.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
        this.press();
      };
      const up = () => this.release('release');
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
      el.addEventListener('keydown', (e) => { if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) { e.preventDefault(); if (this.enabled && !this.active) this.press(); } });
      el.addEventListener('keyup', (e) => { if (e.code === 'Space' || e.code === 'Enter') this.release('release'); });
      window.addEventListener('blur', up);
      document.addEventListener('visibilitychange', () => { if (document.hidden) this.release('hidden'); });
      window.addEventListener('pagehide', up);
    },

    bind(handlers) { this.handlers = handlers; },

    setEnabled(on) {
      this.enabled = !!on;
      this.el.disabled = !on;
      if (!on) this.release('disabled');
    },

    async press() {
      this.active = true;
      this.el.setAttribute('aria-pressed', 'true');
      let ok = false;
      try { ok = this.handlers ? await this.handlers.down() : false; } catch (e) { ok = false; }
      if (!ok) { this.active = false; this.el.setAttribute('aria-pressed', 'false'); return; }
      if (!this.active) { this.handlers.up('release'); return; } // released while starting
      this.el.classList.add('tx');
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.release('max-duration'), MAX_MS);
    },

    release(reason) {
      if (!this.active) return;
      this.active = false;
      clearTimeout(this.timer);
      this.el.classList.remove('tx');
      this.el.setAttribute('aria-pressed', 'false');
      if (this.handlers) { try { this.handlers.up(reason); } catch (e) { console.error(e); } }
    },

    /* Called when the transmission was ended by the session (error, link loss). */
    forceStopped() {
      this.active = false;
      clearTimeout(this.timer);
      this.el.classList.remove('tx');
      this.el.setAttribute('aria-pressed', 'false');
    },
  };
  window.Ptt = Ptt;
})();
