// Verifies that every locale defines exactly the same keys, and that every key used by the UI exists.
// Run: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../app/src/main/assets/", import.meta.url);
const read = (p) => readFileSync(new URL(p, dir), "utf8");
const manifest = JSON.parse(read("locales/manifest.json"));
const base = JSON.parse(read(`locales/${manifest.default}.json`));

test("every manifest language has a file with identical keys and placeholders", () => {
  for (const lang of manifest.languages) {
    const dict = JSON.parse(read(`locales/${lang.code}.json`));
    assert.deepEqual(Object.keys(dict).sort(), Object.keys(base).sort(), `keys differ in ${lang.code}`);
    for (const key of Object.keys(base)) {
      const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join(",");
      assert.equal(ph(dict[key]), ph(base[key]), `placeholder mismatch ${lang.code}:${key}`);
    }
  }
});

test("RTL languages are flagged", () => {
  assert.equal(manifest.languages.find((l) => l.code === "ar").dir, "rtl");
});

test("static keys used in HTML and JS exist", () => {
  const html = read("index.html");
  const js = ["app", "online", "ptt", "api", "bridge"].map((f) => read(`js/${f}.js`)).join("\n");
  const used = new Set();
  for (const m of html.matchAll(/data-i18n(?:-aria)?="([^"]+)"/g)) used.add(m[1]);
  for (const m of js.matchAll(/\bt\('([\w.\-]+)'/g)) used.add(m[1]);
  const missing = [...used].filter((k) => !k.endsWith(".") && !(k in base));
  assert.deepEqual(missing, []);
});

test("dynamic key families exist", () => {
  const families = {
    "mic.": ["idle", "ready", "live", "denied", "unsupported"],
    "quality.": ["good", "fair", "poor", "none", "link"],
    "tstate.": ["IDLE", "LISTENING", "DISCOVERING", "CONNECTING", "CONNECTED", "RECONNECTING", "ERROR"],
    "peer.": ["connecting", "connected", "unstable"],
    "end.": ["kicked", "deleted", "auth"],
  };
  for (const [prefix, names] of Object.entries(families)) for (const n of names) assert.ok(prefix + n in base, prefix + n);
  const features = JSON.parse(read("feature-status.json"));
  for (const f of features) {
    assert.ok(`feat.${f.id}` in base, `feat.${f.id}`);
    assert.ok(`featnote.${f.id}` in base, `featnote.${f.id}`);
    for (const s of f.status) assert.ok(`st.${s}` in base, `st.${s}`);
  }
});

test("asset directory has expected files", () => {
  assert.ok(readdirSync(new URL("js/", dir)).includes("app.js"));
});
