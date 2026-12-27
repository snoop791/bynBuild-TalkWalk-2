/* Online mode: full-mesh WebRTC audio between room participants.
   Signalling goes through the backend (REST + long-polling, see /api/rooms/:id/events).
   - The newer participant of every pair creates the offer (deterministic, no glare).
   - Microphone track is muted (track.enabled=false) except while push-to-talk is held.
   - Dropped links: the initiator recreates the peer connection; if the server forgot us
     (network gone > 30 s) the session transparently re-joins the room. */
(function () {
  'use strict';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function makeMeter(ctx, stream) {
    try {
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      return () => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
        return Math.min(1, Math.sqrt(sum / buf.length) * 4);
      };
    } catch (e) { return () => 0; }
  }

  class OnlineSession {
    constructor(roomId, ui) {
      this.roomId = roomId;
      this.ui = ui;
      this.peers = new Map();          // userId -> {pc, joinedAt, audio, meter, state, pending}
      this.cooldown = new Map();       // userId -> timestamp until which no reconnect is attempted
      this.members = [];
      this.speaking = new Map();       // userId -> timestamp
      this.cursor = 0;
      this.version = '';
      this.stopped = false;
      this.talking = false;
      this.passcode = '';
      this.abort = null;
      this.stream = null;
      this.track = null;
      this.audioCtx = null;
      this.localMeter = null;
      this.levelTimer = null;
      this.qualityTimer = null;
      this.reconcileTimer = null;
      this.container = null;
    }

    get me() { return this.meInfo; }

    async join(passcode) {
      this.passcode = passcode || '';
      await this.openMic();
      try {
        await this.doJoin();
      } catch (e) {
        this.closeMic();
        throw e;
      }
      this.container = document.createElement('div');
      this.container.hidden = true;
      document.body.appendChild(this.container);
      this.reconcileTimer = setInterval(() => this.reconcile(), 3000);
      this.qualityTimer = setInterval(() => this.measureQuality(), 3000);
      this.pollLoop();
      return { room: this.room };
    }

    async doJoin() {
      this.ui.onConn('connecting');
      const r = await window.Api.post('/rooms/' + this.roomId + '/join', { passcode: this.passcode });
      this.room = r.room;
      this.meInfo = r.me;
      this.iceServers = r.iceServers;
      this.cursor = r.since;
      this.members = r.members;
      this.version = '';
      this.closeAllPeers();
      this.ui.onConn('connected');
      this.publishMembers();
      this.reconcile();
    }

    async openMic() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.ui.onMic('unsupported');
        throw { code: 'mic_unsupported' };
      }
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
          video: false,
        });
      } catch (e) {
        this.ui.onMic('denied');
        throw { code: 'mic_denied' };
      }
      this.track = this.stream.getAudioTracks()[0];
      this.track.enabled = false; // silent until push-to-talk is pressed
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.audioCtx = new AC();
        this.localMeter = makeMeter(this.audioCtx, this.stream);
      }
      this.ui.onMic('ready');
    }

    closeMic() {
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null; this.track = null;
      if (this.audioCtx) { this.audioCtx.close().catch(() => {}); this.audioCtx = null; }
    }

    // ---------- membership & peers ----------

    publishMembers() {
      this.ui.onMembers(this.members, this.speaking, this.meInfo, this.peerStates());
      const names = [];
      this.speaking.forEach((_, uid) => { const m = this.members.find((x) => x.userId === uid); if (m) names.push(m.username); });
      this.ui.onRx(names.length ? names.join(', ') : null);
      this.ui.onActiveSpeaker(this.activeSpeakerMeter());
    }

    peerStates() {
      const o = {};
      this.peers.forEach((p, uid) => { o[uid] = p.state; });
      return o;
    }

    activeSpeakerMeter() {
      for (const uid of this.speaking.keys()) { const p = this.peers.get(uid); if (p) return p.meter; }
      return null;
    }

    isInitiator(m) {
      const mine = this.members.find((x) => x.userId === this.meInfo.userId);
      if (!mine) return false;
      return mine.joinedAt > m.joinedAt || (mine.joinedAt === m.joinedAt && this.meInfo.userId > m.userId);
    }

    reconcile() {
      if (this.stopped) return;
      for (const [uid, p] of this.peers) {
        const m = this.members.find((x) => x.userId === uid);
        if (!m || m.joinedAt !== p.joinedAt) { this.closePeer(uid); this.speaking.delete(uid); }
      }
      for (const m of this.members) {
        if (m.userId === this.meInfo.userId || this.peers.has(m.userId)) continue;
        if (!this.isInitiator(m)) continue;
        if ((this.cooldown.get(m.userId) || 0) > Date.now()) continue;
        this.connectTo(m).catch((e) => console.warn('connectTo failed', e));
      }
    }

    createPeer(m) {
      const pc = new RTCPeerConnection({ iceServers: this.iceServers });
      const peer = { pc, joinedAt: m.joinedAt, audio: null, meter: null, state: 'connecting', pending: [], rtt: null, disconnectTimer: null };
      this.peers.set(m.userId, peer);
      if (this.track) pc.addTrack(this.track, this.stream);
      pc.onicecandidate = (ev) => {
        if (ev.candidate) this.signal('ice', m.userId, ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate);
      };
      pc.ontrack = (ev) => {
        const stream = ev.streams[0] || new MediaStream([ev.track]);
        const audio = new Audio();
        audio.autoplay = true;
        audio.srcObject = stream;
        this.container.appendChild(audio);
        audio.play().catch(() => this.ui.onError('autoplay_blocked'));
        peer.audio = audio;
        if (this.audioCtx) peer.meter = makeMeter(this.audioCtx, stream);
      };
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        clearTimeout(peer.disconnectTimer);
        if (s === 'connected') { peer.state = 'connected'; }
        else if (s === 'connecting' || s === 'new') { peer.state = 'connecting'; }
        else if (s === 'disconnected') {
          peer.state = 'unstable';
          peer.disconnectTimer = setTimeout(() => { if (pc.connectionState !== 'connected') this.failPeer(m.userId, peer); }, 6000);
        } else { this.failPeer(m.userId, peer); return; }
        this.publishMembers();
      };
      return peer;
    }

    failPeer(uid, peer) {
      if (this.peers.get(uid) !== peer) return;
      this.closePeer(uid);
      this.cooldown.set(uid, Date.now() + 2500);
      this.publishMembers();
    }

    async connectTo(m) {
      const peer = this.createPeer(m);
      const offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      await this.signal('offer', m.userId, { sdp: peer.pc.localDescription.sdp, type: 'offer' });
    }

    closePeer(uid) {
      const p = this.peers.get(uid);
      if (!p) return;
      this.peers.delete(uid);
      clearTimeout(p.disconnectTimer);
      try { p.pc.onconnectionstatechange = null; p.pc.onicecandidate = null; p.pc.ontrack = null; p.pc.close(); } catch (e) { /* ignore */ }
      if (p.audio) { p.audio.srcObject = null; p.audio.remove(); }
    }

    closeAllPeers() { Array.from(this.peers.keys()).forEach((uid) => this.closePeer(uid)); this.speaking.clear(); }

    async signal(type, to, payload) {
      try {
        await window.Api.post('/rooms/' + this.roomId + '/signal', { type, to, payload });
      } catch (e) {
        if (e.code === 'muted') this.ui.onError('muted');
        else console.warn('signal failed', type, e.code);
      }
    }

    // ---------- incoming signalling ----------

    async handleEvent(ev) {
      let payload = null;
      try { payload = JSON.parse(ev.payload); } catch (e) { return; }
      const m = this.members.find((x) => x.userId === ev.from);
      if (ev.type === 'ptt') {
        if (!m) return;
        if (payload && payload.active) this.speaking.set(ev.from, Date.now()); else this.speaking.delete(ev.from);
        this.publishMembers();
        return;
      }
      if (!m) return;
      try {
        if (ev.type === 'offer') {
          this.closePeer(ev.from);
          const peer = this.createPeer(m);
          await peer.pc.setRemoteDescription({ type: 'offer', sdp: String(payload.sdp) });
          await this.flushIce(peer);
          const answer = await peer.pc.createAnswer();
          await peer.pc.setLocalDescription(answer);
          await this.signal('answer', ev.from, { sdp: peer.pc.localDescription.sdp, type: 'answer' });
        } else if (ev.type === 'answer') {
          const peer = this.peers.get(ev.from);
          if (peer && peer.pc.signalingState === 'have-local-offer') {
            await peer.pc.setRemoteDescription({ type: 'answer', sdp: String(payload.sdp) });
            await this.flushIce(peer);
          }
        } else if (ev.type === 'ice') {
          const peer = this.peers.get(ev.from);
          if (!peer) return;
          if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(payload).catch(() => {});
          else peer.pending.push(payload);
        }
      } catch (e) {
        console.warn('signal handling failed', ev.type, e);
        const peer = this.peers.get(ev.from);
        if (peer) this.failPeer(ev.from, peer);
      }
    }

    async flushIce(peer) {
      const list = peer.pending; peer.pending = [];
      for (const c of list) await peer.pc.addIceCandidate(c).catch(() => {});
    }

    // ---------- polling loop with reconnection ----------

    async pollLoop() {
      let backoff = 1000;
      while (!this.stopped) {
        this.abort = new AbortController();
        try {
          const r = await window.Api.get('/rooms/' + this.roomId + '/events?after=' + this.cursor + '&mv=' + encodeURIComponent(this.version), this.abort.signal);
          backoff = 1000;
          if (this.connState !== 'connected') { this.connState = 'connected'; this.ui.onConn('connected'); }
          this.cursor = r.last;
          this.version = r.version;
          this.members = r.members;
          this.applyMuteState();
          for (const ev of r.events) await this.handleEvent(ev);
          this.expireSpeakers();
          this.publishMembers();
          this.reconcile();
        } catch (e) {
          if (this.stopped) return;
          if (e && e.name === 'AbortError') continue;
          if (e.code === 'kicked') return this.end('kicked');
          if (e.code === 'not_found') return this.end('deleted');
          if (e.status === 401) return this.end('auth');
          if (e.code === 'not_member') {
            // The server purged us (long network loss). Re-join transparently.
            this.connState = 'reconnecting'; this.ui.onConn('reconnecting');
            try { await this.doJoin(); this.connState = 'connected'; continue; } catch (e2) {
              if (e2.code === 'wrong_passcode' || e2.code === 'not_found') return this.end('deleted');
            }
          }
          this.connState = 'reconnecting';
          this.ui.onConn('reconnecting');
          await sleep(backoff);
          backoff = Math.min(backoff * 2, 10000);
        }
      }
    }

    expireSpeakers() {
      const now = Date.now();
      for (const [uid, t] of this.speaking) if (now - t > 65000) this.speaking.delete(uid);
    }

    applyMuteState() {
      const mine = this.members.find((x) => x.userId === this.meInfo.userId);
      const muted = !!(mine && mine.muted);
      if (muted !== this.muted) {
        this.muted = muted;
        this.ui.onMuted(muted);
        if (muted && this.talking) this.pttUp();
      }
    }

    // ---------- push-to-talk ----------

    async pttDown() {
      if (this.muted) { this.ui.onError('muted'); return false; }
      if (this.speaking.size > 0) { this.ui.onError('channel_busy'); return false; }
      if (!this.track) return false;
      if (this.audioCtx && this.audioCtx.state === 'suspended') await this.audioCtx.resume().catch(() => {});
      this.track.enabled = true;
      this.talking = true;
      this.ui.onMic('live');
      this.signal('ptt', null, { active: true });
      this.levelTimer = setInterval(() => this.ui.onLevel(this.localMeter ? this.localMeter() : 0), 80);
      return true;
    }

    pttUp() {
      if (!this.talking) return;
      this.talking = false;
      if (this.track) this.track.enabled = false;
      clearInterval(this.levelTimer);
      this.ui.onLevel(0);
      this.ui.onMic('ready');
      this.signal('ptt', null, { active: false });
    }

    // ---------- quality ----------

    async measureQuality() {
      let best = null; let connected = 0;
      for (const p of this.peers.values()) {
        if (p.state !== 'connected') continue;
        connected++;
        try {
          const stats = await p.pc.getStats();
          stats.forEach((s) => {
            if (s.type === 'candidate-pair' && s.state === 'succeeded' && s.nominated && typeof s.currentRoundTripTime === 'number') {
              const rtt = Math.round(s.currentRoundTripTime * 1000);
              if (best === null || rtt > best) best = rtt;
            }
          });
        } catch (e) { /* ignore */ }
      }
      let level = 'none';
      if (connected > 0) level = best === null ? 'good' : best < 150 ? 'good' : best < 400 ? 'fair' : 'poor';
      this.ui.onQuality({ level, rtt: best, peers: connected });
    }

    // ---------- moderation ----------

    moderate(action, userId) { return window.Api.post('/rooms/' + this.roomId + '/moderate', { action, userId }); }

    // ---------- teardown ----------

    end(reason) {
      if (this.stopped) return;
      this.stopped = true;
      this.cleanup();
      this.ui.onEnded(reason);
    }

    cleanup() {
      this.pttUp();
      clearInterval(this.reconcileTimer); clearInterval(this.qualityTimer); clearInterval(this.levelTimer);
      if (this.abort) this.abort.abort();
      this.closeAllPeers();
      this.closeMic();
      if (this.container) this.container.remove();
    }

    async leave() {
      if (this.stopped) return;
      this.stopped = true;
      this.cleanup();
      try { await window.Api.post('/rooms/' + this.roomId + '/leave'); } catch (e) { /* presence expires after 30 s */ }
      this.ui.onEnded('left');
    }
  }

  window.OnlineSession = OnlineSession;
})();
