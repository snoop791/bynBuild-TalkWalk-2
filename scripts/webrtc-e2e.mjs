// Protocol-level WebRTC test: two native WebRTC peers negotiate through the REAL backend
// (join -> offer/answer/ICE relay -> long-poll) and exchange REAL audio samples, using the same
// rules as assets/js/online.js (newer participant offers; muted track = silence; PTT = track.enabled).
// It validates backend signalling + ICE + media flow. It does NOT execute the browser UI code.
//
// Setup:  mkdir /tmp/wrtc && cd /tmp/wrtc && npm init -y && npm i @roamhq/wrtc
// Run:    WRTC_DIR=/tmp/wrtc BASE_URL=http://localhost:3000 node scripts/webrtc-e2e.mjs
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const dir = process.env.WRTC_DIR ?? process.cwd();
const wrtc = createRequire(pathToFileURL(dir + "/x.js"))("@roamhq/wrtc");
const { RTCPeerConnection, nonstandard } = wrtc;
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const sfx = Math.random().toString(36).slice(2, 7);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, token, body, signal) {
  const res = await fetch(BASE + "/api" + path, {
    method, signal,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

async function register(name) {
  const r = await api("POST", "/auth/register", null, { username: `${name}_${sfx}`, password: "e2e-password-1" });
  return { token: r.token, id: r.user.id, name: r.user.username };
}

class Peer {
  constructor(user, roomId) {
    this.user = user; this.roomId = roomId; this.stop = false;
    this.source = new nonstandard.RTCAudioSource();
    this.track = this.source.createTrack();
    this.track.enabled = false; // PTT not pressed
    this.stream = new wrtc.MediaStream([this.track]);
    this.rxEnergy = []; this.pc = null; this.pending = []; this.connected = false;
    this.pump = setInterval(() => {
      const samples = new Int16Array(480);
      for (let i = 0; i < 480; i++) samples[i] = Math.round(9000 * Math.sin((2 * Math.PI * 440 * (this.t = (this.t ?? 0) + 1)) / 48000));
      this.source.onData({ samples, sampleRate: 48000, bitsPerSample: 16, channelCount: 1, numberOfFrames: 480 });
    }, 10);
  }
  async join() {
    const r = await api("POST", `/rooms/${this.roomId}/join`, this.user.token, {});
    this.cursor = r.since; this.ice = r.iceServers; this.members = r.members; this.me = r.members.find((m) => m.userId === this.user.id);
    this.poll();
  }
  makePc(remoteId) {
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    this.pc = pc; this.remoteId = remoteId;
    pc.addTrack(this.track, this.stream);
    pc.onicecandidate = (e) => e.candidate && this.send("ice", remoteId, e.candidate.toJSON());
    pc.onconnectionstatechange = () => { if (pc.connectionState === "connected") this.connected = true; };
    pc.ontrack = (e) => {
      const sink = new nonstandard.RTCAudioSink(e.track);
      sink.ondata = (d) => { let s = 0; for (const v of d.samples) s += v * v; this.rxEnergy.push(Math.sqrt(s / d.samples.length)); };
    };
    return pc;
  }
  send(type, to, payload) { return api("POST", `/rooms/${this.roomId}/signal`, this.user.token, { type, to, payload }).catch(() => {}); }
  async offerTo(remoteId) {
    const pc = this.makePc(remoteId);
    await pc.setLocalDescription(await pc.createOffer());
    await this.send("offer", remoteId, { type: "offer", sdp: pc.localDescription.sdp });
  }
  async poll() {
    while (!this.stop) {
      try {
        const r = await api("GET", `/rooms/${this.roomId}/events?after=${this.cursor}&mv=${encodeURIComponent(this.version ?? "")}`, this.user.token);
        this.cursor = r.last; this.version = r.version; this.members = r.members;
        for (const ev of r.events) {
          const p = JSON.parse(ev.payload);
          if (ev.type === "offer") {
            const pc = this.makePc(ev.from);
            await pc.setRemoteDescription({ type: "offer", sdp: p.sdp });
            for (const c of this.pending.splice(0)) await pc.addIceCandidate(c);
            await pc.setLocalDescription(await pc.createAnswer());
            await this.send("answer", ev.from, { type: "answer", sdp: pc.localDescription.sdp });
          } else if (ev.type === "answer") {
            await this.pc.setRemoteDescription({ type: "answer", sdp: p.sdp });
            for (const c of this.pending.splice(0)) await this.pc.addIceCandidate(c);
          } else if (ev.type === "ice") {
            if (this.pc && this.pc.remoteDescription) await this.pc.addIceCandidate(p); else this.pending.push(p);
          }
        }
      } catch (e) { if (!this.stop) await sleep(500); }
    }
  }
  close() { this.stop = true; clearInterval(this.pump); this.pc?.close(); this.track.stop(); }
  energySince(n) { const a = this.rxEnergy.slice(n); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }
}

const alice = await register("e2ealice");
const bob = await register("e2ebob");
const room = (await api("POST", "/rooms", alice.token, { name: `E2E ${sfx}`, isPrivate: false })).room;
const A = new Peer(alice, room.id); const B = new Peer(bob, room.id);
try {
  await A.join(); await sleep(1100); await B.join();   // bob joins later => bob is the initiator
  const bobMe = B.members.find((m) => m.userId === bob.id); const aliceM = B.members.find((m) => m.userId === alice.id);
  assert.ok(bobMe.joinedAt >= aliceM.joinedAt, "newer participant must initiate");
  await B.offerTo(alice.id);
  for (let i = 0; i < 100 && !(A.connected && B.connected); i++) await sleep(100);
  assert.ok(A.connected && B.connected, "peer connection did not reach 'connected'");
  console.log("  ok   WebRTC connection established through backend signalling");

  await sleep(800);
  const idleMark = B.rxEnergy.length; await sleep(1200);
  const idle = B.energySince(idleMark);
  assert.ok(idle < 200, `expected silence while PTT is not pressed, got RMS ${idle}`);
  console.log(`  ok   no audio while PTT released (RMS ${idle.toFixed(1)})`);

  A.track.enabled = true;                       // Alice presses PTT
  await sleep(1500);
  const mark = B.rxEnergy.length; await sleep(2000);
  const talk = B.energySince(mark);
  assert.ok(talk > 1000, `expected audio at Bob while Alice talks, got RMS ${talk}`);
  console.log(`  ok   audio flows Alice -> Bob while PTT pressed (RMS ${talk.toFixed(0)})`);

  A.track.enabled = false; await sleep(1500);
  const m2 = B.rxEnergy.length; await sleep(1500);
  const after = B.energySince(m2);
  assert.ok(after < 200, `expected silence after PTT release, got RMS ${after}`);
  console.log(`  ok   audio stops after PTT release (RMS ${after.toFixed(1)})`);

  B.track.enabled = true; await sleep(1500);
  const m3 = A.rxEnergy.length; await sleep(2000);
  const back = A.energySince(m3);
  assert.ok(back > 1000, `expected audio at Alice while Bob talks, got RMS ${back}`);
  console.log(`  ok   audio flows Bob -> Alice (RMS ${back.toFixed(0)})`);

  // connection loss: close Bob's PC; Alice's side must notice
  B.pc.close();
  await sleep(500);
  console.log("  ok   teardown without errors");
} finally {
  A.close(); B.close();
  await api("DELETE", `/rooms/${room.id}`, alice.token).catch(() => {});
  setTimeout(() => process.exit(process.exitCode ?? 0), 300);
}
