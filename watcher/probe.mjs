// One-off: where are the other CRM mails? Output ENCRYPTED (public repo logs).
import admin from "firebase-admin";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { makeCRM } from "./crm.mjs";
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const db = admin.firestore();
const z = (await db.collection("private").doc("zoho").get()).data();
const r = await fetch("https://accounts.zoho.com/oauth/v2/token", { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token",
  client_id: process.env.ZOHO_CLIENT_ID, client_secret: process.env.ZOHO_CLIENT_SECRET, refresh_token: z.refresh }) });
const tok = (await r.json()).access_token;
const M = "https://mail.zoho.com/api";
const get = async p => { const x = await fetch(M + p, { headers: { Authorization: "Zoho-oauthtoken " + tok } }); return x.json(); };
const C = makeCRM({ db: { collection: () => ({ doc: () => ({}) }) } });
let out = "";
const acc = (await get("/accounts")).data[0].accountId;
const folders = (await get(`/accounts/${acc}/folders`)).data || [];
out += "FOLDERS: " + folders.map(f => `${f.folderName}(${f.folderId})`).join(" | ") + "\n\n";
const seen = {};
for (const key of ["CRM", "Handover", "Hand Over", "Handing Over", "Ready for inspection", "Units Submitted"]) {
  for (const mode of ["subject", "content"]) {
    for (let start = 1; start <= 601; start += 200) {
      const j = await get(`/accounts/${acc}/messages/search?searchKey=${encodeURIComponent(`${mode}:${key}`)}&start=${start}&limit=200&includeto=true`);
      const list = j.data || [];
      for (const m of list) { const s = seen[m.messageId] ||= { m, keys: new Set() }; s.keys.add(mode + ":" + key); }
      if (list.length < 200) break;
    }
  }
}
const msgs = Object.values(seen).sort((a, b) => +b.m.receivedTime - +a.m.receivedTime);
out += `MATCHED MESSAGES: ${msgs.length}\n`;
const bySubj = {};
for (const { m } of msgs) { const k = String(m.subject || "").replace(/^(re|fw|fwd)\s*:\s*/gi, "").trim(); (bySubj[k] ||= []).push(m); }
out += "\nSUBJECTS (count, newest, folder):\n" + Object.entries(bySubj).sort((a, b) => b[1].length - a[1].length).slice(0, 60)
  .map(([k, v]) => `${v.length} | ${new Date(+v[0].receivedTime).toISOString().slice(0, 10)} | ${(folders.find(f => f.folderId == v[0].folderId) || {}).folderName || v[0].folderId} | ${k}`).join("\n") + "\n";
// for mails that mention CRM/handover, show what the parser finds + a body snippet when it finds nothing
out += "\nPARSE CHECK (newest 60 that mention CRM/handover):\n";
let n = 0;
for (const { m } of msgs) {
  if (!/crm|hand/i.test(m.subject || "") && !/crm|hand/i.test(m.summary || "")) continue;
  if (n++ >= 60) break;
  let html = "";
  try { html = (await get(`/accounts/${acc}/folders/${m.folderId}/messages/${m.messageId}/content`)).data?.content || ""; } catch {}
  const txt = C.strip(html), p = C.parse(txt);
  out += `\n# ${new Date(+m.receivedTime).toISOString().slice(0, 16)} | ${m.sender || m.fromAddress} | ${m.subject}\n  parsed: ${p.map(x => `${x.building}:${x.kind}:${x.zone}:${x.units}`).join(", ") || "NOTHING"}\n`;
  if (!p.length) out += "  body: " + txt.replace(/\s+/g, " ").slice(0, 700) + "\n";
}
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([c.update(out, "utf8"), c.final()]);
const ek = crypto.publicEncrypt({ key: readFileSync(new URL("./probe_pub.pem", import.meta.url)), oaepHash: "sha256" }, key);
console.log("ENC:" + JSON.stringify({ k: ek.toString("base64"), iv: iv.toString("base64"), t: c.getAuthTag().toString("base64"), d: enc.toString("base64") }));
process.exit(0);
