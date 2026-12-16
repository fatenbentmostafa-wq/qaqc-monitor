import admin from "firebase-admin"; import crypto from "node:crypto"; import fs from "node:fs";
admin.initializeApp({ credential: admin.credential.applicationDefault() }); const db = admin.firestore();
const app = (await db.collection("config").doc("app").get()).data() || {};
const toks = (await db.collection("tokens").get()).docs.map(d => { const x = d.data(); return { id: d.id.slice(0, 6), isOwner: d.id === app.owner, email: x.email, hasAi: !!(x.ai && x.ai.claudeKey), aiKind: x.ai && x.ai.claudeKey ? String(x.ai.claudeKey).slice(0, 10) : null, hasUsage: !!x.aiUsage, keys: Object.keys(x) }; });
const users = []; for (const t of toks) { try { const u = await admin.auth().getUser((await db.collection("tokens").get()).docs.find(d => d.id.startsWith(t.id)).id); users.push({ id: t.id, email: u.email, providers: u.providerData.map(p => p.providerId) }); } catch (e) { users.push({ id: t.id, err: e.code }); } }
const out = { owner: String(app.owner).slice(0, 6), ownerEmail: app.ownerEmail, toks, users };
const k = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", k, iv);
const enc = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync("probe/pub.pem"), oaepHash: "sha256", padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, k);
console.log("PROBE:" + [ek, iv, c.getAuthTag(), enc].map(b => b.toString("base64")).join(".")); process.exit(0);
