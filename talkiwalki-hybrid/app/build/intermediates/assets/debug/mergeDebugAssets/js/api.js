/* Backend client (REST). The server URL comes from native settings in the Android app and is the
   page origin when the same UI is served by the backend itself. Bearer-token auth, no cookies. */
(function () {
  'use strict';
  class ApiError extends Error {
    constructor(code, message, status) { super(message || code); this.code = code; this.status = status || 0; }
  }

  const Api = {
    serverUrl: '',
    token: null,
    user: null,

    base() {
      if (window.Bridge.isNative) return this.serverUrl;
      return location.origin;
    },

    configured() { return !!this.base(); },

    async request(method, path, body, signal) {
      if (!this.configured()) throw new ApiError('no_server', 'No server configured');
      let res;
      try {
        res = await fetch(this.base() + '/api' + path, {
          method,
          headers: Object.assign({ 'Content-Type': 'application/json' }, this.token ? { Authorization: 'Bearer ' + this.token } : {}),
          body: body === undefined ? undefined : JSON.stringify(body),
          signal,
          cache: 'no-store',
        });
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        throw new ApiError('network', 'Network error');
      }
      let data = null;
      try { data = await res.json(); } catch (e) { /* non-JSON */ }
      if (!res.ok || !data || data.ok === false) {
        const err = (data && data.error) || {};
        throw new ApiError(err.code || 'http_' + res.status, err.message, res.status);
      }
      return data;
    },

    get(path, signal) { return this.request('GET', path, undefined, signal); },
    post(path, body) { return this.request('POST', path, body || {}); },
    del(path) { return this.request('DELETE', path); },

    async persist() {
      const value = JSON.stringify({ token: this.token, user: this.user, server: this.base() });
      if (window.Bridge.isNative) await window.Bridge.call('session.save', { value });
      else localStorage.setItem('tw.session', value);
    },

    async restore() {
      let raw = null;
      try {
        raw = window.Bridge.isNative ? await window.Bridge.call('session.load') : localStorage.getItem('tw.session');
      } catch (e) { raw = null; }
      if (!raw) return false;
      try {
        const s = JSON.parse(raw);
        if (!s.token || s.server !== this.base()) return false; // session belongs to another server
        this.token = s.token; this.user = s.user;
      } catch (e) { return false; }
      try {
        const me = await this.get('/auth/me');
        this.user = me.user;
        return true;
      } catch (e) {
        if (e.status === 401) await this.clear();
        return e.code === 'network' ? !!this.token : false;
      }
    },

    async login(username, password, register) {
      const data = await this.post(register ? '/auth/register' : '/auth/login', { username, password });
      this.token = data.token; this.user = data.user;
      await this.persist();
    },

    async logout() {
      try { await this.post('/auth/logout'); } catch (e) { /* offline logout still clears local state */ }
      await this.clear();
    },

    async clear() {
      this.token = null; this.user = null;
      try {
        if (window.Bridge.isNative) await window.Bridge.call('session.clear');
        else localStorage.removeItem('tw.session');
      } catch (e) { /* ignore */ }
    },
  };

  window.Api = Api;
  window.ApiError = ApiError;
})();
