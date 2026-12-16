// One-off: look at the newest dashboard file. Output is ENCRYPTED to watcher/probe_pub.pem (repo logs are public).
import admin from "firebase-admin";
import { readFileSync } from "node:fs";
import crypto from "node:crypto";
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const db = admin.firestore();
let out = "";
const kb = (await db.collection("kb").get()).docs.map(d => ({ id: d.id, ...d.data() }));
const dash = kb.filter(d => /dashboard/i.test(d.n)).sort((a, b) => b.m - a.m);
out += "DASHBOARD FILES:\n" + dash.slice(0, 8).map(d => `${new Date(d.m).toISOString()} ${d.path}/${d.n} len=${(d.text || "").length}`).join("\n") + "\n\n";
const d = dash[0];
if (d) {
  for (const part of (d.text || "").split("\n### Sheet: ").slice(1)) {
    const lines = part.split("\n");
    out += `=== SHEET ${lines[0]} (${lines.length} lines)\n` + lines.slice(1, 26).map(l => l.slice(0, 400)).join("\n") + "\n...\n" + lines.slice(-4).map(l => l.slice(0, 300)).join("\n") + "\n\n";
  }
}
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([c.update(out, "utf8"), c.final()]);
const ek = crypto.publicEncrypt({ key: readFileSync(new URL("./probe_pub.pem", import.meta.url)), oaepHash: "sha256" }, key);
console.log("ENC:" + JSON.stringify({ k: ek.toString("base64"), iv: iv.toString("base64"), t: c.getAuthTag().toString("base64"), d: enc.toString("base64") }));
process.exit(0);
