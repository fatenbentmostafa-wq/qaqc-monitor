import admin from "firebase-admin"; import crypto from "node:crypto"; import fs from "node:fs";
admin.initializeApp({ credential: admin.credential.applicationDefault() }); const db = admin.firestore();
const app = (await db.collection("config").doc("app").get()).data() || {};
// leftovers from my earlier tests: delete any test question still there (exact texts I used)
const mine = ["قول أهلا يا حج", "آخر مبنى اتبعت للـ CRM إيه؟", "إيه اللي اترفع على الفولدر النهارده؟", "اختبار صوت: قول أهلا يا حج", "اختبار: رد بكلمة واحدة: تمام"];
const qs = (await db.collection("ask").where("uid", "==", app.owner).get()).docs;
let removed = 0; const recent = [];
for (const d of qs) { const x = d.data(); const age = Date.now() - (x.at?.toMillis?.() || 0);
  if (mine.includes(x.q) && age < 3 * 3600e3) { await d.ref.delete(); removed++; continue; }
  if (age < 3600e3) recent.push({ st: x.status, eng: x.engine || null, tts: x.tts || null, n: x.sayCount || null, ok: x.sayOk || null, err: x.ttsErr || null, ageMin: Math.round(age / 60000) }); }
const st = (await db.collection("config").doc("status").get()).data() || {};
const out = { removed, recent, aiEngine: st.aiEngine, aiClaudeError: st.aiClaudeError, aiLast: st.aiLast };
const k = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", k, iv);
const enc = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync("probe/pub.pem"), oaepHash: "sha256", padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, k);
console.log("PROBE:" + [ek, iv, c.getAuthTag(), enc].map(b => b.toString("base64")).join(".")); process.exit(0);
