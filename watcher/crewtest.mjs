// One-off crew test that Kareem asked for (Dec 18 2026: «جرّبي انتي من عندك وشوفي هيردوا بالعامية ولا لأ»).
// Sends one short line to every crew member as Kareem (normal asks — he sees them in «الكل»), waits for the answers,
// and prints them ENCRYPTED to watcher/probe_pub.pem (the repo and its logs are public). Never prints keys or plain answers.
import admin from "firebase-admin";
import { readFileSync } from "node:fs";
import { publicEncrypt, randomBytes, createCipheriv, constants } from "node:crypto";
admin.initializeApp();
const db = admin.firestore(), FV = admin.firestore.FieldValue;
const app = (await db.collection("config").doc("app").get()).data() || {};
const uid = app.owner, email = String(app.ownerEmail || "").toLowerCase();
if (!uid) { console.log("no owner"); process.exit(0); }
const LINES = [
  ["hayam", "صباح الخير يا هيام، عاملة إيه؟"],
  ["memory", "إزيك يا ذاكرة، قوليلي في سطر إنتي بتعملي إيه؟"],
  ["watcher", "إزيك يا مراقب، السيستم عامل إيه النهارده؟"],
  ["designer", "إزيك يا مصمم، عرّفني بنفسك في سطرين."],
  ["researcher", "إزيك يا باحث، عرّفني بنفسك في سطرين."],
  ["coach", "إزيك يا كوتش، إيه آخر سكيل اتعلمتوها؟"],
  ["team", "صباح الخير يا جماعة"]
];
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
const t0 = Date.now(), ids = [];
for (const [to, q] of LINES.filter(([t]) => !ONLY || ONLY.includes(t))) {
  const ref = await db.collection("ask").add({ uid, email, q, want: "claude", ...(to === "hayam" ? {} : { to }), ttsLocal: true, status: "new", at: FV.serverTimestamp(), test: "crew-dialect" });
  ids.push([to, ref]); await new Promise(r => setTimeout(r, 400));
}
const out = {};
while (Date.now() - t0 < 240000) {
  let left = 0;
  for (const [to, ref] of ids) { const d = (await ref.get()).data() || {}; if (d.status === "done" || d.status === "error") out[to] = { q: d.q, a: d.a, replies: d.replies, ms: d.ms, engine: d.engine, status: d.status }; else left++; }
  if (!left) break; await new Promise(r => setTimeout(r, 4000));
}
for (const [to] of ids) if (!out[to]) out[to] = { status: "no answer in 4 min" };
const key = randomBytes(32), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([c.update(JSON.stringify(out)), c.final()]), tag = c.getAuthTag();
const ek = publicEncrypt({ key: readFileSync(new URL("./probe_pub.pem", import.meta.url)), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
console.log("PROBE:" + [ek, iv, tag, enc].map(b => b.toString("base64")).join("."));
process.exit(0);
