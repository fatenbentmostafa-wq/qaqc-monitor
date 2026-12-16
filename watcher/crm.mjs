// CRM e-mails → units sent, checked against the newest dashboard on WorkDrive.
// Reads Zoho Mail (scopes ZohoMail.accounts.READ, ZohoMail.messages.READ), never prints mail content in logs.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const MAIL = process.env.ZOHO_MAIL_API || "https://mail.zoho.com/api";
const SUBJECTS = [
  { kind: "crm", re: /units\s+submitted\s+to\s+crm/i, search: "Units Submitted to CRM" },
];

export function makeCRM({ db, admin, zget, notify }) {
  const col = db.collection("crm"), metaRef = db.collection("private").doc("crm");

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
  function parse(text) {
    const cut = text.search(/\n\s*(On .{5,80} wrote:|-{2,}\s*Original Message|From:\s.+\nSent:|---- On )/i);
    const body = cut > 0 ? text.slice(0, cut) : text;
    const out = [];
    let zone = "";
    const lines = body.split("\n").map(l => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const z = /zone\s*[:\-]?\s*([0-9]{1,2}\s*[A-Z]\s*-\s*\d)/i.exec(l);
      if (z) zone = z[1].replace(/\s+/g, "").toUpperCase();
      const re = /building(?:s)?\s*(?:no\.?)?\s*[:\-]?\s*((?:B?\d{3}\s*(?:[,&/]|and|\s)\s*)*B?\d{3})/gi;
      let m;
      while ((m = re.exec(l))) {
        const nums = m[1].match(/\d{3}/g) || [];
        let units = null;
        for (let k = i; k < Math.min(lines.length, i + 4); k++) { const t = /total\s*:?\s*(\d{1,4})\s*units?/i.exec(lines[k]); if (t) { units = +t[1]; break; } }
        for (const n of nums) out.push({ building: "B" + n, zone, units: nums.length === 1 ? units : null, note: /re-?\s*submit/i.test(l) ? "Re-submitted" : "" });
      }
    }
    const seen = new Set();
    return out.filter(x => !seen.has(x.building) && seen.add(x.building));
  }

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
    const crmD = dmy(row.crmDate), mailDay = entry.at - (entry.at % 864e5);
    const sentInDash = /crm|handover|ready/i.test(row.stage) || !!crmD;
    const fresh = !crmD || crmD >= mailDay - 2 * 864e5 || !entry.resent;    // a re-submission needs the newer date
    if (sentInDash && fresh) return { ...base, dash: "ok", dashStage: row.stage, dashCrmDate: row.crmDate || "", dashNote: "متحدث في الداشبورد" };
    if (sentInDash) return { ...base, dash: "old", dashStage: row.stage, dashCrmDate: row.crmDate || "", dashNote: "الداشبورد فيه تاريخ أقدم من الإيميل" };
    return { ...base, dash: "missing", dashStage: row.stage, dashCrmDate: row.crmDate || "", dashNote: "لسه مش متحدث على السيرفر" };
  }

  async function sync(tok, items, download) {
    let acc;
    try { acc = await account(tok); }
    catch (e) { if (/401|403|INVALID_OAUTHSCOPE|scope/i.test(e.message)) { console.log("crm: mail not connected yet"); return; } throw e; }
    const meta = (await metaRef.get()).data() || {};
    const done = new Set(meta.done || []);
    const found = [];
    for (const S of SUBJECTS) {
      let list = [];
      try {
        const q = encodeURIComponent(`subject:${S.search}`);
        list = (await mget(tok, `/accounts/${acc}/messages/search?searchKey=${q}&limit=50`)).data || [];
      } catch (e) { console.log("crm: search failed, scanning inbox:", e.message); }
      if (!list.length) list = ((await mget(tok, `/accounts/${acc}/messages/view?limit=150`)).data || []);
      for (const m of list) if (S.re.test(m.subject || "")) found.push({ ...m, kind: S.kind });
    }
    const dash = await dashboard(tok, items, download).catch(e => { console.log("crm: dashboard read failed:", e.message); return null; });
    const fresh = [];
    for (const m of found.sort((a, b) => +a.receivedTime - +b.receivedTime)) {
      if (done.has(m.messageId)) continue;
      let html = "";
      try { html = (await mget(tok, `/accounts/${acc}/folders/${m.folderId}/messages/${m.messageId}/content`)).data?.content || ""; }
      catch (e) { console.log("crm: content failed:", e.message); continue; }
      const units = parse(strip(html));
      const at = +m.receivedTime || Date.now();
      for (const u of units) {
        const prev = await col.where("building", "==", u.building).limit(1).get();
        const entry = { ...u, kind: m.kind, at, resent: !prev.empty, from: m.sender || m.fromAddress || "", subject: String(m.subject || "").slice(0, 200), msgId: m.messageId };
        const st = check(entry, dash);
        await col.doc(`${m.messageId}_${u.building}`).set({ ...entry, ...st, at: admin.firestore.Timestamp.fromMillis(at), checkedAt: admin.firestore.FieldValue.serverTimestamp() });
        fresh.push({ ...entry, ...st });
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
    await metaRef.set({ done: [...done].slice(-500), at: Date.now() });
    if (fresh.length) {
      console.log(`crm: ${fresh.length} new building entries`);
      const lines = fresh.slice(0, 4).map(f => `${f.building}${f.units ? ` (${f.units} وحدة)` : ""} — ${f.dash === "ok" ? "✅ متحدث" : "⚠️ مش متحدث في الداشبورد"}`);
      await notify([{ title: `📧 ${fresh.length === 1 ? "مبنى اتبعت" : fresh.length + " مباني اتبعتت"} للـ CRM`, body: lines.join("\n") }]).catch(e => console.log("crm push failed:", e.message));
    }
  }

  return { sync, parse, strip };
}
