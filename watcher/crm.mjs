// CRM e-mails → units sent, checked against the newest dashboard on WorkDrive.
// Reads Zoho Mail (scopes ZohoMail.accounts.READ, ZohoMail.messages.READ), never prints mail content in logs.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const MAIL = process.env.ZOHO_MAIL_API || "https://mail.zoho.com/api";
const SENDERS = ["luqman.mohamed@medicon.co"];   // only these senders count
const SUBJECTS = [
  { kind: "crm", re: /units\s+submitted\s+to\s+crm/i, search: "Units Submitted to CRM" },
];

// WhatsApp to Kareem via CallMeBot (free, personal use: messages go to his own number).
// Secrets WHATSAPP_PHONE (+20…) and CALLMEBOT_APIKEY — added by Kareem; never printed.
export async function whatsapp(text, phone, key) {
  return false;   // v58: Kareem turned WhatsApp off («مش شغالة ومش عايزها») — nothing is sent any more
  phone = String(phone || process.env.WHATSAPP_PHONE || "").replace(/[^\d+]/g, ""); key = String(key || process.env.CALLMEBOT_APIKEY || "").trim();
  if (!phone || !key) return false;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(phone)}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(key)}`);
      const body = await r.text();
      if (r.ok && !/error|invalid|not\s+allowed/i.test(body.slice(0, 300))) { console.log("whatsapp: sent"); return true; }
      console.log("whatsapp: refused", r.status);
    } catch (e) { console.log("whatsapp: failed", e.message); }
    await new Promise(s => setTimeout(s, 8000));
  }
  return false;
}
// who gets WhatsApp: allowed members who turned it on in the app (tokens/{uid}.wa)
export async function waTargetsFrom(db) {
  return [];   // v58: WhatsApp off
  const app = (await db.collection("config").doc("app").get()).data() || {};
  const allowed = new Set([...(app.emails || []), app.ownerEmail || ""].map(x => String(x).toLowerCase()));
  return (await db.collection("tokens").get()).docs.map(d => d.data())
    .filter(d => d.wa && d.wa.on !== false && d.wa.phone && d.wa.key && allowed.has(String(d.email || "").toLowerCase())).map(d => d.wa);
}
function waText(list) {
  const at = new Date(Math.max(...list.map(x => x.at)));
  const when = at.toLocaleString("ar-EG", { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit" });
  const line = x => `• *${x.building}*${x.zone ? " – Zone " + x.zone : ""}${x.units ? ` – ${x.units} وحدة` : x.groupUnits ? ` – ${x.groupUnits} وحدة مع بعض` : ""}  ${x.dash === "ok" ? "✅ متحدث في الداشبورد" : "⚠️ لسه مش متحدث على السيرفر"}`;
  const crm = list.filter(x => x.kind !== "ho"), ho = list.filter(x => x.kind === "ho");
  let t = `🔔 *في تحديث من م. لقمان* (${when})\n`;
  if (crm.length) t += `\n🔍 *اتبعت لفحص الـ CRM:*\n${crm.map(line).join("\n")}\n`;
  if (ho.length) t += `\n🔑 *جاهز للتسليم (Handover):*\n${ho.map(line).join("\n")}\n`;
  t += list.some(x => x.dash !== "ok") ? "\n👉 *محتاجين نحدّث الداشبورد على السيرفر.*" : "\n👍 الداشبورد متحدث بالفعل.";
  return t + "\n\n— QA-QC Monitor";
}

export function makeCRM({ db, admin, zget, notify }) {
  const col = db.collection("crm"), metaRef = db.collection("private").doc("crm");

  // everyone (allowed in config/app) who turned WhatsApp on in the app's menu
  const waTargets = () => waTargetsFrom(db);

  async function mget(tok, path) {
    const r = await fetch(MAIL + path, { headers: { Authorization: "Zoho-oauthtoken " + tok, Accept: "application/json" } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Mail ${r.status} ${j?.data?.errorCode || j?.status?.description || ""}`.trim());
    return j;
  }

  let accountId = null;
  async function account(tok) {
    if (accountId) return accountId;
    const j = await mget(tok, "/accounts");
    accountId = j.data?.[0]?.accountId;
    if (!accountId) throw new Error("no mail account");
    return accountId;
  }

  const strip = h => String(h || "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[ \t]+/g, " ");

  // «Zone: 3A - 1 … Building : 448 Ready for inspection … Total 14 units» (several blocks per mail).
  // Only the new part of a reply: cut at the quoted older message.
  // Kareem: look ONLY at the block «Zone: 1C-2 / Building : B 255 Ready for Handing Over. / Total units : 5».
  // Every reply quotes the whole thread («From: … / Date: …» or «---- On <date> … wrote ----»), so each mail is
  // split into its quoted messages; each one keeps its own sender and date → the full history back to the start.
  const HO = /hand\s*-?\s*(?:ing\s*)?over|\bh\s*\.?\s*o\b|تسليم/i;
  const INSP = /inspect|معاينة|فحص/i;
  function segments(text, topFrom, topAt) {
    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    const segs = [{ from: topFrom, at: topAt, lines: [] }];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const on = /^-{2,}\s*On\s+(.+?\d{1,2}:\d{2}(?::\d{2})?\s*[+-]?\d{0,4})\s+(.*?)\s*<\s*([^>\s]+@[^>\s]+)\s*>\s*wrote/i.exec(l);
      if (on) { segs.push({ from: on[3].toLowerCase(), at: Date.parse(on[1]) || 0, lines: [] }); continue; }
      const fr = /^From:\s*.*?<\s*([^>\s]+@[^>\s]+)\s*>/i.exec(l);
      if (fr) {
        let at = 0, j = i + 1;
        for (; j < Math.min(lines.length, i + 6); j++) { const d = /^(?:Date|Sent):\s*(.+)$/i.exec(lines[j]); if (d) { at = Date.parse(d[1]) || 0; } if (/^Subject:/i.test(lines[j])) break; }
        segs.push({ from: fr[1].toLowerCase(), at, lines: [] });
        i = j;                       // skip the header lines (To/Cc/Date/Subject)
        continue;
      }
      if (/^(?:On .{2,160} wrote:|-{2,}\s*Original Message)/i.test(l)) { segs.push({ from: "", at: 0, lines: [] }); continue; }
      segs[segs.length - 1].lines.push(l);
    }
    return segs;
  }
  function parseLines(lines) {
    const intro = lines.slice(0, 4).join(" ");
    const mailKind = HO.test(intro) && !INSP.test(intro) ? "ho" : "crm";
    const out = [];
    let zone = "";
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const z = /^\W*zone\s*[:\-]?\s*([0-9]{1,2}\s*[A-Z]\s*-?\s*\d)\b/i.exec(l);
      if (z) { zone = z[1].replace(/\s+/g, "").toUpperCase().replace(/^(\d+[A-Z])(\d)$/, "$1-$2"); continue; }
      const b = /^\W*(?:buildings?|bldgs?\.?)\s*(?:no\.?|number|#)?\s*[:\-]?\s*(.*)$/i.exec(l) || /^\s*:\s*(b\s*-?\s*\d{3}.*)$/i.exec(l);   // «: B 256 …» continues the line above
      if (!b) continue;
      const head = b[1].split(/ready|is\s|are\s/i)[0];
      const nums = [...new Set(head.match(/\b\d{3}\b/g) || [])];
      if (!nums.length) continue;
      let units = null;
      const same = /(\d{1,4})\s*units?\b/i.exec(l.split(/ready/i)[1] || "");
      if (same) units = +same[1];
      for (let k = i + 1; !units && k < Math.min(lines.length, i + 3); k++) {
        if (/^\W*(?:buildings?|bldgs?|zone)\b/i.test(lines[k]) || /^\s*:\s*b\s*-?\s*\d{3}/i.test(lines[k])) break;
        const t = /total\s*(?:no\.?\s*of\s*)?units?\s*[:\-=]?\s*(\d{1,4})/i.exec(lines[k]) || /total\s*:?\s*(\d{1,4})\s*units?/i.exec(lines[k]);
        if (t) units = +t[1];
      }
      const nextCont = /^\s*:\s*b\s*-?\s*\d{3}/i.test(lines[i + 1] || "") ? lines[i + 1] : "";
      const kind = HO.test(l) ? "ho" : INSP.test(l) ? "crm" : HO.test(nextCont) ? "ho" : INSP.test(nextCont) ? "crm" : mailKind;
      for (const n of nums) out.push({ building: "B" + n, zone, kind, units: nums.length === 1 ? units : null, groupUnits: nums.length > 1 ? units : null, group: nums.length > 1 ? nums.map(n => "B" + n).join(" & ") : "" });
    }
    const seen = new Set();
    return out.filter(x => !seen.has(x.building + x.kind) && seen.add(x.building + x.kind));
  }
  // compat: parse(text) = the top message only
  function parse(text) { return parseLines(segments(text, "", 0)[0].lines); }

  // newest dashboard → { file, date, rows: { B448: {zone, units, stage, crmDate, snagDate, hoDate} } }
  let dashCache = null;
  async function dashboard(tok, items, download) {
    const files = Object.entries(items).filter(([, x]) => !x.f && /qa-?qc_dashboard_.*\.xlsx$/i.test(x.n)).sort((a, b) => b[1].m - a[1].m);
    if (!files.length) return null;
    const [id, x] = files[0];
    if (dashCache && dashCache.id === id && dashCache.m === x.m) return dashCache;
    const XLSX = require("xlsx");
    const wb = XLSX.read(await download(tok, id), { type: "buffer" });
    const sn = wb.SheetNames.find(s => /qc\s*summary/i.test(s));
    const rows = {};
    if (sn) {
      const a = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: false, defval: "" });
      const hi = a.findIndex(r => r.some(c => /^building$/i.test(String(c).trim())) && r.some(c => /qc\s*stage/i.test(c)));
      if (hi >= 0) {
        const h = a[hi].map(c => String(c).trim().toLowerCase());
        const col = re => h.findIndex(c => re.test(c));
        const cB = col(/^building$/), cZ = col(/^zone$/), cU = col(/^units$/), cS = col(/qc\s*stage/),
          cC = col(/qc\s*email\s*to\s*crm/), cN = col(/crm\s*snag/), cH = col(/ready\s*for\s*handover/);
        for (const r of a.slice(hi + 1)) {
          const b = String(r[cB] || "").trim().toUpperCase(); if (!/^B\d{3}$/.test(b)) continue;
          rows[b] = { zone: r[cZ] || "", units: r[cU] || "", stage: r[cS] || "", crmDate: cC >= 0 ? r[cC] : "", snagDate: cN >= 0 ? r[cN] : "", hoDate: cH >= 0 ? r[cH] : "" };
        }
      }
    }
    const dm = /(\d{1,2})-(\d{1,2})-(\d{4})/.exec(x.n);
    const date = dm ? Date.UTC(+dm[3], +dm[2] - 1, +dm[1]) : x.m;
    dashCache = { id, m: x.m, file: x.n, link: x.l || "", date, rows };
    console.log(`crm: dashboard has ${Object.keys(rows).length} buildings`);
    return dashCache;
  }

  const dmy = s => { const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(s || "")); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : 0; };
  function check(entry, dash) {
    if (!dash) return { dash: "none", dashNote: "مفيش داشبورد على السيرفر" };
    const row = dash.rows[entry.building];
    const base = { dashFile: dash.file, dashLink: dash.link, dashDate: dash.date };
    if (!row) return { ...base, dash: "missing", dashNote: "المبنى مش موجود في آخر داشبورد" };
    const info = { dashStage: row.stage, dashCrmDate: row.crmDate || "", dashHoDate: row.hoDate || "" };
    // Kareem: the date doesn't matter — it's enough that the dashboard shows the step
    if (entry.kind === "ho") {
      const ok = !!String(row.hoDate || "").trim() || /hand\s*-?\s*over|handed/i.test(row.stage);
      return { ...base, ...info, dash: ok ? "ok" : "missing", dashNote: ok ? "متحدث في الداشبورد (Ready for Handover)" : "لسه مش متحدث على السيرفر (Ready for Handover)" };
    }
    const ok = /crm|hand\s*-?\s*over|ready/i.test(row.stage) || !!String(row.crmDate || "").trim();
    return { ...base, ...info, dash: ok ? "ok" : "missing", dashNote: ok ? "متحدث في الداشبورد" : "لسه مش متحدث على السيرفر" };
  }

  async function sync(tok, items, download) {
    let acc;
    try { acc = await account(tok); }
    catch (e) { if (/401|403|INVALID_OAUTHSCOPE|scope/i.test(e.message)) { console.log("crm: mail not connected yet"); return; } throw e; }
    let meta = (await metaRef.get()).data() || {};
    let quiet = false;
    if (meta.v !== 6) {   // v6: whole thread history from the quoted messages: lenient parser (CRM + Handover) → rebuild once, without push spam
      const old = await col.get();
      for (let i = 0; i < old.docs.length; i += 400) { const b = db.batch(); old.docs.slice(i, i + 400).forEach(d => b.delete(d.ref)); await b.commit(); }
      meta = {}; quiet = true; console.log("crm: rebuilding list (v6)");
    }
    const done = new Set(meta.done || []);
    const found = [];
    for (const S of SUBJECTS) {
      let list = [];
      try {
        const q = encodeURIComponent(`subject:${S.search}`);
        for (let start = 1; start <= 801; start += 200) {
          const part = (await mget(tok, `/accounts/${acc}/messages/search?searchKey=${q}&start=${start}&limit=200`)).data || [];
          list.push(...part); if (part.length < 200) break;
        }
      } catch (e) { console.log("crm: search failed, scanning inbox:", e.message); }
      if (!list.length) list = ((await mget(tok, `/accounts/${acc}/messages/view?limit=150`)).data || []);
      for (const m of list) if (S.re.test(m.subject || "") && SENDERS.includes(String(m.fromAddress || "").toLowerCase().trim())) found.push(m);
    }
    const dash = await dashboard(tok, items, download).catch(e => { console.log("crm: dashboard read failed:", e.message); return null; });
    const fresh = [], seenIds = new Set();
    for (const m of found.sort((a, b) => +a.receivedTime - +b.receivedTime)) {
      if (done.has(m.messageId)) continue;
      let html = "";
      try { html = (await mget(tok, `/accounts/${acc}/folders/${m.folderId}/messages/${m.messageId}/content`)).data?.content || ""; }
      catch (e) { console.log("crm: content failed:", e.message); continue; }
      const segs = segments(strip(html), String(m.fromAddress || "").toLowerCase().trim(), +m.receivedTime || Date.now());
      for (const sg of segs) {
        if (!SENDERS.includes(sg.from) || !sg.at) continue;
        const sid = "s" + Math.floor(sg.at / 60000);              // same quoted message in many replies → same id
        for (const u of parseLines(sg.lines)) {
          const id = `${sid}_${u.building}_${u.kind}`;
          if (seenIds.has(id)) continue;
          seenIds.add(id);
          const ref = col.doc(id);
          if ((await ref.get()).exists) continue;
          const entry = { ...u, at: sg.at, msgId: sid, from: "Luqman Mohamed", fromAddr: sg.from, subject: String(m.subject || "").slice(0, 200) };
          const st = check(entry, dash);
          await ref.set({ ...entry, ...st, at: admin.firestore.Timestamp.fromMillis(sg.at), checkedAt: admin.firestore.FieldValue.serverTimestamp() });
          fresh.push({ ...entry, ...st });
        }
      }
      done.add(m.messageId);
    }
    // re-check older entries that weren't in the dashboard yet (a newer dashboard may have them now)
    if (dash) {
      const open = await col.where("dash", "in", ["missing", "old", "none"]).limit(200).get();
      for (const d of open.docs) {
        const e = d.data(); const st = check({ ...e, at: e.at.toMillis() }, dash);
        if (st.dash !== e.dash || st.dashFile !== e.dashFile) await d.ref.update({ ...st, checkedAt: admin.firestore.FieldValue.serverTimestamp() });
      }
    }
    await metaRef.set({ v: 6, done: [...done].slice(-500), at: Date.now() });
    if (fresh.length) { const c = k => fresh.filter(f => f.kind === k).length; console.log(`crm: new entries ${fresh.length} (crm ${c("crm")}, handover ${c("ho")}, in dashboard ${fresh.filter(f => f.dash === "ok").length})${quiet ? " — rebuild, no push" : ""}`); }
    if (fresh.length && !quiet) {
      // one WhatsApp per Luqman e-mail
      const byMail = {}; for (const f of fresh) (byMail[f.msgId] ||= []).push(f);
      const targets = await waTargets();
      for (const list of Object.values(byMail)) for (const t of targets) await whatsapp(waText(list), t.phone, t.key);
      const lines = fresh.slice(0, 4).map(f => `${f.kind === "ho" ? "🔑" : "🔍"} ${f.building}${f.units ? ` (${f.units} وحدة)` : ""} — ${f.dash === "ok" ? "✅ متحدث" : "⚠️ مش متحدث في الداشبورد"}`);
      const nHo = fresh.filter(f => f.kind === "ho").length, nCrm = fresh.length - nHo;
      const title = nHo && !nCrm ? `🔑 ${nHo === 1 ? "مبنى جاهز" : nHo + " مباني جاهزة"} للتسليم (Handover)` : nCrm && !nHo ? `📧 ${nCrm === 1 ? "مبنى اتبعت" : nCrm + " مباني اتبعتت"} للـ CRM` : `📧 ${nCrm} للـ CRM · 🔑 ${nHo} Handover`;
      await notify([{ title, body: lines.join("\n") }]).catch(e => console.log("crm push failed:", e.message));
    }
  }

  return { sync, parse, parseLines, segments, strip };
}
