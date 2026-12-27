/* TalkiWalki UI controller: navigation, screens, native events. All text goes through I18n,
   all dynamic content is inserted with textContent (no innerHTML with external data). */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const t = (k, p) => window.I18n.t(k, p);
  const Bridge = window.Bridge;
  const Api = window.Api;
  const Ptt = window.Ptt;

  function el(tag, props, children) {
    const n = document.createElement(tag);
    if (props) {
      for (const k of Object.keys(props)) {
        if (k === 'class') n.className = props[k];
        else if (k === 'text') n.textContent = props[k];
        else if (k === 'onclick') n.addEventListener('click', props[k]);
        else n.setAttribute(k, props[k]);
      }
    }
    (children || []).forEach((c) => { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  const icon = (id) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#' + id); s.appendChild(u); return s; };
  const clear = (n) => { while (n.firstChild) n.removeChild(n.firstChild); };

  function errText(e) {
    const code = e && (e.code || e.message);
    const key = 'err.' + code;
    const txt = window.I18n.dict[key] || window.I18n.fallback[key];
    return txt || t('err.generic');
  }

  let toastTimer = null;
  function toast(msg) {
    const n = $('#toast'); n.textContent = msg; n.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => n.classList.remove('show'), 3500);
  }

  // ------------------------------------------------------------------ state
  const S = {
    screen: 'home', stack: [], ns: null, perms: {}, network: { online: navigator.onLine, type: navigator.onLine ? 'other' : 'none' },
    features: [], offTransport: 'bluetooth', devices: new Map(), transportState: {}, comm: null, backendOk: null,
    lastDevice: {},
  };

  // ------------------------------------------------------------------ navigation
  const TITLES = {
    'online-auth': 'mode.online', 'online-rooms': 'mode.online', comm: 'comm.title', offline: 'mode.offline',
    radio: 'mode.radio', settings: 'nav.settings', profile: 'nav.profile', status: 'nav.status',
  };

  function show(name) {
    document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== 'screen-' + name; });
    S.screen = name;
    $('#topbar').hidden = name === 'home';
    if (TITLES[name]) $('#title').textContent = t(TITLES[name]);
    window.scrollTo(0, 0);
  }

  function go(name, replace) {
    if (name === 'online') name = Api.token ? 'online-rooms' : 'online-auth';
    if (!replace && S.screen !== name) S.stack.push(S.screen);
    show(name);
    onEnter(name);
  }

  /* Returns to a screen after the comm screen ended, without leaving duplicate history entries. */
  function returnTo(name) {
    while (S.stack.length && (S.stack[S.stack.length - 1] === name || S.stack[S.stack.length - 1] === 'comm')) S.stack.pop();
    go(name, true);
  }

  function back() {
    if (S.screen === 'home') { if (Bridge.isNative) Bridge.call('app.exit').catch(() => {}); return; }
    if (S.screen === 'comm') { leaveComm(); return; }
    let prev = S.stack.pop() || 'home';
    if (prev === 'comm') prev = 'home';
    show(prev); onEnter(prev);
  }

  function onEnter(name) {
    if (name === 'home') renderHome();
    else if (name === 'online-auth') renderAuth();
    else if (name === 'online-rooms') loadRooms();
    else if (name === 'offline') renderOffline();
    else if (name === 'radio') renderRadio();
    else if (name === 'settings') renderSettings();
    else if (name === 'profile') renderProfile();
    else if (name === 'status') renderStatus();
  }

  // ------------------------------------------------------------------ home & network
  function netLabel() {
    const n = S.network;
    if (!n.online) return t('net.offline');
    return { wifi: t('net.wifi'), cellular: t('net.cellular'), ethernet: t('net.ethernet'), vpn: t('net.vpn') }[n.type] || t('net.online');
  }

  function renderNet() {
    $('#net-text').textContent = netLabel();
    $('#net-chip .dot').className = 'dot ' + (S.network.online ? 'ok' : 'bad');
    if (S.screen === 'home') renderHome();
  }

  function statusItem(cls, text) { return el('span', { class: 'item' }, [el('i', { class: 'dot ' + cls }), text]); }

  function renderHome() {
    $('#badge-online').textContent = Api.configured() ? '' : t('badge.needsServer');
    $('#badge-offline').textContent = Bridge.isNative ? t('badge.deviceDependent') : t('badge.androidOnly');
    $('#badge-radio').textContent = Bridge.isNative ? t('badge.noProfiles') : t('badge.androidOnly');
    const box = $('#home-status'); clear(box);
    box.appendChild(statusItem(S.network.online ? 'ok' : 'bad', t('status.network') + ': ' + netLabel()));
    if (Bridge.isNative) {
      box.appendChild(statusItem(S.perms.audio ? 'ok' : 'warn', t('status.mic') + ': ' + (S.perms.audio ? t('perm.granted') : t('perm.missing'))));
      const active = S.ns && S.ns.transports && S.ns.transports.active;
      box.appendChild(statusItem(active ? 'ok' : '', t('status.link') + ': ' + (active || t('status.none'))));
    }
    box.appendChild(statusItem(Api.token ? 'ok' : '', t('status.account') + ': ' + (Api.user ? Api.user.username : t('status.signedOut'))));
  }

  // ------------------------------------------------------------------ auth & rooms
  function renderAuth() {
    $('#auth-server-row').hidden = !Bridge.isNative;
    $('#auth-server').value = Api.serverUrl || '';
    $('#auth-server-hint').textContent = Bridge.isNative ? t('online.serverHint') : t('online.serverSame');
    $('#auth-error').textContent = '';
  }

  async function doAuth(register) {
    const err = $('#auth-error'); err.textContent = '';
    try {
      if (Bridge.isNative) await saveServer($('#auth-server').value);
      if (!Api.configured()) throw { code: 'no_server' };
      const u = $('#auth-user').value.trim(); const p = $('#auth-pass').value;
      await Api.login(u, p, register);
      $('#auth-pass').value = '';
      go('online-rooms', true);
    } catch (e) { err.textContent = errText(e); }
  }

  async function saveServer(value) {
    if (!Bridge.isNative) return;
    const v = value.trim();
    const res = await Bridge.call('settings.set', { key: 'serverUrl', value: v });
    if (Api.serverUrl !== res.serverUrl) await Api.clear();
    Api.serverUrl = res.serverUrl;
    if (S.ns) S.ns.settings = res;
  }

  async function loadRooms() {
    const list = $('#room-list'); clear(list);
    $('#rooms-empty').hidden = true;
    try {
      const data = await Api.get('/rooms');
      data.rooms.forEach((r) => list.appendChild(roomItem(r)));
      $('#rooms-empty').hidden = data.rooms.length > 0;
    } catch (e) {
      if (e.status === 401) { await Api.clear(); go('online-auth', true); return; }
      toast(errText(e));
    }
  }

  function roomItem(r) {
    const actions = el('div', { class: 'row' });
    actions.appendChild(el('button', { class: 'btn small primary', text: t('rooms.join'), onclick: () => joinRoom(r.id, '') }));
    if (r.isOwner) {
      actions.appendChild(el('button', {
        class: 'btn small danger', text: t('rooms.delete'),
        onclick: async () => { try { await Api.del('/rooms/' + r.id); loadRooms(); } catch (e) { toast(errText(e)); } },
      }));
    }
    return el('li', null, [
      r.isPrivate ? icon('i-lock') : icon('i-globe'),
      el('div', { class: 'grow' }, [el('b', { text: r.name }), el('small', { text: t('rooms.by', { name: r.ownerName }) + ' · ' + t('rooms.participants', { n: window.I18n.number(r.participants) }) })]),
      actions,
    ]);
  }

  async function createRoom() {
    const err = $('#room-error'); err.textContent = '';
    try {
      const priv = $('#room-private').checked;
      await Api.post('/rooms', { name: $('#room-name').value.trim(), isPrivate: priv, passcode: priv ? $('#room-pass').value : '' });
      $('#room-name').value = ''; $('#room-pass').value = '';
      loadRooms();
    } catch (e) { err.textContent = errText(e); }
  }

  async function joinPrivate() {
    try {
      const name = $('#join-name').value.trim();
      const data = await Api.get('/rooms?name=' + encodeURIComponent(name));
      if (!data.rooms.length) throw { code: 'not_found' };
      await joinRoom(data.rooms[0].id, $('#join-pass').value);
      $('#join-pass').value = '';
    } catch (e) { toast(errText(e)); }
  }

  // ------------------------------------------------------------------ communication screen
  const Comm = {
    kind: null, session: null, conn: 'none', mic: 'idle', muted: false, rx: null, title: '', quality: null,

    open(kind, title, session) {
      this.kind = kind; this.session = session; this.title = title; this.conn = 'connecting'; this.mic = kind === 'native' ? 'ready' : 'idle';
      this.muted = false; this.rx = null; this.quality = null;
      $('#comm-channel').textContent = title; $('#comm-error').textContent = '';
      $('#meter-fill').style.width = '0';
      clear($('#participants'));
      this.render();
      go('comm');
    },

    render() {
      const connLabel = { connecting: t('conn.connecting'), connected: t('conn.connected'), reconnecting: t('conn.reconnecting'), lost: t('conn.lost'), none: t('conn.none') }[this.conn];
      const pill = $('#comm-conn'); pill.textContent = connLabel;
      pill.className = 'pill ' + (this.conn === 'connected' ? 'ok' : this.conn === 'lost' || this.conn === 'none' ? 'bad' : 'warn');
      const micEl = $('#ind-mic');
      micEl.className = 'ind' + (this.mic === 'live' ? ' mic-live' : '');
      $('#ind-mic-text').textContent = t('mic.' + this.mic);
      const rxEl = $('#ind-rx'); rxEl.className = 'ind' + (this.rx ? ' rx-live' : '');
      rxEl.querySelector('.dot').className = 'dot ' + (this.rx ? 'rx' : '');
      $('#ind-rx-text').textContent = this.rx ? (this.rx === true ? t('rx.receivingAnon') : t('rx.receiving', { name: this.rx })) : t('rx.idle');
      const q = this.quality || { level: 'none' };
      $('#ind-q .dot').className = 'dot ' + ({ good: 'ok', fair: 'warn', poor: 'bad', link: 'ok' }[q.level] || '');
      $('#ind-q-text').textContent = t('quality.' + q.level) + (q.rtt ? ' · ' + window.I18n.number(q.rtt) + ' ms' : '');
      const canTalk = this.conn === 'connected' && !this.muted && (this.mic === 'ready' || this.mic === 'live');
      Ptt.setEnabled(canTalk);
      const ptt = $('#ptt');
      ptt.classList.toggle('rx', !!this.rx && !ptt.classList.contains('tx'));
      let label = t('ptt.hold');
      if (this.muted) label = t('ptt.muted');
      else if (this.conn !== 'connected') label = t('ptt.notConnected');
      else if (this.mic === 'denied' || this.mic === 'unsupported') label = t('mic.' + this.mic);
      else if (this.mic === 'live') label = t('ptt.talking');
      else if (this.rx) label = t('ptt.busy');
      $('#ptt-label').textContent = label;
    },

    setConn(c) { this.conn = c; this.render(); },
    setMic(m) { this.mic = m; this.render(); },
    setRx(r) { this.rx = r; this.render(); },
    setError(code) { $('#comm-error').textContent = code ? errText({ code }) : ''; if (code) setTimeout(() => { $('#comm-error').textContent = ''; }, 4000); },
    setLevel(v) { $('#meter-fill').style.width = Math.round(Math.max(0, Math.min(1, v)) * 100) + '%'; },
  };

  function renderParticipants(members, speaking, me, peerStates, isOwnerView) {
    const list = $('#participants'); clear(list);
    members.forEach((m) => {
      const isMe = me && m.userId === me.userId;
      const row = el('li', null, [
        icon(m.isOwner ? 'i-lock' : 'i-user'),
        el('div', { class: 'grow' }, [
          el('b', { class: speaking && speaking.has(m.userId) ? 'speaking' : '', text: m.username + (isMe ? ' (' + t('comm.you') + ')' : '') }),
          el('small', { text: [m.isOwner ? t('comm.owner') : '', m.muted ? t('comm.mutedUser') : '', !isMe && peerStates && peerStates[m.userId] ? t('peer.' + peerStates[m.userId]) : ''].filter(Boolean).join(' · ') }),
        ]),
      ]);
      if (isOwnerView && !isMe) {
        row.appendChild(el('button', { class: 'btn small', text: m.muted ? t('mod.unmute') : t('mod.mute'), onclick: () => moderate(m.muted ? 'unmute' : 'mute', m.userId) }));
        row.appendChild(el('button', { class: 'btn small danger', text: t('mod.kick'), onclick: () => moderate('kick', m.userId) }));
      }
      list.appendChild(row);
    });
  }

  async function moderate(action, userId) {
    try { await Comm.session.moderate(action, userId); } catch (e) { toast(errText(e)); }
  }

  // ---- online session wiring
  async function joinRoom(roomId, passcode) {
    if (Bridge.isNative) Bridge.call('perm.request', { group: 'notifications' }).catch(() => {});
    let session;
    let owner = false;
    const ui = {
      onConn: (c) => { if (Comm.session === session) Comm.setConn(c); },
      onMic: (m) => { if (Comm.session === session) Comm.setMic(m); },
      onMuted: (m) => { Comm.muted = m; Comm.render(); if (m) toast(t('comm.youMuted')); },
      onRx: (names) => Comm.setRx(names),
      onActiveSpeaker: (meter) => { Comm.remoteMeter = meter; },
      onLevel: (v) => Comm.setLevel(v),
      onQuality: (q) => { Comm.quality = q; Comm.render(); },
      onError: (code) => Comm.setError(code),
      onMembers: (members, speaking, me, states) => {
        owner = !!(me && members.some((m) => m.userId === me.userId && m.isOwner));
        renderParticipants(members, speaking, me, states, owner);
      },
      onEnded: (reason) => {
        stopRemoteMeter();
        if (Bridge.isNative) Bridge.call('online.session', { active: false }).catch(() => {});
        Ptt.forceStopped();
        if (reason !== 'left') toast(t('end.' + reason));
        Comm.session = null;
        returnTo('online-rooms');
      },
    };
    session = new window.OnlineSession(roomId, ui);
    try {
      Comm.open('online', t('comm.joining'), session);
      const res = await session.join(passcode);
      $('#comm-channel').textContent = res.room.name;
      if (Bridge.isNative) Bridge.call('online.session', { active: true, text: res.room.name }).catch(() => {});
      startRemoteMeter();
    } catch (e) {
      Comm.session = null; Ptt.forceStopped();
      returnTo('online-rooms');
      toast(errText(e));
    }
  }

  let remoteMeterTimer = null;
  function startRemoteMeter() {
    stopRemoteMeter();
    remoteMeterTimer = setInterval(() => { if (Comm.kind === 'online' && Comm.rx && Comm.remoteMeter && !Ptt.active) Comm.setLevel(Comm.remoteMeter()); else if (Comm.kind === 'online' && !Ptt.active) Comm.setLevel(0); }, 100);
  }
  function stopRemoteMeter() { clearInterval(remoteMeterTimer); remoteMeterTimer = null; }

  async function leaveComm() {
    const s = Comm.session;
    if (!s) { show('home'); renderHome(); return; }
    Ptt.release('leave');
    await s.leave();
  }

  // ---- PTT handlers (online: WebRTC track, native: bridge)
  Ptt.bind({
    down: async () => {
      if (!Comm.session) return false;
      if (Comm.kind === 'online') return Comm.session.pttDown();
      try { return await Bridge.call('ptt.down'); } catch (e) { Comm.setError(e.code || 'generic'); return false; }
    },
    up: (reason) => {
      if (!Comm.session) return;
      if (reason === 'max-duration') toast(t('ptt.maxDuration'));
      if (Comm.kind === 'online') Comm.session.pttUp();
      else Bridge.call('ptt.up').catch(() => {});
    },
  });

  // ------------------------------------------------------------------ offline (native transports)
  const GROUP = { bluetooth: 'bluetooth', wifidirect: 'wifi' };
  const TNAME = { bluetooth: 'Bluetooth', wifidirect: 'Wi-Fi Direct' };

  async function ensurePerm(group) {
    if (S.perms[group]) return true;
    try {
      const r = await Bridge.call('perm.request', { group });
      S.perms[group] = r.granted;
      return r.granted;
    } catch (e) { return false; }
  }

  function renderOffline() {
    const native = Bridge.isNative;
    $('#offline-native-only').hidden = native;
    $('#offline-body').hidden = !native;
    document.querySelectorAll('#offline-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.transport === S.offTransport));
    if (!native) return;
    const id = S.offTransport;
    const tr = S.ns && S.ns.transports && S.ns.transports[id];
    $('#off-title').textContent = TNAME[id];
    $('#off-note').textContent = t(id === 'bluetooth' ? 'offline.noteBt' : 'offline.noteWd');
    $('#off-error').textContent = tr && !tr.supported ? t('err.UNSUPPORTED') : '';
    $('#off-perm').hidden = !!S.perms[GROUP[id]];
    const st = (S.transportState[id] || (tr && tr.state) || 'IDLE');
    const pill = $('#off-state'); pill.textContent = t('tstate.' + st);
    pill.className = 'pill ' + (st === 'CONNECTED' ? 'ok' : st === 'ERROR' ? 'bad' : st === 'IDLE' ? '' : 'warn');
    const last = S.lastDevice[id];
    $('#off-last').hidden = !last;
    if (last) $('#off-last').textContent = t('offline.reconnect', { name: last.name });
    renderDevices();
  }

  function renderDevices() {
    const list = $('#off-devices'); clear(list);
    const items = Array.from(S.devices.values()).filter((d) => d.transport === S.offTransport);
    $('#off-empty').hidden = items.length > 0;
    items.forEach((d) => {
      list.appendChild(el('li', null, [
        icon(d.transport === 'bluetooth' ? 'i-bt' : 'i-globe'),
        el('div', { class: 'grow' }, [el('b', { text: d.name }), el('small', { text: d.id })]),
        d.paired ? el('span', { class: 'pill info', text: d.transport === 'bluetooth' ? t('offline.paired') : t('offline.connectedPeer') }) : null,
        el('button', { class: 'btn small primary', text: t('offline.connect'), onclick: () => connectDevice(d) }),
      ]));
    });
  }

  async function connectDevice(d) {
    if (!(await ensurePerm(GROUP[d.transport]))) { $('#off-error').textContent = t('err.PERMISSION_DENIED'); return; }
    await ensurePerm('audio');
    try {
      const ok = await Bridge.call('transport.connect', { transport: d.transport, deviceId: d.id, name: d.name });
      if (!ok) toast(t('err.CONNECT_FAILED'));
      else S.lastDevice[d.transport] = { id: d.id, name: d.name };
    } catch (e) { toast(errText(e)); }
  }

  async function offlineAction(kind) {
    const id = S.offTransport; $('#off-error').textContent = '';
    if (!(await ensurePerm(GROUP[id]))) { $('#off-error').textContent = t('err.PERMISSION_DENIED'); renderOffline(); return; }
    await ensurePerm('audio'); Bridge.call('perm.request', { group: 'notifications' }).catch(() => {});
    renderOffline();
    try {
      if (kind === 'listen') {
        const ok = await Bridge.call('transport.listen', { transport: id });
        if (ok) toast(t('offline.listening'));
      } else {
        S.devices.forEach((v, k) => { if (v.transport === id) S.devices.delete(k); });
        const known = await Bridge.call('transport.devices', { transport: id });
        known.forEach((d) => S.devices.set(id + ':' + d.id, d));
        renderDevices();
        await Bridge.call('transport.scan', { transport: id });
      }
    } catch (e) { $('#off-error').textContent = errText(e); }
  }

  function openNativeComm(transport) {
    if (Comm.session && Comm.kind === 'native') return;
    const last = S.lastDevice[transport];
    const session = {
      moderate: async () => {},
      leave: async () => { try { await Bridge.call('transport.disconnect', { transport }); } catch (e) { /* ignore */ } Ptt.forceStopped(); Comm.session = null; returnTo('offline'); },
      transport,
    };
    Comm.open('native', (last ? last.name : t('offline.peer')) + ' · ' + TNAME[transport], session);
    Comm.quality = { level: 'link' };
    renderParticipants([{ userId: 1, username: last ? last.name : t('offline.peer'), muted: false, isOwner: false }], null, null, null, false);
    Comm.setConn('connected');
  }

  // ------------------------------------------------------------------ radios
  async function renderRadio() {
    const native = Bridge.isNative;
    $('#radio-native-only').hidden = native; $('#radio-scan').hidden = !native;
    $('#radio-empty').hidden = !native && false;
    const pl = $('#radio-profiles'); clear(pl);
    if (native) {
      try {
        const profiles = await Bridge.call('radio.profiles');
        profiles.forEach((p) => pl.appendChild(el('li', null, [icon('i-radio'), el('div', { class: 'grow' }, [el('b', { text: p.name }), el('small', { text: p.link + ' · ' + p.documentation })])])));
        $('#radio-profiles-empty').hidden = profiles.length > 0;
      } catch (e) { /* ignore */ }
    } else { $('#radio-profiles-empty').hidden = false; }
  }

  async function scanRadios() {
    if (!(await ensurePerm('bluetooth'))) toast(t('err.PERMISSION_DENIED'));
    const list = $('#radio-devices'); clear(list);
    try {
      const devices = await Bridge.call('radio.scan');
      $('#radio-empty').hidden = devices.length > 0;
      devices.forEach((d) => list.appendChild(radioItem(d)));
    } catch (e) { toast(errText(e)); }
  }

  function radioItem(d) {
    const supported = d.compatibility === 'SUPPORTED';
    const actions = el('div', { class: 'row wrap' });
    actions.appendChild(el('button', { class: 'btn small', text: t('radio.diagBtn'), onclick: () => diagnoseRadio(d) }));
    if (d.link === 'usb' && d.details.permissionGranted === 'false') {
      actions.appendChild(el('button', { class: 'btn small', text: t('radio.usbGrant'), onclick: async () => { try { await Bridge.call('radio.usbPermission', { deviceId: d.id }); } catch (e) { toast(errText(e)); } } }));
    }
    if (supported) {
      actions.appendChild(el('button', {
        class: 'btn small primary', text: t('offline.connect'),
        onclick: async () => { try { const r = await Bridge.call('radio.connect', { link: d.link, deviceId: d.id }); toast(r.ok ? t('conn.connected') : t('err.' + r.code)); } catch (e) { toast(errText(e)); } },
      }));
    }
    return el('li', { class: 'wrapli' }, [
      icon(d.link === 'usb' ? 'i-usb' : 'i-bt'),
      el('div', { class: 'grow' }, [el('b', { text: d.name }), el('small', { text: d.link.toUpperCase() + (d.vendorId !== null ? ' · VID ' + d.vendorId.toString(16).padStart(4, '0') + ' PID ' + d.productId.toString(16).padStart(4, '0') : '') })]),
      el('span', { class: 'pill ' + (supported ? 'ok' : 'bad'), text: supported ? t('radio.supportedBadge') : t('radio.unsupportedBadge') }),
      actions,
    ]);
  }

  async function diagnoseRadio(d) {
    try {
      const lines = await Bridge.call('radio.diagnose', { link: d.link, deviceId: d.id });
      $('#radio-diag-panel').hidden = false;
      $('#radio-diag').textContent = d.name + '\n' + lines.join('\n');
    } catch (e) { toast(errText(e)); }
  }

  // ------------------------------------------------------------------ settings, profile, status
  function renderSettings() {
    const sel = $('#set-lang'); clear(sel);
    sel.appendChild(el('option', { value: 'auto', text: t('settings.auto') }));
    window.I18n.languages.forEach((l) => sel.appendChild(el('option', { value: l.code, text: l.name })));
    const pref = Bridge.isNative ? (S.ns ? S.ns.settings.language : 'auto') : (localStorage.getItem('tw.lang') || 'auto');
    sel.value = pref;
    $('#set-name').value = Bridge.isNative ? (S.ns ? S.ns.settings.displayName : '') : (localStorage.getItem('tw.name') || '');
    $('#set-server-row').hidden = !Bridge.isNative;
    $('#set-server').value = Api.serverUrl || '';
    $('#set-error').textContent = ''; $('#set-result').textContent = '';
    const pl = $('#perm-list'); clear(pl);
    if (!Bridge.isNative) { pl.appendChild(el('li', null, [el('span', { class: 'muted', text: t('perm.browser') })])); return; }
    [['audio', 'perm.audio'], ['bluetooth', 'perm.bluetooth'], ['wifi', 'perm.wifi'], ['notifications', 'perm.notifications']].forEach(([g, label]) => {
      pl.appendChild(el('li', null, [
        el('div', { class: 'grow' }, [el('b', { text: t(label) })]),
        el('span', { class: 'pill ' + (S.perms[g] ? 'ok' : 'warn'), text: S.perms[g] ? t('perm.granted') : t('perm.missing') }),
        S.perms[g] ? null : el('button', { class: 'btn small', text: t('perm.grant'), onclick: async () => { await ensurePerm(g); renderSettings(); } }),
      ]));
    });
  }

  async function saveSettings() {
    const err = $('#set-error'); err.textContent = '';
    const lang = $('#set-lang').value; const name = $('#set-name').value;
    try {
      if (Bridge.isNative) {
        await Bridge.call('settings.set', { key: 'language', value: lang });
        await Bridge.call('settings.set', { key: 'displayName', value: name });
        await saveServer($('#set-server').value);
      } else { localStorage.setItem('tw.lang', lang); localStorage.setItem('tw.name', name); }
      await window.I18n.set(window.I18n.resolve(lang));
      $('#title').textContent = t('nav.settings');
      renderSettings();
      toast(t('settings.saved'));
    } catch (e) { err.textContent = errText(e); }
  }

  async function checkBackend() {
    const out = $('#set-result'); out.textContent = t('settings.checking');
    try {
      if (Bridge.isNative) await saveServer($('#set-server').value);
      let r;
      if (Bridge.isNative) r = await Bridge.call('online.checkBackend');
      else { const t0 = Date.now(); const res = await fetch('/api/health'); r = { ok: res.ok, latencyMs: Date.now() - t0 }; }
      out.textContent = r.ok ? t('settings.backendOk', { ms: window.I18n.number(r.latencyMs) }) : t('settings.backendFail');
    } catch (e) { out.textContent = errText(e); }
  }

  function renderProfile() {
    const u = Api.user;
    $('#profile-name').textContent = u ? u.username : t('status.signedOut');
    $('#profile-avatar').textContent = u ? u.username.slice(0, 1).toUpperCase() : '?';
    $('#profile-server').textContent = Api.base() || t('badge.needsServer');
    $('#btn-logout').hidden = !u; $('#btn-profile-login').hidden = !!u;
  }

  async function renderStatus() {
    const list = $('#feature-list'); clear(list);
    const cls = { IMPLEMENTIERT: 'info', GETESTET: 'ok', GERAETEABHAENGIG: 'warn', BACKEND_ERFORDERLICH: 'warn', NOCH_NICHT_IMPLEMENTIERT: 'bad' };
    S.features.forEach((f) => {
      const pills = el('div', { class: 'row wrap' }, f.status.map((s) => el('span', { class: 'pill ' + cls[s], text: t('st.' + s) })));
      list.appendChild(el('li', { class: 'col' }, [el('b', { text: t('feat.' + f.id) }), el('small', { class: 'muted', text: t('featnote.' + f.id) }), pills]));
    });
    await refreshDiagnostics();
  }

  async function refreshDiagnostics() {
    const box = $('#diag-log');
    try {
      if (Bridge.isNative) {
        const entries = await Bridge.call('diagnostics.get');
        box.textContent = entries.map((e) => window.I18n.dateTime(new Date(e.t)) + ' [' + e.level + '] ' + e.tag + ': ' + e.msg).join('\n') || t('status.noLog');
      } else {
        const res = await fetch('/api/diagnostics'); box.textContent = JSON.stringify(await res.json(), null, 2);
      }
    } catch (e) { box.textContent = errText(e); }
  }

  // ------------------------------------------------------------------ native events
  function wireNativeEvents() {
    Bridge.on('network', (n) => { S.network = n; renderNet(); });
    Bridge.on('permissions', (p) => { S.perms = p; if (S.screen === 'home') renderHome(); });
    Bridge.on('nav.back', back);
    Bridge.on('transport.device', (d) => { S.devices.set(d.transport + ':' + d.id, d); if (S.screen === 'offline') renderDevices(); });
    Bridge.on('transport.discoveryFinished', () => { if (S.screen === 'offline') renderOffline(); });
    Bridge.on('transport.state', (e) => {
      S.transportState[e.transport] = e.state;
      if (S.ns && S.ns.transports) { S.ns.transports[e.transport].state = e.state; if (e.state === 'CONNECTED') S.ns.transports.active = e.transport; else if (S.ns.transports.active === e.transport) S.ns.transports.active = null; }
      if (e.state === 'CONNECTED') openNativeComm(e.transport);
      if (Comm.kind === 'native' && Comm.session && Comm.session.transport === e.transport) {
        if (e.state === 'CONNECTED') Comm.setConn('connected');
        else if (e.state === 'RECONNECTING') { Comm.setConn('reconnecting'); Ptt.forceStopped(); }
        else { Comm.setConn('lost'); Ptt.forceStopped(); Comm.session = null; toast(t('conn.lost')); returnTo('offline'); }
      }
      if (S.screen === 'offline') renderOffline();
      if (S.screen === 'home') renderHome();
    });
    Bridge.on('rx', (e) => { if (Comm.kind === 'native') { Comm.setRx(e.active ? true : null); if (!e.active) Comm.setLevel(0); } });
    Bridge.on('ptt', (e) => {
      if (Comm.kind !== 'native') return;
      Comm.setMic(e.state === 'tx' ? 'live' : 'ready');
      if (e.state === 'idle' && Ptt.active) { Ptt.forceStopped(); if (e.reason && e.reason !== 'user') toast(t('ptt.stopped', { reason: e.reason })); }
    });
    Bridge.on('level', (e) => { if (Comm.kind === 'native') Comm.setLevel(e.level); });
    Bridge.on('error', (e) => {
      if (Comm.session && Comm.kind === 'native') Comm.setError(e.code);
      else if (S.screen === 'offline') $('#off-error').textContent = errText({ code: e.code });
    });
    Bridge.on('session.ended', () => { if (Comm.session && Comm.kind === 'online') Comm.session.end('left'); });
    Bridge.on('app.background', () => Ptt.release('background'));
    Bridge.on('radio.usbPermission', (e) => { toast(e.granted ? t('perm.granted') : t('perm.missing')); if (S.screen === 'radio') scanRadios(); });
  }

  // ------------------------------------------------------------------ bootstrap
  function bindUi() {
    document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
    $('#btn-back').addEventListener('click', back);
    $('#btn-login').addEventListener('click', () => doAuth(false));
    $('#btn-register').addEventListener('click', () => doAuth(true));
    $('#auth-pass').addEventListener('keydown', (e) => { if (e.key === 'Enter') doAuth(false); });
    $('#btn-refresh-rooms').addEventListener('click', loadRooms);
    $('#room-private').addEventListener('change', (e) => { $('#room-pass-row').hidden = !e.target.checked; });
    $('#btn-create-room').addEventListener('click', createRoom);
    $('#btn-join-private').addEventListener('click', joinPrivate);
    $('#btn-leave').addEventListener('click', leaveComm);
    document.querySelectorAll('#offline-tabs .tab').forEach((b) => b.addEventListener('click', () => { S.offTransport = b.dataset.transport; renderOffline(); }));
    $('#off-perm').addEventListener('click', async () => { await ensurePerm(GROUP[S.offTransport]); renderOffline(); });
    $('#off-listen').addEventListener('click', () => offlineAction('listen'));
    $('#off-scan').addEventListener('click', () => offlineAction('scan'));
    $('#off-last').addEventListener('click', () => { const d = S.lastDevice[S.offTransport]; if (d) connectDevice({ transport: S.offTransport, id: d.id, name: d.name }); });
    $('#radio-scan').addEventListener('click', scanRadios);
    $('#set-save').addEventListener('click', saveSettings);
    $('#set-check').addEventListener('click', checkBackend);
    $('#btn-logout').addEventListener('click', async () => { await Api.logout(); renderProfile(); toast(t('auth.loggedOut')); });
    $('#btn-profile-login').addEventListener('click', () => go('online'));
    $('#diag-refresh').addEventListener('click', refreshDiagnostics);
    $('#auth-user').setAttribute('maxlength', '24');
    window.addEventListener('online', () => { if (!Bridge.isNative) { S.network = { online: true, type: 'other' }; renderNet(); } });
    window.addEventListener('offline', () => { if (!Bridge.isNative) { S.network = { online: false, type: 'none' }; renderNet(); } });
    window.addEventListener('pagehide', () => { if (Comm.session && Comm.kind === 'online') Comm.session.leave(); });
  }

  async function init() {
    let pref = 'auto';
    if (Bridge.isNative) {
      try {
        S.ns = await Bridge.call('app.getState');
        S.perms = S.ns.permissions; S.network = S.ns.network;
        pref = S.ns.settings.language; Api.serverUrl = S.ns.settings.serverUrl;
        (S.ns.transports && ['bluetooth', 'wifidirect'].forEach((id) => Bridge.call('transport.last', { transport: id }).then((l) => { if (l) S.lastDevice[id] = l; }).catch(() => {})));
      } catch (e) { console.error('native state failed', e); }
      wireNativeEvents();
    } else {
      pref = localStorage.getItem('tw.lang') || 'auto';
    }
    await window.I18n.init(pref);
    try { S.features = await (await fetch('feature-status.json', { cache: 'no-cache' })).json(); } catch (e) { S.features = []; }
    Ptt.attach($('#ptt'), $('#ptt-label'));
    bindUi();
    renderNet();
    go('home', true);
    if (Api.configured()) Api.restore().then(() => { if (S.screen === 'home') renderHome(); });
  }

  init().catch((e) => {
    console.error(e);
    document.body.textContent = 'TalkiWalki failed to start: ' + (e && e.message ? e.message : e);
  });
})();
