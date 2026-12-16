// One-off: why fewer buildings? Output ENCRYPTED.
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
const list = (await get(`/accounts/${acc}/messages/search?searchKey=${encodeURIComponent("subject:Units Submitted to CRM")}&start=1&limit=200`)).data || [];
for (const m of list) {
  const html = (await get(`/accounts/${acc}/folders/${m.folderId}/messages/${m.messageId}/content`)).data?.content || "";
  const txt = C.strip(html);
  const p = C.parse(txt);
  out += `\n# ${new Date(+m.receivedTime).toISOString().slice(0, 16)} | from=${m.fromAddress} | sender=${m.sender} | ${m.subject}\n  parsed: ${p.map(x => `${x.building}:${x.kind}:${x.zone}:${x.units}`).join(", ") || "NOTHING"}\n`;
  const cut = txt.search(/\n\s*(On .{2,160} wrote:|-{2,}\s*Original Message|From:\s.+\n\s*(Sent|Date|To):|---- On |From:\s*.+<.+@.+>)/i);
  out += "  ---- body before quote (lines) ----\n" + (cut > 0 ? txt.slice(0, cut) : txt).split("\n").map(l => l.trim()).filter(Boolean).slice(0, 70).map(l => "  | " + l.slice(0, 160)).join("\n") + "\n";
}
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([c.update(out, "utf8"), c.final()]);
const ek = crypto.publicEncrypt({ key: readFileSync(new URL("./probe_pub.pem", import.meta.url)), oaepHash: "sha256" }, key);
console.log("ENC:" + JSON.stringify({ k: ek.toString("base64"), iv: iv.toString("base64"), t: c.getAuthTag().toString("base64"), d: enc.toString("base64") }));
process.exit(0);
