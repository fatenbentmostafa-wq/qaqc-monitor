// Knowledge base + Q&A for QA-QC Monitor.
// - syncKB(): downloads new/changed files from WorkDrive, extracts their text, keeps it in Firestore kb/{fileId}.
// - answerQuestions(): answers ask/{id} docs (written by the app) with Claude, using only the files' text.
// Never prints keys or tokens.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const XLSX = require("xlsx");
const mammoth = require("mammoth");

const TEXT_CAP = 280000;          // chars kept per file (Firestore docs are max 1 MB; Arabic is 2 bytes/char)
const PER_SCAN = +(process.env.KB_PER_SCAN || 40);   // files indexed per scan (the first full pass takes a few scans)
const MAX_SIZE = 25 * 1024 * 1024;
const MODEL = process.env.QA_MODEL || "claude-haiku-5-5";   // fast; Kareem's own Claude key (Max/Ultra/Team monthly API credits)
const SHEET = ["xlsx", "xlsm", "xls", "csv", "ods", "zohosheet"];
const DOC = ["docx", "zohowriter"];
const PDF = ["pdf"];
const TXT = ["txt", "md", "json", "xml"];
const extOf = n => { const m = /\.([a-z0-9]{1,9})$/i.exec(n || ""); return m ? m[1].toLowerCase() : ""; };
const supported = n => { const e = extOf(n); return SHEET.includes(e) || DOC.includes(e) || PDF.includes(e) || TXT.includes(e); };

