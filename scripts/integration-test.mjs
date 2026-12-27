// End-to-end API test against a running backend (no mocks).
// Usage: BASE_URL=http://localhost:3000 node scripts/integration-test.mjs
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const suffix = Math.random().toString(36).slice(2, 8);
let passed = 0;

async function call(method, path, { token, body, headers } = {}) {
  const res = await fetch(BASE + "/api" + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json, headers: res.headers };
}
async function step(name, fn) {
  try { await fn(); passed++; console.log("  ok  ", name); }
  catch (e) { console.error("  FAIL", name, "\n      ", e.message); process.exitCode = 1; throw e; }
}

console.log(`Integration test against ${BASE}`);
let alice, bob, publicRoom, privateRoom;

await step("health endpoint answers ok", async () => {
  const r = await call("GET", "/health"); assert.equal(r.status, 200); assert.equal(r.json.ok, true);
});
await step("unauthenticated requests are rejected", async () => {
  assert.equal((await call("GET", "/rooms")).status, 401);
  assert.equal((await call("GET", "/rooms", { token: "a".repeat(64) })).status, 401);
});
await step("registration validates input and creates sessions", async () => {
  assert.equal((await call("POST", "/auth/register", { body: { username: "x", password: "longenough1" } })).status, 400);
  assert.equal((await call("POST", "/auth/register", { body: { username: `alice_${suffix}`, password: "short" } })).status, 400);
  const a = await call("POST", "/auth/register", { body: { username: `alice_${suffix}`, password: "correct horse 1" } });
  assert.equal(a.status, 201); alice = { token: a.json.token, id: a.json.user.id, name: a.json.user.username };
  const b = await call("POST", "/auth/register", { body: { username: `bob_${suffix}`, password: "correct horse 2" } });
  assert.equal(b.status, 201); bob = { token: b.json.token, id: b.json.user.id, name: b.json.user.username };
  assert.equal((await call("POST", "/auth/register", { body: { username: `alice_${suffix}`, password: "another pass 3" } })).status, 409);
});
await step("login works, wrong password is rejected", async () => {
  assert.equal((await call("POST", "/auth/login", { body: { username: alice.name, password: "nope nope nope" } })).status, 401);
  const r = await call("POST", "/auth/login", { body: { username: alice.name, password: "correct horse 1" } });
  assert.equal(r.status, 200); assert.match(r.json.token, /^[a-f0-9]{64}$/);
  const me = await call("GET", "/auth/me", { token: r.json.token }); assert.equal(me.json.user.username, alice.name);
});
await step("rooms: create public + private, duplicate names rejected", async () => {
  const p = await call("POST", "/rooms", { token: alice.token, body: { name: `Lobby ${suffix}`, isPrivate: false } });
  assert.equal(p.status, 201); publicRoom = p.json.room;
  assert.equal((await call("POST", "/rooms", { token: alice.token, body: { name: `Secret ${suffix}`, isPrivate: true } })).status, 400);
  const q = await call("POST", "/rooms", { token: alice.token, body: { name: `Secret ${suffix}`, isPrivate: true, passcode: "1234abcd" } });
  assert.equal(q.status, 201); privateRoom = q.json.room;
  assert.equal((await call("POST", "/rooms", { token: bob.token, body: { name: `Lobby ${suffix}` } })).status, 409);
});
await step("room list shows public rooms, hides foreign private rooms", async () => {
  const forBob = (await call("GET", "/rooms", { token: bob.token })).json.rooms.map((r) => r.name);
  assert.ok(forBob.includes(`Lobby ${suffix}`)); assert.ok(!forBob.includes(`Secret ${suffix}`));
  const forAlice = (await call("GET", "/rooms", { token: alice.token })).json.rooms.map((r) => r.name);
  assert.ok(forAlice.includes(`Secret ${suffix}`));
  const found = await call("GET", `/rooms?name=${encodeURIComponent(`Secret ${suffix}`)}`, { token: bob.token });
  assert.equal(found.json.rooms[0].id, privateRoom.id);
});
await step("private room requires the correct passcode", async () => {
  assert.equal((await call("POST", `/rooms/${privateRoom.id}/join`, { token: bob.token, body: {} })).status, 403);
  assert.equal((await call("POST", `/rooms/${privateRoom.id}/join`, { token: bob.token, body: { passcode: "wrong" } })).status, 403);
  const ok = await call("POST", `/rooms/${privateRoom.id}/join`, { token: bob.token, body: { passcode: "1234abcd" } });
  assert.equal(ok.status, 200);
  await call("POST", `/rooms/${privateRoom.id}/leave`, { token: bob.token });
});

