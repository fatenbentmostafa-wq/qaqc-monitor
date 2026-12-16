import admin from "firebase-admin"; import crypto from "node:crypto"; import fs from "node:fs";
admin.initializeApp({ credential: admin.credential.applicationDefault() }); const db = admin.firestore();
const out = {};
const app = (await db.collection("config").doc("app").get()).data() || {};
const tok = ((await db.collection("tokens").doc(app.owner).get()).data() || {}).ai || {};
const key = String(tok.claudeKey || "").trim(); out.keyKind = key.slice(0, 13); out.keyLen = key.length;
const H = { Authorization: "Bearer " + key, "anthropic-beta": "oauth-2025-04-20", "content-type": "application/json" };
for (const u of ["https://api.anthropic.com/api/oauth/usage", "https://api.anthropic.com/api/oauth/profile"]) {
  try { const r = await fetch(u, { headers: H }); out[u.split("/").pop()] = { s: r.status, b: (await r.text()).slice(0, 1500) }; } catch (e) { out[u] = String(e); }
}
// ask a real question as the owner and wait for the live watcher
const ref = await db.collection("ask").add({ uid: app.owner, email: app.ownerEmail || "", q: "اختبار: رد بكلمة واحدة: تمام", status: "new", want: "claude", at: admin.firestore.FieldValue.serverTimestamp() });
for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 5000)); const sn = await ref.get(); if (!sn.exists) { out.ask = "doc vanished at " + i; break; } const d = sn.data(); out.lastStatus = d.status; if (d.status === "done" || d.status === "error") { out.ask = { status: d.status, engine: d.engine, ms: d.ms, a: String(d.a || "").slice(0, 200) }; break; } }
if (!out.ask) out.ask = "timeout"; await ref.delete().catch(()=>{}); out.ownerSet = !!app.owner;
const st = (await db.collection("config").doc("status").get()).data() || {}; out.status = { aiEngine: st.aiEngine, aiClaudeError: st.aiClaudeError, aiLast: st.aiLast };
const k = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", k, iv);
const enc = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync("probe/pub.pem"), oaepHash: "sha256", padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, k);
console.log("PROBE:" + [ek, iv, c.getAuthTag(), enc].map(b => b.toString("base64")).join("."));
process.exit(0);