export function makeKB({ db, admin, zget, API, pathOf }) {
  const kbCol = db.collection("kb"), metaRef = db.collection("private").doc("kbmeta");
  let meta = null;            // { fileId: modifiedTime } of what is indexed
  let cache = null;           // { fileId: {n,path,m,by,l,text} } loaded for answering

  async function download(tok, id) {
    for (const u of [`https://download.zoho.com/v1/workdrive/download/${id}`, `https://workdrive.zoho.com/api/v1/download/${id}`]) {
      try {
        const r = await fetch(u, { headers: { Authorization: "Zoho-oauthtoken " + tok } });
        if (r.ok) return Buffer.from(await r.arrayBuffer());
      } catch {}
    }
    throw new Error("download failed");
  }

  async function extract(name, buf) {
    const e = extOf(name);
    if (SHEET.includes(e)) {
      const wb = XLSX.read(buf, { type: "buffer", cellDates: true });
      let out = "";
      for (const sn of wb.SheetNames) {
        const csv = XLSX.utils.sheet_to_csv(wb.Sheets[sn], { blankrows: false, strip: true })
          .split("\n").filter(l => l.replace(/,/g, "").trim()).join("\n");
        if (csv.trim()) out += `\n### Sheet: ${sn}\n${csv}\n`;
        if (out.length > TEXT_CAP) break;
      }
      return out;
    }
    if (DOC.includes(e)) return (await mammoth.extractRawText({ buffer: buf })).value || "";
    if (PDF.includes(e)) {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, disableFontFace: true }).promise;
      let out = "";
      for (let p = 1; p <= Math.min(doc.numPages, 120) && out.length < TEXT_CAP; p++) {
        const c = await (await doc.getPage(p)).getTextContent();
        out += `\n--- page ${p} ---\n` + c.items.map(i => i.str).join(" ");
      }
      return out;
    }
    return buf.toString("utf8");
  }

  // index new/changed files, drop removed ones
  async function syncKB(tok, items, rootName) {
    if (!meta) meta = (await metaRef.get()).data() || {};
    const want = Object.entries(items).filter(([, x]) => !x.f && supported(x.n) && x.s <= MAX_SIZE);
    const todo = want.filter(([id, x]) => meta[id] !== x.m).sort((a, b) => b[1].m - a[1].m).slice(0, PER_SCAN);
    let done = 0, failed = 0;
    for (const [id, x] of todo) {
      try {
        const text = (await extract(x.n, await download(tok, id))).replace(/[ \t]+/g, " ").slice(0, TEXT_CAP);
        await kbCol.doc(id).set({ n: x.n, path: pathOf(items, x.p, rootName), m: x.m, by: x.mb || x.cb || "", l: x.l || "", text });
        if (cache) cache[id] = { n: x.n, path: pathOf(items, x.p, rootName), m: x.m, by: x.mb || "", l: x.l || "", text };
        done++;
      } catch (e) {
        failed++; console.log("kb: skip a file -", e.message);
        await kbCol.doc(id).set({ n: x.n, path: pathOf(items, x.p, rootName), m: x.m, by: x.mb || "", l: x.l || "", text: "" });
      }
      meta[id] = x.m;
    }
    const gone = Object.keys(meta).filter(id => !items[id]);
    for (const id of gone) { await kbCol.doc(id).delete().catch(() => {}); delete meta[id]; if (cache) delete cache[id]; }
    if (done || failed || gone.length) await metaRef.set(meta);
    const left = want.filter(([id, x]) => meta[id] !== x.m).length;
    console.log(`kb: indexed ${done}, failed ${failed}, removed ${gone.length}, still to index ${left}, total ${want.length}`);
    await db.collection("config").doc("status").set({ kbTotal: want.length, kbLeft: left }, { merge: true });
  }

  async function loadCache() {
    if (cache) return cache;
    cache = {};
    for (const d of (await kbCol.get()).docs) cache[d.id] = d.data();
    return cache;
  }

  // ---- retrieval: simple keyword scoring over chunks (Arabic/English normalized) ----
  const norm = s => String(s || "").toLowerCase()
    .replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
  const STOP = new Set("في من على الى إلى عن ايه إيه اي ما هو هي اللي الي ده دي كان كام هل و او أو the a of to in is and for what which last آخر اخر".split(" "));
  const terms = q => [...new Set(norm(q).split(/[^\p{L}\p{N}-]+/u).filter(t => t.length > 1 && !STOP.has(t)))];

  function retrieve(kb, question, budget = 30000) {
    const ts = terms(question);
    const chunks = [];
    for (const [id, d] of Object.entries(kb)) {
      if (!d.text) continue;
      const head = `[File: ${d.path} / ${d.n} | modified ${new Date(d.m).toISOString().slice(0, 16).replace("T", " ")} by ${d.by}]`;
      const nameHit = ts.filter(t => norm(d.n + " " + d.path).includes(t)).length;
      const lines = d.text.split("\n");
      // sheet headers repeat in every chunk so rows stay readable
      let hdr = "";
      for (let i = 0, k = 0; i < lines.length; k++) {
        let part = "";
        while (i < lines.length && part.length < 1800) { const l = lines[i++]; if (/^### Sheet:/.test(l)) hdr = l + "\n" + (lines[i] || ""); part += l + "\n"; }
        const nt = norm(part);
        let score = nameHit * 3;
        for (const t of ts) { const c = nt.split(t).length - 1; if (c) score += 2 + Math.min(c, 8); }
        score += Math.max(0, 3 - (Date.now() - d.m) / (7 * 864e5));   // newer files a bit higher
        if (score > 0) chunks.push({ id, score, text: head + (k && hdr && !part.startsWith("### Sheet") ? "\n" + hdr : "") + "\n" + part });
      }
    }
    chunks.sort((a, b) => b.score - a.score);
    const pick = [], used = new Set(); let size = 0;
    for (const c of chunks) { if (size + c.text.length > budget) continue; pick.push(c); used.add(c.id); size += c.text.length; if (size > budget * 0.95) break; }
    return { context: pick.map(c => c.text).join("\n\n"), files: [...used] };
  }

  function catalog(kb, n = 60) {
    return Object.values(kb).sort((a, b) => b.m - a.m).slice(0, n)
      .map(d => `- ${d.path} / ${d.n} (modified ${new Date(d.m).toISOString().slice(0, 10)} by ${d.by})`).join("\n");
  }

  // Free option: Google Gemini (key from aistudio.google.com, no card). The model is picked from the live list.
  // Model names change often (gemini-4-hydrogen, …-flash, …-neon). Take the live list, drop special-purpose models,
  // and keep a ranked list to fall back on if one is refused (not on the free tier, quota, removed).
  let geminiModels = null;
  async function geminiList(key) {
    if (geminiModels) return geminiModels;
    const fixed = (process.env.GEMINI_MODEL || "").trim();
    let names = [];
    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=300", { headers: { "x-goog-api-key": key } });
      const j = await r.json();
      names = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map(m => m.name.replace(/^models\//, ""))
        .filter(n => /^gemini/.test(n) && !/embed|image|imagen|tts|live|audio|vision|aqa|robotics|computer|preview-\d\d-\d\d|exp/.test(n));
    } catch {}
    const ver = n => parseFloat((/gemini-([\d.]+)/.exec(n) || [0, 0])[1]) || 0;
    const rank = n => (/flash-lite|lite/.test(n) ? 0 : /flash/.test(n) ? 1 : /hydrogen|neon/.test(n) ? 2 : /pro/.test(n) ? 4 : 3);
    names.sort((a, b) => rank(a) - rank(b) || ver(b) - ver(a) || a.length - b.length);
    const good = "";   // speed first: always start from the fastest model
    geminiModels = [...new Set([fixed, good, ...names, "gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash-lite"].filter(Boolean))].slice(0, 14);
    console.log("gemini models to try:", geminiModels.join(", "));
    return geminiModels;
  }
  async function pickGemini(key) { return (await geminiList(key))[0]; }
  async function askGemini(key, system, messages) {
    let lastErr;
    for (const model of await geminiList(key)) {
      try {
        const t = await askGeminiModel(key, model, system, messages);
        if (model !== geminiModels[0]) { geminiModels = [model, ...geminiModels.filter(m => m !== model)]; db.collection("private").doc("gemini").set({ good: model, at: Date.now() }).catch(() => {}); }
        return t;
      }
      catch (e) { lastErr = e; console.log("gemini model failed:", model, e.message.slice(0, 110)); }   // any failure → next model (each has its own free quota)
    }
    if (lastErr && /429/.test(lastErr.message)) throw new Error("Gemini busy (free limit) — " + lastErr.message.slice(0, 120));
    throw lastErr || new Error("no gemini model");
  }
  const noThink = new Set();
  async function askGeminiModel(key, model, system, messages) {
    const body = { systemInstruction: { parts: [{ text: system }] },
      contents: messages.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: 2000, temperature: 0.2, ...(noThink.has(model) ? {} : { thinkingConfig: { thinkingLevel: "low" } }) } };
    let last429 = ""; const t0 = Date.now();
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) {
        last429 = (j.error?.message || "").slice(0, 160);
        if (/per\s*day|PerDay|limit:\s*0|quota/i.test(last429) || i >= 1) throw new Error("model-refused 429: " + last429);
        await new Promise(s => setTimeout(s, 6000)); continue;
      }
      if (r.status >= 500) { await new Promise(s => setTimeout(s, 4000 * (i + 1))); continue; }
      if (r.status === 400 && /thinking/i.test(j.error?.message || "") && !noThink.has(model)) { noThink.add(model); return askGeminiModel(key, model, system, messages); }
      if (r.status === 404 || r.status === 403 || (r.status === 400 && /model|not supported|free tier/i.test(j.error?.message || ""))) throw new Error("model-refused " + r.status + ": " + (j.error?.message || "").slice(0, 120));
      if (!r.ok) throw new Error("Gemini " + r.status + ": " + (j.error?.message || "").slice(0, 150));
      const t = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
      console.log(`gemini ${model}: ${r.status} in ${Date.now() - t0} ms`);
      if (!t) throw new Error("Gemini empty answer (" + (j.candidates?.[0]?.finishReason || "?") + ")");
      return t;
    }
    throw new Error("Gemini busy (free limit) — try again in a minute");
    // (if every retry was 429 the caller shows «جرّب تاني بعد دقيقة»)
  }

  // voice question → text (Gemini understands audio)
  async function transcribe(b64, mime) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw new Error("no-voice-key");
    const model = await pickGemini(key);
    const body = { contents: [{ role: "user", parts: [
      { inlineData: { mimeType: mime || "audio/webm", data: b64 } },
      { text: "اكتب الكلام اللي في التسجيل ده بالظبط زي ما اتقال (غالبًا عامية مصرية ومصطلحات هندسية/QA-QC بالإنجليزي). اكتب النص بس من غير أي تعليق." } ] }],
      generationConfig: { maxOutputTokens: 400, temperature: 0 } };
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 6000 * (i + 1))); continue; }
      if (!r.ok) throw new Error("Gemini audio " + r.status + ": " + (j.error?.message || "").slice(0, 150));
      return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
    }
    throw new Error("Gemini busy");
  }

  // Claude first (key the owner saved in the app: tokens/{owner uid}.ai.claudeKey, or env ANTHROPIC_API_KEY);
  // if Claude fails (no key, credits finished, plan stopped…) → free Gemini, so the assistant never stops.
  let claudeKeyCache = null, claudeKeyAt = 0;
  async function claudeKey() {
    if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY.trim();
    if (Date.now() - claudeKeyAt < 60000) return claudeKeyCache;
    claudeKeyAt = Date.now(); claudeKeyCache = "";
    try {
      const app = (await db.collection("config").doc("app").get()).data() || {};
      if (app.owner) { const t = (await db.collection("tokens").doc(app.owner).get()).data() || {}; if (t.ai && t.ai.on !== false && t.ai.claudeKey) claudeKeyCache = String(t.ai.claudeKey).trim(); }
    } catch {}
    return claudeKeyCache;
  }
  async function askAnthropic(key, system, messages) {
    for (let i = 0; i < 2; i++) {
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: MODEL, max_tokens: 1500, system, messages }) });
      const j = await r.json().catch(() => ({}));
      if ((r.status === 429 || r.status >= 500) && i === 0) { await new Promise(s => setTimeout(s, 2500)); continue; }
      if (!r.ok) throw new Error("Claude API " + r.status + ": " + (j.error?.type || "") + " " + (j.error?.message || "").slice(0, 120));
      return (j.content || []).filter(c => c.type === "text").map(c => c.text).join("\n").trim();
    }
    throw new Error("Claude API busy");
  }
  let lastEngine = "";
  async function askClaude(system, messages, want) {
    if (want === "claude") {                        // Claude chat: Claude only
      const ck = await claudeKey(); if (!ck) throw new Error("no-claude-key");
      const t0 = Date.now(); const a = await askAnthropic(ck, system, messages); lastEngine = "claude"; console.log(`claude: ok in ${Date.now() - t0} ms`); await markEngine("claude", ""); return a;
    }
    if (want === "gemini") {                        // Gemini chat: Gemini only
      const gk = process.env.GEMINI_API_KEY; if (!gk) throw new Error("no-key");
      const a = await askGemini(gk, system, messages); lastEngine = "gemini"; return a;
    }
    const ck = await claudeKey();
    if (ck) {
      try { const t0 = Date.now(); const a = await askAnthropic(ck, system, messages); lastEngine = "claude"; console.log(`claude: ok in ${Date.now() - t0} ms`); await markEngine("claude", ""); return a; }
      catch (e) { console.log("claude failed → gemini:", e.message.slice(0, 140)); await markEngine("gemini", e.message.slice(0, 140)); }
    }
    const gk = process.env.GEMINI_API_KEY;
    if (gk) { const a = await askGemini(gk, system, messages); lastEngine = "gemini"; return a; }
    throw new Error("no-key");
  }
  async function markEngine(engine, err) {
    try { await db.collection("config").doc("status").set({ aiEngine: engine, aiClaudeError: err || null, aiAt: Date.now() }, { merge: true }); } catch {}
  }

  const SYSTEM = `You are the QA/QC assistant inside the «QA-QC Monitor» app of the Cali Coast QA/QC department.
You ONLY answer questions about the department's files (given below as extracted text) and the folder's recent activity.
Rules:
- Answer in Egyptian Arabic, short and clear. Keep building numbers, zone codes, file names and dates exactly as written.
- Use only the provided file text and activity. If the answer is not there, say clearly that you didn't find it in the files, and suggest which file might have it.
- When you use a file, mention its name (and sheet if useful) at the end under «المصدر».
- If several versions of a report exist, prefer the newest file (by modified date) unless asked otherwise.
- Format for a phone screen: plain text, short lines, "- " for lists, **bold** only for the key value. No tables, no headings.
- You are read-only: you can't change, send, or delete anything. Politely refuse anything that is not a question about this data.`;

  async function answerOne(doc, items, activity) {
    const d = doc.data();
    await doc.ref.update({ status: "working" });
    if (d.audio) {
      try {
        const text = await transcribe(d.audio, d.mime);
        if (!text) throw new Error("empty transcript");
        d.q = text;
        await doc.ref.update({ q: "🎤 " + text, audio: admin.firestore.FieldValue.delete() });
      } catch (e) {
        console.log("transcribe failed:", e.message);
        const msg = e.message === "no-voice-key" ? "الأسئلة بالصوت محتاجة مفتاح Gemini (GEMINI_API_KEY)." : "معرفتش أسمع التسجيل كويس — جرّب تاني أو اكتب السؤال.";
        await doc.ref.update({ status: "error", a: msg, audio: admin.firestore.FieldValue.delete() });
        return;
      }
    }
    const t0 = Date.now();
    try {
      const kb = await loadCache();
      const prev = (await db.collection("ask").where("uid", "==", d.uid).get()).docs
        .map(x => x.data()).filter(x => x.status === "done" && (x.want || "gemini") === (d.want || "gemini") && x.at && d.at && x.at.toMillis() < d.at.toMillis())
        .sort((a, b) => a.at.toMillis() - b.at.toMillis()).slice(-3);
      const { context, files } = retrieve(kb, d.q + " " + prev.map(p => p.q).join(" "));
      const user = `Today: ${new Date().toISOString().slice(0, 16).replace("T", " ")} (Cairo is UTC+2)
Indexed files: ${Object.keys(kb).length}

## Recent folder activity (newest first)
${activity}

## Newest files in the folder
${catalog(kb)}

## Relevant extracted file text
${context || "(nothing matched the question)"}

## Question
${d.q}`;
      const messages = [];
      for (const p of prev) { messages.push({ role: "user", content: p.q }); messages.push({ role: "assistant", content: p.a || "…" }); }
      messages.push({ role: "user", content: user });
      const a = await askClaude(SYSTEM, messages, d.want);
      // show the files the answer actually names; else the best-matching few
      const named = Object.keys(kb).filter(id => kb[id].n && a.includes(kb[id].n.replace(/\.[a-z0-9]+$/i, "")));
      const src = (named.length ? named : files.slice(0, 3)).slice(0, 5).map(id => ({ n: kb[id].n, l: kb[id].l || "" }));
      await doc.ref.update({ status: "done", a, src, ms: Date.now() - t0, engine: lastEngine, doneAt: admin.firestore.FieldValue.serverTimestamp() });
      console.log(`answered in ${Date.now() - t0} ms using ${files.length} files`);
    } catch (e) {
      const msg = e.message === "no-claude-key" ? "Claude لسه مش متفعّل — الأدمن يحط مفتاح Claude من ☰ «🤖 مخ المساعد». لحد ما يتحط، اسأل من أيقونة Gemini 🔵."
        : /^Claude API/.test(e.message) ? "Claude مش متاح دلوقتي" + (/credit|billing|balance/i.test(e.message) ? " (الرصيد خلص)" : "") + " — جرّب تسأل من أيقونة Gemini 🔵."
        : e.message === "no-key" ? "المساعد لسه مش متفعّل — ناقص مفتاح الذكاء الاصطناعي (GEMINI_API_KEY)."
        : /busy|429/.test(e.message) ? "المساعد عليه ضغط دلوقتي (الحد المجاني) — جرّب تاني بعد دقيقة." : "حصلت مشكلة وأنا بدوّر، جرّب تاني بعد شوية.";
      console.log("answer failed:", e.message);
      await doc.ref.update({ status: "error", a: msg });
    }
  }

  async function crmSummary() {
    const q = await db.collection("crm").orderBy("at", "desc").limit(60).get();
    return q.docs.map(d => { const x = d.data(); return `- ${x.at.toDate().toISOString().slice(0, 16).replace("T", " ")} ${x.kind === "ho" ? "READY FOR HANDOVER" : "SENT TO CRM (ready for inspection)"} ${x.building} zone ${x.zone || "?"} units ${x.units || x.groupUnits || "?"} — dashboard: ${x.dash === "ok" ? "updated" : "NOT updated"}`; }).join("\n");
  }
  async function recentActivity() {
    const q = await db.collection("events").orderBy("at", "desc").limit(40).get();
    return q.docs.map(d => { const e = d.data(); return `- ${e.at.toDate().toISOString().slice(0, 16).replace("T", " ")} ${e.type} ${e.kind} «${e.name}» in ${e.path} by ${e.by || "?"}`; }).join("\n");
  }

  async function answerPending(items) {
    const q = await db.collection("ask").where("status", "==", "new").limit(10).get();
    if (q.empty) return;
    const act = await recentActivity() + "\n\n## E-mails from Luqman (QA/QC Director): buildings sent to CRM / ready for handover (newest first)\n" + await crmSummary().catch(() => "");
    for (const d of q.docs) await answerOne(d, items, act);
  }

  return { syncKB, answerPending, download };
}