let aliceJoin, bobJoin;
await step("two users join the public room; ICE servers are provided", async () => {
  aliceJoin = await call("POST", `/rooms/${publicRoom.id}/join`, { token: alice.token, body: {} });
  assert.equal(aliceJoin.status, 200); assert.equal(aliceJoin.json.members.length, 1);
  bobJoin = await call("POST", `/rooms/${publicRoom.id}/join`, { token: bob.token, body: {} });
  assert.equal(bobJoin.json.members.length, 2);
  assert.ok(bobJoin.json.iceServers[0].urls.length > 0);
  const ice = await call("GET", "/ice", { token: bob.token }); assert.equal(ice.status, 200);
});
await step("signalling: offer/answer/ICE/PTT are relayed to the right participant only", async () => {
  const sdp = { type: "offer", sdp: "v=0 fake-for-relay-test" };
  assert.equal((await call("POST", `/rooms/${publicRoom.id}/signal`, { token: bob.token, body: { type: "offer", to: alice.id, payload: sdp } })).status, 200);
  assert.equal((await call("POST", `/rooms/${publicRoom.id}/signal`, { token: bob.token, body: { type: "ptt", payload: { active: true } } })).status, 200);
  assert.equal((await call("POST", `/rooms/${publicRoom.id}/signal`, { token: bob.token, body: { type: "bogus", to: alice.id, payload: {} } })).status, 400);
  assert.equal((await call("POST", `/rooms/${publicRoom.id}/signal`, { token: bob.token, body: { type: "offer", to: 999999, payload: {} } })).status, 404);
  const ev = await call("GET", `/rooms/${publicRoom.id}/events?after=${aliceJoin.json.since}&mv=`, { token: alice.token });
  assert.equal(ev.status, 200);
  const types = ev.json.events.map((e) => e.type); assert.deepEqual(types, ["offer", "ptt"]);
  assert.equal(JSON.parse(ev.json.events[0].payload).sdp, sdp.sdp); assert.equal(ev.json.events[0].from, bob.id);
  // the sender never receives own events
  const own = await call("GET", `/rooms/${publicRoom.id}/events?after=${bobJoin.json.since}&mv=${encodeURIComponent(ev.json.version)}`, { token: bob.token });
  assert.equal(own.json.events.length, 0);
});
await step("long-poll returns promptly when the participant list changes", async () => {
  const state = (await call("GET", `/rooms/${publicRoom.id}/events?after=0&mv=`, { token: alice.token })).json;
  const started = Date.now();
  const poll = call("GET", `/rooms/${publicRoom.id}/events?after=${state.last}&mv=${encodeURIComponent(state.version)}`, { token: alice.token });
  setTimeout(() => call("POST", `/rooms/${publicRoom.id}/leave`, { token: bob.token }), 600);
  const r = await poll;
  assert.ok(Date.now() - started < 5000, "poll took too long");
  assert.equal(r.json.members.length, 1);
  bobJoin = await call("POST", `/rooms/${publicRoom.id}/join`, { token: bob.token, body: {} });
});
await step("moderation: only the owner; mute blocks PTT; kick is reported", async () => {
  assert.equal((await call("POST", `/rooms/${publicRoom.id}/moderate`, { token: bob.token, body: { action: "kick", userId: alice.id } })).status, 403);
  assert.equal((await call("POST", `/rooms/${publicRoom.id}/moderate`, { token: alice.token, body: { action: "mute", userId: bob.id } })).status, 200);
  assert.equal((await call("POST", `/rooms/${publicRoom.id}/signal`, { token: bob.token, body: { type: "ptt", payload: { active: true } } })).status, 403);
  assert.equal((await call("POST", `/rooms/${publicRoom.id}/moderate`, { token: alice.token, body: { action: "unmute", userId: bob.id } })).status, 200);
  assert.equal((await call("POST", `/rooms/${publicRoom.id}/signal`, { token: bob.token, body: { type: "ptt", payload: { active: true } } })).status, 200);
  const cursor = bobJoin.json.since;
  assert.equal((await call("POST", `/rooms/${publicRoom.id}/moderate`, { token: alice.token, body: { action: "kick", userId: bob.id } })).status, 200);
  const ev = await call("GET", `/rooms/${publicRoom.id}/events?after=${cursor}&mv=`, { token: bob.token });
  assert.equal(ev.status, 403); assert.equal(ev.json.error.code, "kicked");
});
await step("room deletion is owner-only", async () => {
  assert.equal((await call("DELETE", `/rooms/${publicRoom.id}`, { token: bob.token })).status, 403);
  assert.equal((await call("DELETE", `/rooms/${publicRoom.id}`, { token: alice.token })).status, 200);
  assert.equal((await call("DELETE", `/rooms/${privateRoom.id}`, { token: alice.token })).status, 200);
});
await step("CORS: allowed origin gets headers on preflight, foreign origin does not", async () => {
  const ok = await call("OPTIONS", "/rooms", { headers: { Origin: "https://appassets.androidplatform.net", "Access-Control-Request-Method": "GET" } });
  assert.equal(ok.status, 204); assert.equal(ok.headers.get("access-control-allow-origin"), "https://appassets.androidplatform.net");
  const bad = await call("OPTIONS", "/rooms", { headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "GET" } });
  assert.equal(bad.headers.get("access-control-allow-origin"), null);
});
await step("diagnostics endpoint exposes no secrets or user names", async () => {
  const d = await call("GET", "/diagnostics"); assert.equal(d.status, 200);
  assert.ok(!JSON.stringify(d.json).includes(alice.name)); assert.equal(d.json.database.ok, true);
});
await step("logout invalidates the session token", async () => {
  assert.equal((await call("POST", "/auth/logout", { token: bob.token })).status, 200);
  assert.equal((await call("GET", "/auth/me", { token: bob.token })).status, 401);
});
console.log(`\n${passed} checks passed`);
