import admin from "firebase-admin"; import crypto from "node:crypto"; import fs from "node:fs"; import { spawnSync } from "node:child_process";
admin.initializeApp({ credential: admin.credential.applicationDefault() }); const db = admin.firestore();
const app = (await db.collection("config").doc("app").get()).data() || {};
const key = String((((await db.collection("tokens").doc(app.owner).get()).data() || {}).ai || {}).claudeKey || "").trim();
const r = spawnSync("claude", ["-p", "say ok", "--output-format", "stream-json", "--verbose", "--model", "haiku", "--max-turns", "1"], { env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: key, ANTHROPIC_API_KEY: "" }, encoding: "utf8", timeout: 120000 });
const lines = (r.stdout || "").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const out = { types: lines.map(l => l.type + (l.subtype ? ":" + l.subtype : "")), rate: lines.filter(l => JSON.stringify(l).toLowerCase().includes("rate") || /limit|usage/.test(l.type)).map(l => JSON.stringify(l).slice(0, 1500)),
  result: lines.filter(l => l.type === "result").map(l => ({ usage: l.usage, cost: l.total_cost_usd, keys: Object.keys(l) })) };
const k = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", k, iv);
const enc = Buffer.concat([c.update(JSON.stringify(out).replaceAll(key, "***")), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync("probe/pub.pem"), oaepHash: "sha256", padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, k);
console.log("PROBE:" + [ek, iv, c.getAuthTag(), enc].map(b => b.toString("base64")).join("."));
