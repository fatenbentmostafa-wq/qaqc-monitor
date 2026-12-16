import admin from "firebase-admin"; import crypto from "node:crypto"; import fs from "node:fs"; import { spawnSync } from "node:child_process";
admin.initializeApp({ credential: admin.credential.applicationDefault() }); const db = admin.firestore();
const app = (await db.collection("config").doc("app").get()).data() || {};
const tok = (await db.collection("tokens").doc(app.owner).get()).data() || {};
const key = String((tok.ai || {}).claudeKey || "").trim();
const out = { hasKey: !!key };
if (key) {
  const env = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: key, ANTHROPIC_API_KEY: "" };
  for (const a of [["auth", "status"], ["auth", "status", "--json"]]) { const r = spawnSync("claude", a, { env, encoding: "utf8", timeout: 60000 }); out[a.join(" ")] = (r.stdout + r.stderr).slice(0, 800); }
  const r = spawnSync("claude", ["-p", "ok", "--output-format", "stream-json", "--verbose", "--model", "haiku", "--max-turns", "1"], { env, encoding: "utf8", timeout: 90000 });
  const init = (r.stdout || "").split("\n").map(l => { try { return JSON.parse(l); } catch { return null; } }).find(l => l && l.type === "system" && l.subtype === "init");
  out.initKeys = init ? Object.keys(init) : null; out.initAcct = init ? JSON.stringify(init).match(/"(email|account|organization|subscription|user)[^"]*":[^,}]*/gi) : null;
}
const st = (await db.collection("config").doc("status").get()).data() || {}; out.health = st.health;
const t = (await db.collection("config").doc("status").get()).data().lastRun?.toMillis?.() || 0;
const res = [];
for (let k = 0; k < 3; k++) {
  const before = (await db.collection("config").doc("status").get()).data().lastRun?.toMillis?.() || 0; const t0 = Date.now();
  await db.collection("tokens").doc(app.owner).set({ refreshAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  let ms = null; for (let i = 0; i < 300; i++) { await new Promise(r => setTimeout(r, 100)); const d = (await db.collection("config").doc("status").get()).data(); if ((d.lastRun?.toMillis?.() || 0) > before) { ms = Date.now() - t0; break; } }
  res.push(ms); await new Promise(r => setTimeout(r, 3000));
}
out.refresh = res;
const ref = await db.collection("ask").add({ uid: app.owner, email: app.ownerEmail || "", q: "اختبار صوت: قول أهلا يا حج", status: "new", want: "claude", at: admin.firestore.FieldValue.serverTimestamp() });
const t1 = Date.now(); let ans = null, voice = null;
for (let i = 0; i < 120; i++) { await new Promise(r => setTimeout(r, 1000)); const d = (await ref.get()).data() || {}; if (!ans && d.status === "done") ans = Date.now() - t1; if (d.say) { voice = { ms: Date.now() - t1, kb: Math.round(d.say.length * 0.75 / 1024) }; break; } if (d.tts === "fail") { voice = "fail " + d.ttsErr; break; } }
await ref.delete(); out.answer = ans; out.voice = voice;
const k = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", k, iv);
const enc = Buffer.concat([c.update(JSON.stringify(out).split(key).join("***")), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync("probe/pub.pem"), oaepHash: "sha256", padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, k);
console.log("PROBE:" + [ek, iv, c.getAuthTag(), enc].map(b => b.toString("base64")).join(".")); process.exit(0);
