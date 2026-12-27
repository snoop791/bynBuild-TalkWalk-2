// Browser test of the real UI code (assets/js/*) with two Chromium contexts and a fake microphone.
// Setup: mkdir /tmp/pw && cd /tmp/pw && npm init -y && npm i playwright && npx playwright install chromium
// Run:   PW_DIR=/tmp/pw BASE_URL=http://localhost:3000 node scripts/ui-e2e.mjs
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const dir = process.env.PW_DIR ?? process.cwd();
const { chromium } = createRequire(pathToFileURL(dir + "/x.js"))("playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SHOTS = process.env.SHOTS_DIR;
const sfx = Math.random().toString(36).slice(2, 7);

const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const errors = [];
async function newUser(name, viewport) {
  const ctx = await browser.newContext({ permissions: ["microphone"], viewport: viewport ?? { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/status of 403/.test(m.text())) errors.push(`${name} console: ${m.text()}`); });
  await page.goto(BASE + "/client/index.html");
  await page.waitForSelector("#screen-home:not([hidden])");
  return { ctx, page, name };
}
const shot = async (u, n) => { if (SHOTS) await u.page.screenshot({ path: `${SHOTS}/${n}.png` }); };

async function signup(u) {
  await u.page.click('[data-go="online"]');
  await u.page.waitForSelector("#screen-online-auth:not([hidden])");
  await u.page.fill("#auth-user", `${u.name}_${sfx}`);
  await u.page.fill("#auth-pass", "ui-test-password");
  await u.page.click("#btn-register");
  await u.page.waitForSelector("#screen-online-rooms:not([hidden])");
}
const step = (m) => console.log("  ok  ", m);

const A = await newUser("alice"); const B = await newUser("bob");
await shot(A, "home-en");
assert.equal(await A.page.locator("#badge-offline").textContent(), "Android app only");
step("home screen renders; native-only badge shown in browser");

await signup(A); await signup(B); step("both users registered through the UI");
await A.page.fill("#room-name", `UI Room ${sfx}`); await A.page.click("#btn-create-room");
await A.page.waitForSelector(`#room-list li:has-text("UI Room ${sfx}")`);
await shot(A, "rooms");
step("room created and listed");

for (const u of [A, B]) {
  await u.page.click("#btn-refresh-rooms");
  await u.page.click(`#room-list li:has-text("UI Room ${sfx}") button:has-text("Join")`);
  await u.page.waitForSelector("#screen-comm:not([hidden])");
}
await A.page.waitForFunction(() => document.querySelectorAll("#participants li").length === 2, null, { timeout: 15000 });
await B.page.waitForFunction(() => document.querySelectorAll("#participants li").length === 2, null, { timeout: 15000 });
step("both participants see each other");
await A.page.waitForFunction(() => /audio link ok/.test(document.querySelector("#participants").textContent), null, { timeout: 30000 });
await B.page.waitForFunction(() => /audio link ok/.test(document.querySelector("#participants").textContent), null, { timeout: 30000 });
step("WebRTC audio link established in both browsers (real getUserMedia + RTCPeerConnection)");
await B.page.waitForFunction(() => document.querySelector("#ptt").disabled === false, null, { timeout: 10000 });
assert.match(await A.page.locator("#ind-mic-text").textContent(), /muted/);
step("mic shown as muted/ready while PTT is not pressed");

const box = await A.page.locator("#ptt").boundingBox();
await A.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await A.page.mouse.down();
await A.page.waitForSelector("#ptt.tx");
assert.match(await A.page.locator("#ind-mic-text").textContent(), /LIVE/);
await B.page.waitForFunction(() => /Receiving: alice/.test(document.querySelector("#ind-rx-text").textContent), null, { timeout: 10000 });
await shot(A, "comm-tx"); await shot(B, "comm-rx");
step("PTT down: Alice transmitting (mic LIVE), Bob shows 'Receiving: alice'");
// channel busy: Bob cannot talk over Alice
const bb = await B.page.locator("#ptt").boundingBox();
await B.page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await B.page.mouse.down();
await B.page.waitForFunction(() => document.querySelector("#comm-error").textContent.length > 0, null, { timeout: 5000 });
await B.page.mouse.up();
step("talk-over is refused while the channel is busy");
await A.page.mouse.up();
await A.page.waitForFunction(() => !document.querySelector("#ptt").classList.contains("tx"));
await B.page.waitForFunction(() => /No incoming audio/.test(document.querySelector("#ind-rx-text").textContent), null, { timeout: 10000 });
step("PTT release: transmission ends and Bob returns to idle");

// moderation: Alice (owner) mutes Bob
await A.page.click('#participants li:has-text("bob") button:has-text("Mute")');
await B.page.waitForFunction(() => /MUTED/.test(document.querySelector("#ptt-label").textContent), null, { timeout: 10000 });
step("owner mute is applied to Bob's PTT button");
await A.page.click('#participants li:has-text("bob") button:has-text("Remove")');
await B.page.waitForSelector("#screen-online-rooms:not([hidden])", { timeout: 15000 });
step("kick returns Bob to the room list");

// language switch + RTL
await A.page.click("#btn-leave"); await A.page.waitForSelector("#screen-online-rooms:not([hidden])");
await A.page.click("#btn-back"); await A.page.waitForSelector("#screen-home:not([hidden])");
await A.page.click('[data-go="settings"]'); await A.page.selectOption("#set-lang", "ar"); await A.page.click("#set-save");
await A.page.waitForFunction(() => document.documentElement.dir === "rtl");
await shot(A, "settings-ar");
await A.page.click("#btn-back");
await shot(A, "home-ar");
step("Arabic UI switches the document to RTL dynamically");
await A.page.click('[data-go="settings"]'); await A.page.selectOption("#set-lang", "de"); await A.page.click("#set-save");
await A.page.waitForFunction(() => document.documentElement.lang === "de" && document.documentElement.dir === "ltr");
step("German UI switches back to LTR");
await A.page.click("#btn-back"); await A.page.click('[data-go="radio"]'); await shot(A, "radio-de");
await A.page.click("#btn-back"); await A.page.click('[data-go="status"]'); await A.page.waitForSelector("#feature-list li"); await shot(A, "status-de");
step("radio + status screens render");

await browser.close();
assert.deepEqual(errors, [], "browser errors: " + errors.join(" | "));
step("no JavaScript errors in either browser");
