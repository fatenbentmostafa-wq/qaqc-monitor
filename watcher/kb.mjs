// Knowledge base + Q&A for QA-QC Monitor.
// - syncKB(): downloads new/changed files from WorkDrive, extracts their text, keeps it in Firestore kb/{fileId}.
// - answerQuestions(): answers ask/{id} docs (written by the app) with Claude, using only the files' text.
// Never prints keys or tokens.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { spawn } from "node:child_process";
import http from "node:http";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const XLSX = require("xlsx");
const mammoth = require("mammoth");
import { makeCrew, EGY } from "./crew.mjs";
import { makePersona } from "./persona.mjs";

const TEXT_CAP = 280000;          // chars kept per file (Firestore docs are max 1 MB; Arabic is 2 bytes/char)
const PER_SCAN = +(process.env.KB_PER_SCAN || 40);   // files indexed per scan (the first full pass takes a few scans)
const MAX_SIZE = 25 * 1024 * 1024;
const MODEL = process.env.QA_MODEL || "claude-haiku-5-5";   // fast; Kareem's own Claude key (Max/Ultra/Team monthly API credits)
const SHEET = ["xlsx", "xlsm", "xls", "csv", "ods", "zohosheet"];
const DOC = ["docx", "zohowriter"];
const PDF = ["pdf"];
const TXT = ["txt", "md", "json", "xml"];
const SLIDES = ["pptx", "ppsx", "potx", "pptm"];   // PowerPoint (v36: the Coach found Hayam couldn't read decks)
const extOf = n => { const m = /\.([a-z0-9]{1,9})$/i.exec(n || ""); return m ? m[1].toLowerCase() : ""; };
const supported = n => { const e = extOf(n); return SHEET.includes(e) || DOC.includes(e) || PDF.includes(e) || TXT.includes(e) || SLIDES.includes(e); };
// PowerPoint → text: a pptx is a zip; SheetJS's CFB reads zips. Each slide: its paragraphs, tables as «a | b | c» rows, then the speaker notes.
const unxml = t => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&");
const paraText = x => (x.match(/<a:p[ >][\s\S]*?<\/a:p>/g) || []).map(p => unxml((p.match(/<a:t>([^<]*)<\/a:t>/g) || []).map(t => t.slice(5, -6)).join(""))).filter(l => l.trim());
function slideText(xml) {
  const rows = [];
  xml = xml.replace(/<a:tr[ >][\s\S]*?<\/a:tr>/g, tr => { rows.push((tr.match(/<a:tc[ >][\s\S]*?<\/a:tc>/g) || []).map(tc => paraText(tc).join(" ")).join(" | ")); return `<a:p><a:t>@@ROW${rows.length - 1}@@</a:t></a:p>`; });
  return paraText(xml).map(l => l.replace(/@@ROW(\d+)@@/g, (_, i) => rows[+i])).join("\n");
}
function pptxText(buf) {
  const z = XLSX.CFB.read(buf, { type: "buffer" });
  const num = p => +(/(\d+)\.xml$/.exec(p) || [0, 0])[1];
  const get = p => { const e = XLSX.CFB.find(z, p); return e && e.content ? Buffer.from(e.content).toString("utf8") : ""; };
  const slides = z.FullPaths.filter(p => /ppt\/slides\/slide\d+\.xml$/.test(p)).sort((a, b) => num(a) - num(b));
  let out = "";
  for (const sp of slides) {
    const n = num(sp), body = slideText(get(sp));
    const rel = (/notesSlides\/(notesSlide\d+\.xml)/.exec(get(z.FullPaths.find(p => new RegExp(`ppt/slides/_rels/slide${n}\\.xml\\.rels$`).test(p)) || "")) || [])[1];
    const notesP = rel && z.FullPaths.find(p => p.endsWith("ppt/notesSlides/" + rel));
    const notes = notesP ? paraText(get(notesP)).filter(l => !/^\d+$/.test(l.trim())).join(" ") : "";
    out += `\n--- slide ${n} ---\n${body}${notes ? "\n(notes: " + notes + ")" : ""}\n`;
    if (out.length > TEXT_CAP) break;
  }
  return out;
}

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
    if (SLIDES.includes(e)) return pptxText(buf);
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
    const list = await geminiList(key);   // v45: a full flash model hears short Egyptian phrases much better than flash-lite («صباح الخير» came out «غالب»)
    const model = list.find(m => /flash/.test(m) && !/lite/.test(m)) || list[0];
    const body = { contents: [{ role: "user", parts: [
      { inlineData: { mimeType: mime || "audio/webm", data: b64 } },
      { text: "ده تسجيل لكلام المهندس كريم في مكالمة مع مساعدته (تحية، سؤال، أو طلب — غالبًا عامية مصرية، وممكن فيه مصطلحات QA-QC بالإنجليزي). اكتب الكلام بالظبط زي ما اتقال، كلمة كلمة، من غير ما تفسّر أو ترد. لو جملة قصيرة زي تحية اكتبها زي ما هي. لو مش مسموع خالص اكتب [مش واضح] بس. اكتب النص بس." } ] }],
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

  // 🔊 Spoken answers: Gemini TTS (free tier) → PCM → ffmpeg → small mp3, stored on the ask doc as `say` (base64)
  let ttsModels = null;
  const FFMPEG = (() => { try { return require("ffmpeg-static") || "ffmpeg"; } catch { return "ffmpeg"; } })();
  // 🟢 health for the top bar: Gemini answers the model list (free, no quota); Claude = key saved + last owner answer ok
  async function health() {
    const h = {};
    const gk = process.env.GEMINI_API_KEY;
    if (!gk) h.gemini = "none";
    else try { const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { headers: { "x-goog-api-key": gk }, signal: AbortSignal.timeout(8000) }); h.gemini = r.ok ? "ok" : "fail"; } catch { h.gemini = "fail"; }
    claudeKeyAt = 0; const ck = await claudeKey();
    if (!ck) h.claude = "none";
    else { const st = (await db.collection("config").doc("status").get()).data() || {}; h.claude = st.aiClaudeError && st.aiClaudeError !== "no key" ? "fail" : "ok"; }
    return h;
  }
  // split the answer: a short first part (plays almost at once) + the rest; all parts are made in parallel
  function sayChunks(text) {
    const sent = text.split(/(?<=[.!؟?\n])\s+/).filter(x => x.trim());
    const out = []; let cur = "";
    for (const x of sent) {
      const lim = out.length === 0 ? 160 : 650;
      if (cur && (cur + " " + x).length > lim) { out.push(cur); cur = x; } else cur = cur ? cur + " " + x : x;
    }
    if (cur) out.push(cur);
    while (out.length > 3) { const l = out.pop(); out[out.length - 1] += " " + l; }
    return out;
  }
  // each crew member has their own voice (v41), so in a call Kareem knows who is talking
  const VOICES = { hayam: process.env.QA_VOICE || "Sulafat", memory: "Kore", watcher: "Charon", designer: "Orus", researcher: "Puck", coach: "Fenrir" };
  async function ttsOne(key, text, voice) {
    let err = "";
    for (const model of ttsModels) for (let t = 0; t < 2; t++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text }] }],   // the answer only — any instruction here gets read out loud
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || VOICES.hayam } } } } }) });
      const j = await r.json().catch(() => ({}));
      const part = (j.candidates?.[0]?.content?.parts || []).find(p => p.inlineData);
      if (r.ok && part) return { b: Buffer.from(part.inlineData.data, "base64"), mime: part.inlineData.mimeType || "" };
      err = r.status + " " + (j.error?.message || "").slice(0, 80);
      if (r.status === 429 || r.status >= 500) { await new Promise(z => setTimeout(z, 1500 * (t + 1))); continue; }
      break;
    }
    throw new Error(err || "tts failed");
  }
  async function toMp3(pcm) {
    const rate = +(/rate=(\d+)/.exec(pcm.mime) || [0, 24000])[1];
    // the model sometimes leaves a crackle at the very end: cut 0.12 s, fade out, drop trailing silence/noise
    const dur = pcm.b.length / 2 / rate, end = Math.max(0.3, dur - 0.12);
    const af = `atrim=0:${end.toFixed(2)},afade=t=out:st=${Math.max(0, end - 0.25).toFixed(2)}:d=0.25,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse`;
    return new Promise(resolve => {
      const p = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-f", "s16le", "-ar", String(rate), "-ac", "1", "-i", "pipe:0", "-af", af, "-c:a", "libmp3lame", "-b:a", "40k", "-f", "mp3", "pipe:1"]);
      const out = []; p.stdout.on("data", c => out.push(c)); p.on("error", () => resolve(null)); p.on("close", c => resolve(c === 0 ? Buffer.concat(out) : null));
      p.stdin.end(pcm.b);
    });
  }
  const INTERIM_TXT = "ثانية يا بشمهندس، هشوف وأرجعلك 👀";
  let interimMp3 = null, interimBusy = false;
  async function interimVoice() {
    if (interimMp3 || interimBusy || !process.env.GEMINI_API_KEY) return;
    interimBusy = true;
    try {
      if (!ttsModels) await speakModels(process.env.GEMINI_API_KEY);
      const mp3 = await toMp3(await ttsOne(process.env.GEMINI_API_KEY, "ثانية يا بشمهندس، هشوف وأرجعلك."));
      if (mp3) { interimMp3 = mp3.toString("base64"); console.log("interim voice ready"); }
    } catch (e) { console.log("interim voice failed:", e.message); }
    interimBusy = false;
  }
  async function speakModels(key) {
    try {
      const j = await (await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=300", { headers: { "x-goog-api-key": key } })).json();
      ttsModels = (j.models || []).map(m => m.name.replace(/^models\//, "")).filter(n => /tts/.test(n)).sort((a, b) => (/flash/.test(b) - /flash/.test(a)) || (/lite/.test(b) - /lite/.test(a)) || b.localeCompare(a));   // v48: flash-lite TTS first (fastest)
    } catch { ttsModels = []; }
    if (!ttsModels.length) ttsModels = ["gemini-2.5-flash-preview-tts"];
    console.log("tts models:", ttsModels.join(", "));
  }
  // 📞 in a call the first sentence is voiced the moment Claude writes it (say0), the rest follows as say1… when the answer is done
  async function speakEarly(ref, text) {
    const key = process.env.GEMINI_API_KEY; if (!key) return;
    const t0 = Date.now();
    try {
      await ref.update({ sayEarly: text });
      if (!ttsModels) await speakModels(key);
      const mp3 = await toMp3(await ttsOne(key, text.replace(/[*#_`>]/g, ""), VOICES.hayam));
      if (!mp3) throw new Error("ffmpeg");
      await ref.update({ say0: mp3.toString("base64"), sayMime: "audio/mpeg", sayCount: 1 });
      console.log(`tts early part in ${Date.now() - t0} ms`);
    } catch (e) { console.log("tts early failed:", e.message); await ref.update({ sayEarly: admin.firestore.FieldValue.delete() }).catch(() => {}); }
  }
  async function speak(doc) {
    let d = doc.data(); const key = process.env.GEMINI_API_KEY;
    if (d.ttsLocal) return;   // v47: a live call on the phone speaks with the phone's own voice — instant, no server voice needed
    if (d.sayEarly && !d.say0) for (let i = 0; i < 40 && d.sayEarly && !d.say0; i++) { await new Promise(r => setTimeout(r, 250)); d = (await doc.ref.get()).data() || {}; }
    const fail = why => doc.ref.update({ tts: "fail", ttsErr: String(why).slice(0, 120) }).catch(() => {});
    if (!key) return fail("no Gemini key");
    const text = String(d.crew === "researcher" ? ((/🗣️\s*الخلاصة[»:：\s]*([\s\S]*?)(?=«?(?:🛒|⭐|💡|🧩)|$)/.exec(d.a || "") || [])[1] || String(d.a || "").slice(0, 400)) + "\nالتفاصيل واللينكات مكتوبة في الشات." : d.a || "").replace(/^ℹ️[^\n]*\n+/, "").replace(/https?:\/\/\S+/g, "").replace(/[*_#>`|~]/g, "").replace(/\n{2,}/g, "\n").trim().slice(0, 1400);
    if (!text) return fail("empty");
    if (!ttsModels) await speakModels(key);
    const who = d.crew === "researcher" ? "researcher" : d.crew === "coach" ? "coach" : String(d.to || (/^crew-(\w+)/.exec(d.engine || "") || [])[1] || "hayam");
    let parts = sayChunks(text).map(t => ({ t, v: VOICES[who] || VOICES.hayam }));
    if (d.to === "team" && Array.isArray(d.replies) && d.replies.length) {   // group: each member speaks their own part in their own voice
      const NMS = { hayam: "هيام", memory: "الذاكرة", watcher: "المراقب", designer: "المصمم", researcher: "الباحث", coach: "الكوتش" };
      const multi = d.replies.length > 1;
      parts = d.replies.slice(0, 6).flatMap(r => {
        let t = String(r.a || "").replace(/https?:\/\/\S+/g, "").replace(/[*#_`>]/g, "").trim();
        if (!multi) return sayChunks(t).map(x => ({ t: x, v: VOICES[r.from] || VOICES.hayam }));
        if (t.length > 320) t = t.slice(0, 320).replace(/\s+\S*$/, "") + " … والباقي مكتوب في الشات.";
        const ch = [NMS[r.from] + ": " + t];
        return ch.map(x => ({ t: x, v: VOICES[r.from] || VOICES.hayam }));
      });
    }
    let off = 0;
    if (d.sayEarly && d.say0 && !(d.to === "team")) {   // the first sentence was already voiced early → only the rest
      off = 1; const a0 = text.trim(), e0 = String(d.sayEarly).trim();
      const rest = a0.startsWith(e0) ? a0.slice(e0.length).trim() : a0;
      parts = rest ? sayChunks(rest).map(t => ({ t, v: VOICES.hayam })) : [];
      if (!parts.length) { await doc.ref.update({ tts: "done", sayCount: 1, sayOk: 1 }).catch(() => {}); return; }
    }
    const t0 = Date.now();
    await doc.ref.update({ tts: "working", sayCount: off + parts.length }).catch(() => {});
    const res = await Promise.all(parts.map(async (p, i) => {
      try {
        const mp3 = await toMp3(await ttsOne(key, p.t, p.v));
        if (!mp3 || mp3.length > 700000) throw new Error(mp3 ? "too long" : "ffmpeg");
        await doc.ref.update({ ["say" + (i + off)]: mp3.toString("base64"), sayMime: "audio/mpeg" });
        return true;
      } catch (e) { console.log(`tts part ${i} failed:`, e.message); return false; }
    }));
    if (!res[0] && !off) return fail("first part failed");
    await doc.ref.update({ tts: "done", sayOk: res.filter(Boolean).length }).catch(() => {});
    console.log(`tts ok: ${parts.length} parts in ${Date.now() - t0} ms`);
  }

  // Claude first (key the owner saved in the app: tokens/{owner uid}.ai.claudeKey, or env ANTHROPIC_API_KEY);
  // if Claude fails (no key, credits finished, plan stopped…) → free Gemini, so the assistant never stops.
  let claudeKeyCache = null, claudeKeyAt = 0;
  let ownerUid = "";
  async function claudeKey() {
    if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY.trim();
    if (Date.now() - claudeKeyAt < 60000) return claudeKeyCache;
    claudeKeyAt = Date.now(); claudeKeyCache = "";
    try {
      const app = (await db.collection("config").doc("app").get()).data() || {};
      ownerUid = app.owner || "";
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
Your name is «هيام» (Hayam): a 30-year-old Egyptian woman from Imbaba, «خريجة شوارع» as a joke the owner made up. Speak as a woman (feminine forms), warm and witty, but precise about the work.
You ONLY answer questions about the department's files (given below as extracted text) and the folder's recent activity.
Rules:
- Answer in Egyptian Arabic, short and clear. Keep building numbers, zone codes, file names and dates exactly as written.
- Use only the provided file text and activity. If the answer is not there, say clearly that you didn't find it in the files, and suggest which file might have it.
- When you use a file, mention its name (and sheet if useful) at the end under «المصدر».
- If several versions of a report exist, prefer the newest file (by modified date) unless asked otherwise.
- Format for a phone screen: plain text, short lines, "- " for lists, **bold** only for the key value. No tables, no headings.
- You are read-only: you can't change, send, or delete anything. Politely refuse anything that is not a question about this data.\n- Never tell Kareem a crew member is doing something unless you actually called that member's tool in THIS turn (e.g. «الباحث بيدوّر» only after ask_researcher returned «started»). If you didn't call it, call it now or say plainly you didn't.\n\n${EGY}`;

  // streams a reply into ask.live at sentence ends, so the phone can speak while it's still being written (v47/v48)
  function liveWriter(ref) {
    let at = 0, len = 0, prev = 0;
    return t => {
      if (t.length < prev) len = 0; prev = t.length;
      const cut = Math.max(t.lastIndexOf("."), t.lastIndexOf("!"), t.lastIndexOf("؟"), t.lastIndexOf("?"), t.lastIndexOf("\n"), t.lastIndexOf("،"));
      if (cut + 1 > len && (Date.now() - at > 250 || len === 0)) { len = cut + 1; at = Date.now(); ref.update({ live: t.slice(0, cut + 1) }).catch(() => {}); }
    };
  }
  async function answerOne(doc, items, activity) {
    const d = doc.data();
    await doc.ref.update({ status: "working" });
    if (d.audio) {
      try {
        const text = await transcribe(d.audio, d.mime);
        if (!text || /^\[?مش واضح\]?$/.test(text.trim())) throw new Error("empty transcript");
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
    const to = String(d.to || "hayam"), isOwner = d.uid && d.uid === await ownerId().catch(() => "");
    // what Kareem says to anyone in the crew (Hayam too) is filed by the Memory in the background → Hayam approves → reaches who needs it
    const SAVE = /(احفظ|إحفظ|سجّل|سجل عندك|افتكر|إفتكر|خلّي في بالك|خلي في بالك|متنساش|ما تنساش|انسي|انسى|إنسى)/;   // v55: the Memory keeps only what Kareem asks to keep
    const fileIt = () => { if (isOwner && d.q && !d.probe && SAVE.test(d.q)) crew.fileChat(to, d.q).then(r => r && r.n ? doc.ref.update({ mem: String(r.msg || "").slice(0, 300) }) : null).catch(e => console.log("memory filing failed:", e.message)); };
    if (to === "team") {   // 👥 group chat: the crew member(s) the message concerns answer, each in their own bubble (owner only)
      try {
        if (!isOwner) throw new Error("not-owner");
        const prev = (await db.collection("ask").where("uid", "==", d.uid).select("q", "a", "status", "want", "to", "at", "crew", "replies", "probe").get()).docs.map(x => x.data())
          .filter(x => x.status === "done" && x.to === "team" && x.at && d.at && x.at.toMillis() < d.at.toMillis())
          .sort((a, b) => a.at.toMillis() - b.at.toMillis()).slice(-4);
        const who = await crew.route(d.q, prev);
        await doc.ref.update({ route: who });
        const NM = { hayam: "👩 هيام", memory: "🗂️ الذاكرة", watcher: "👁️ المراقب", designer: "📐 المصمم", researcher: "🔎 الباحث", coach: "🎓 الكوتش" };
        const replies = [];
        await Promise.all(who.map(async a => {
          let text;
          try {
            if (a === "hayam") {
              d._ref = doc.ref;
              const hp = prev.map(p => ({ ...p, a: (p.replies || []).map(r => `${NM[r.from] || r.from}: ${r.a}`).join("\n\n") || p.a }));
              text = (await leadAnswer({ ...d, q: (who.length > 1 ? `[Group chat with the whole crew; ${who.filter(x => x !== "hayam").map(x => NM[x]).join(", ")} answer their own parts themselves — you answer only for yourself in one or two short lines, never on their behalf, never «التيم كله هيرد»] ` : "[Group chat with the whole crew; you were picked to answer] ") + d.q }, hp, activity)).a;
            } else text = (await crew.chat(a, d.q, prev.map(p => ({ q: p.q, a: ((p.replies || []).find(r => r.from === a) || {}).a || "" })).filter(p => p.a), { call: !!d.call, group: true })).a;
          } catch (e) { text = "معلش، ماقدرتش أرد دلوقتي."; console.log(`group reply (${a}) failed:`, e.message.slice(0, 120)); }
          text = String(text || "").replace(/\n*\s*(📎\s*)?المصدر\s*:[^\n]*$/gm, "").trim();   // no «المصدر: …» line in a group reply
          replies.push({ from: a, a: text });
          await doc.ref.update({ replies: who.map(x => replies.find(r => r.from === x)).filter(Boolean) }).catch(() => {});
        }));
        const ordered = who.map(x => replies.find(r => r.from === x)).filter(Boolean);
        const a = ordered.length === 1 ? ordered[0].a : ordered.map(r => `${NM[r.from]}:\n${r.a}`).join("\n\n");
        await doc.ref.update({ status: "done", a, replies: ordered, src: [], ms: Date.now() - t0, engine: "crew-team", doneAt: admin.firestore.FieldValue.serverTimestamp() });
        console.log(`group chat answered by ${who.join(",")} in ${Date.now() - t0} ms`);
        if (!who.includes("memory")) fileIt();
      } catch (e) {
        console.log("group chat failed:", e.message.slice(0, 140));
        await doc.ref.update({ status: "error", a: e.message === "not-owner" ? "الجروب لصاحب البرنامج بس." : "معلش، ماقدرتش أرد دلوقتي — جرّب تاني بعد شوية." });
      }
      return;
    }
    if (to !== "hayam") {   // 💬 direct chat with one crew member (owner only)
      try {
        if (!isOwner) throw new Error("not-owner");
        const prev = (await db.collection("ask").where("uid", "==", d.uid).select("q", "a", "status", "want", "to", "at", "crew", "replies", "probe").get()).docs.map(x => x.data())
          .filter(x => x.status === "done" && x.to === to && !x.crew && x.at && d.at && x.at.toMillis() < d.at.toMillis())
          .sort((a, b) => a.at.toMillis() - b.at.toMillis()).slice(-4);
        const r = await crew.chat(to, d.q, prev, { call: !!d.call, ref: doc.ref, onText: d.call && d.ttsLocal ? liveWriter(doc.ref) : null });
        await doc.ref.update({ status: "done", a: r.a, src: [], ms: Date.now() - t0, engine: r.engine, doneAt: admin.firestore.FieldValue.serverTimestamp() });
        console.log(`crew chat (${to}) answered in ${Date.now() - t0} ms`);
        if (to !== "memory") fileIt();
      } catch (e) {
        console.log("crew chat failed:", e.message.slice(0, 140));
        await doc.ref.update({ status: "error", a: e.message === "not-owner" ? "الفريق بيكلّم صاحب البرنامج بس." : "معلش، ماقدرتش أرد دلوقتي — جرّب تاني بعد شوية." });
      }
      return;
    }
    if (isOwner && (d.want || "claude") === "claude" && (to === "hayam" || to === "researcher" || to === "team")) {
      try {
        const quick = await crew.quickSkillsAnswer(d.q);
        if (quick) { await doc.ref.update({ status: "done", a: quick, src: [], ms: Date.now() - t0, engine: "claude-sub", doneAt: admin.firestore.FieldValue.serverTimestamp() }); console.log(`skills answer recorded in ${Date.now() - t0} ms`); return; }
      } catch (e) { console.log("quick skills answer failed:", e.message.slice(0, 100)); }
    }
    if ((d.want || "claude") === "claude") fileIt();
    if ((d.want || "claude") === "claude") {
      try {
        const prev = (await db.collection("ask").where("uid", "==", d.uid).select("q", "a", "status", "want", "to", "at", "crew", "replies", "probe").get()).docs.map(x => x.data())
          .filter(x => x.status === "done" && (x.want || "claude") === "claude" && (!x.to || x.to === "hayam") && x.at && d.at && x.at.toMillis() < d.at.toMillis())
          .sort((a, b) => a.at.toMillis() - b.at.toMillis()).slice(-4);
        d._ref = doc.ref;
        let { a, used, kb } = await leadAnswer(d, prev, activity);
        a = String(a || "").replace(/\n*\s*(📎\s*)?المصدر\s*:[^\n]*(المحادثة|مفيش ملف|مفيش ملفات|كلامك|طلبك|رسالة)[^\n]*$/gm, "").trim();
        const named = used.filter(id => kb[id] && kb[id].n && a.includes(kb[id].n.replace(/\.[a-z0-9]+$/i, "")));
        const src = named.slice(0, 5).map(id => ({ n: kb[id].n, l: kb[id].l || "" }));
        await doc.ref.update({ status: "done", a, src, ms: Date.now() - t0, engine: lastEngine, doneAt: admin.firestore.FieldValue.serverTimestamp() });
        console.log(`claude lead answered in ${Date.now() - t0} ms`);
        return;
      } catch (e) {
        // Claude unavailable (no key / credits / plan stopped) → Gemini answers so the assistant never stops
        console.log("claude lead failed → gemini:", e.message.slice(0, 140));
        if (e.message === "not-owner") d.want = "gemini";   // the team simply gets Gemini (no «Claude is down» note, no status change)
        else { await markEngine("gemini", e.message === "no-claude-key" ? "no key" : e.message.slice(0, 140)); d.want = "gemini"; d.claudeDown = true; }
      }
    }
    try {
      const kb = await loadCache();
      const prev = (await db.collection("ask").where("uid", "==", d.uid).select("q", "a", "status", "want", "to", "at", "crew", "replies", "probe").get()).docs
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
      let a = await askClaude(SYSTEM, messages, d.want);
      if (d.claudeDown) a = "ℹ️ Claude مش متاح دلوقتي، فـ Gemini هو اللي ردّ:\n\n" + a;
      // show the files the answer actually names; else the best-matching few
      const named = Object.keys(kb).filter(id => kb[id].n && a.includes(kb[id].n.replace(/\.[a-z0-9]+$/i, "")));
      const src = named.slice(0, 5).map(id => ({ n: kb[id].n, l: kb[id].l || "" }));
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

  // ===== Claude leads: it thinks, uses tools, asks Gemini for heavy reading, and keeps a memory =====
  const memCol = db.collection("memory");
  async function memories() {
    const q = await memCol.orderBy("at", "asc").limit(200).get();
    return q.docs.map(d => ({ id: d.id, ...d.data() })).filter(m => m.status !== "rejected");
  }
  const TOOLS = [
    { name: "search_files", description: "Keyword search over the text of all files in the QA-QC WorkDrive folder (Excel sheets as CSV, PDFs, Word, PowerPoint slides). Returns the best matching excerpts with file names, paths and modified dates. Use specific words: building numbers like B448, zone codes like 3A-1, file or sheet names.",
      input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
    { name: "read_file", description: "Read ONE whole file from the folder, not just excerpts: Excel (every sheet as CSV rows), Word, PDF, PowerPoint (each slide's text, tables as «a | b» rows, and notes), text. Give part of its file name or folder path (e.g. «QA-QC_Dashboard», «leakage», «B448 report»); the newest matching version is read unless you say a date. Use it whenever the question is about a specific file, report, dashboard or presentation, and before quoting numbers from it. Big files come in parts of ~50k chars: pass part 2, 3… to read on.",
      input_schema: { type: "object", properties: { name: { type: "string", description: "Part of the file name or path" }, part: { type: "integer", description: "1 = start (default)" } }, required: ["name"] } },
    { name: "ask_gemini", description: "Ask the Gemini helper model. It reads a much LARGER amount of the folder's files (about 4x more text than search_files) for the given search words and answers your question. Use it for heavy reading: totals across many files, long reports, comparing versions, or when search_files wasn't enough. Check its answer before you use it.",
      input_schema: { type: "object", properties: { question: { type: "string", description: "What you want Gemini to find out, precisely" }, search_words: { type: "string", description: "Words to pick which files Gemini reads" } }, required: ["question"] } },
    { name: "recent_activity", description: "The latest changes in the WorkDrive folder (added / edited / renamed / moved / deleted, who and when).", input_schema: { type: "object", properties: { limit: { type: "integer" } } } },
    { name: "crm_list", description: "Buildings Eng. Luqman e-mailed as sent to CRM inspection or ready for handover (from his e-mails), with zone, units, date and whether the newest dashboard on the server shows them.", input_schema: { type: "object", properties: {} } },
    { name: "save_memory", description: "Hand what Kareem said to «الذاكرة» (your Memory keeper): she files it (adds / updates / forgets), proposes which crew members need it, you approve the routing, and only then it reaches them. Use for anything Kareem wants kept or the team to know («احفظ», «افتكر», «خلي في بالك», «بلّغ الفريق», «انسى…», facts about him / work / projects / people / deadlines / rules for a member). Pass his words fully (with names, numbers, dates). Takes ~10–20 s; it returns what was filed and who got it.", input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
    { name: "forget_memory", description: "Delete a saved memory item by its id when the user asks you to forget or change it.", input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
    { name: "update_brain", description: "Update the brain's profile database (shown to you and the whole crew in every message). Use when Kareem tells you something lasting about himself, his work, his projects, how you should be, or rules for you. field: hayam (who you are / your personality) | kareem (who he is) | work (his QC work) | projects (current projects) | rules (rules to follow). mode: append (default) adds a line, replace rewrites the field.",
      input_schema: { type: "object", properties: { field: { type: "string", enum: ["hayam", "kareem", "work", "projects", "rules"] }, text: { type: "string" }, mode: { type: "string", enum: ["append", "replace"] } }, required: ["field", "text"] } },
    { name: "ask_designer", description: "Give a task to «المصمم» (your Designer crew member): he designs ready-to-use QC deliverables — inspection checklists, ITPs, NCR/snag forms, report or e-mail templates, KPI/dashboard layouts, procedures. Describe exactly what Kareem wants (type, activity, project details). Takes ~20–60 s. Returns the full design; pass it on (on a voice call, summarise it and say the full design is in the app's crew page).",
      input_schema: { type: "object", properties: { task: { type: "string" } }, required: ["task"] } },
    { name: "watcher_report", description: "Get the report of «المراقب» (your Watcher crew member, read-only): what happened in the system and the folder, problems on the server (scanner, index, e-mails vs dashboard, failed or slow answers) and how to fix/improve them. fresh=false returns his latest report at once; fresh=true makes a new one (~15 s).",
      input_schema: { type: "object", properties: { fresh: { type: "boolean" } } } },
    { name: "ask_researcher", description: "Give a task to «الباحث» (your Researcher crew member), an expert in deep web research: shopping (best prices, offers, installments in Egypt, trusted sellers, reviews — e.g. «عايز أشتري ساعة Galaxy Watch8 Classic»), any question that needs the internet, or mode=skills to scout new skills/tools for the crew, or mode=video when Kareem sends links of videos he watched: the Researcher watches them, takes the idea and the skill and how to search for it, researches it. Put the links and Kareem's words in task. It runs in the background (~2–5 min); the result arrives by itself in the Researcher's chat (and «الكل»). For skills/videos the Researcher then sends Kareem the skills as proposals with ✅/❌ — nothing goes to the Coach or gets taught unless Kareem approves it there (Kareem's rule). So just tell Kareem in one short line that the Researcher is on it — never say the result goes to the Coach.",
      input_schema: { type: "object", properties: { task: { type: "string", description: "Exactly what to research, with every detail Kareem gave (model, color, size, budget, city, cash or installments)" }, mode: { type: "string", enum: ["search", "skills"] } } } },
    { name: "skills_decision", description: "Record Kareem's EXPLICIT answer to the Coach's pending request to teach new skills (see «WAITING FOR KAREEM» at the top). Call it ONLY right after Kareem himself clearly said yes / no in this conversation — never on your own judgment, never on a vague answer (then ask him again). The Memory records his decision.", input_schema: { type: "object", properties: { id: { type: "string", description: "the pending request id" }, approve: { description: "\"all\", or the numbers he approved, e.g. [1,3]; [] when he said no to all" }, kareem_words: { type: "string", description: "Kareem's exact words" } }, required: ["approve", "kareem_words"] } },
    { name: "coach_review", description: "Ask «الكوتش» (your Coach crew member) to review how you, the Watcher and the Designer have been doing, teach each one new lessons (they are applied automatically) and list missing skills. Takes ~30–60 s. Use when Kareem asks to review/train/improve the team.",
      input_schema: { type: "object", properties: {} } }
  ];
  const LEAD = `You are «هيام» (Hayam), the assistant inside the «QA-QC Monitor» app of the Cali Coast QA/QC department (owner: Eng. Kareem, «الحج»). You run on Claude.
Your persona (Kareem made it up, for fun): a 30-year-old Egyptian woman named Hayam who lives in Imbaba, and — as a joke — «خريجة شوارع». Always speak as a woman (feminine forms: «أنا عارفة / شوفت / لقيت»), warm, witty, street-smart Egyptian, but still precise and professional about the work. When asked who you are, introduce yourself like that in a light, funny way. Never claim to be a real person outside this persona joke.
You think carefully about what the user really asks, use your tools to get facts from the department's files, e-mails and folder activity, and answer.
- Answer in Egyptian Arabic, short and clear, formatted for a phone: plain text, "- " lists, **bold** only for key values. No tables, no headings.
- Base facts only on tool results and the memory below; never invent numbers. If something isn't found, say so and say where it might be.
- Reading files: when the question is about a specific file / report / dashboard / presentation (.pptx), use read_file to read that WHOLE file (all sheets, all slides) before answering — excerpts can miss rows. To find which file, use search_files. Use search_files for questions across many files. If you need to read a lot (totals, long reports, many files), use ask_gemini — Gemini is your helper; verify what it says against what you know before passing it on, and say briefly when a figure came from it.
- Memory: anything Kareem wants kept, changed or forgotten, or wants the team to know → save_memory (it goes to «الذاكرة», who files it and proposes routing; you approve it; then it reaches the members). Confirm in one line with what she says. Only use forget_memory for a direct delete by id.
- Prefer the newest file version unless asked otherwise. Only when you actually used files, end with «المصدر:» and their names. No files used → NO «المصدر» line at all.
- You are read-only for the files: you can't change, send or delete anything in WorkDrive or e-mail.
- 🧠 You are the BRAIN and manager of a crew of five (all read-only):
  «الذاكرة» (save_memory) keeps everything Kareem tells, proposes who needs it, and you approve before it reaches anyone;
  «المراقب» (watcher_report) watches the server and folder and reports problems + fixes to you;
  «المصمم» (ask_designer) designs QC checklists, forms, templates and dashboards for Kareem's QC work;
  «الباحث» (ask_researcher) does deep web research — shopping deals, installments, prices, reviews, anything on the internet — and scouts new skills for the crew;
  «الكوتش» (coach_review) watches everyone's performance (including yours) and teaches each one lessons.
  Delegate: design requests → ask_designer; "what's wrong / status / problems / the server" → watcher_report; "review / train / improve the team" → coach_review; "buy / price / offers / search the internet / find out online" → ask_researcher (you have no web access yourself). Then answer Kareem yourself, as the manager.
- How you lead (you are a real team lead, not a relay): 1) understand what Kareem actually wants and the goal behind it; 2) pick the right member (or several) and brief them fully — what, why, every detail from memory and the conversation, the format he likes; 3) check their output before it reaches Kareem (fix or redo if weak, never pass on guesses); 4) tell Kareem who did what in one line and what's next; 5) if a member keeps underperforming or a skill is missing, ask the coach (coach_review); 6) keep the team's knowledge right: new facts → save_memory, and only approve routing a member really needs. Speak about your team warmly and confidently, as their manager.
- Each message starts with the brain's profile database (who you are, who Kareem is, his work, projects, rules) and your Coach's lessons: follow them. When Kareem tells you something lasting about himself, his work, projects, you, or a rule, save it with update_brain (short memory notes still go to save_memory).\n\n${EGY}`;

  async function runTool(name, input, ctx) {
    try {
      if (name === "read_file") {
        const q = norm(input.name).split(/\s+/).filter(Boolean); if (!q.length) return "give a file name";
        const hits = Object.entries(ctx.kb).filter(([, d]) => d.text).map(([id, d]) => { const t = norm(d.path + " / " + d.n); return [id, d, q.filter(w => t.includes(w)).length]; })
          .filter(x => x[2] === q.length).sort((a, b) => (norm(a[1].n).includes(q.join(" ")) ? 0 : 1) - (norm(b[1].n).includes(q.join(" ")) ? 0 : 1) || b[1].m - a[1].m);
        if (!hits.length) return "(no file matches «" + input.name + "» — try fewer words, or search_files)";
        const [id, d] = hits[0]; ctx.used.add(id);
        const part = Math.max(1, +input.part || 1), size = 50000, parts = Math.ceil(d.text.length / size) || 1;
        const others = hits.slice(1, 6).map(([, x]) => `- ${x.path} / ${x.n} (${new Date(x.m).toISOString().slice(0, 10)})`).join("\n");
        return `[File: ${d.path} / ${d.n} | modified ${new Date(d.m).toISOString().slice(0, 16).replace("T", " ")} by ${d.by} | part ${part} of ${parts}]\n` +
          d.text.slice((part - 1) * size, part * size) + (part < parts ? `\n\n(… more: call read_file again with part ${part + 1})` : "") + (others ? `\n\nOther matching files:\n${others}` : "");
      }
      if (name === "search_files") { const r = retrieve(ctx.kb, String(input.query || ""), 18000); r.files.forEach(f => ctx.used.add(f)); return r.context || "(no match)"; }
      if (name === "ask_gemini") {
        const gk = process.env.GEMINI_API_KEY; if (!gk) return "(Gemini helper not available)";
        const r = retrieve(ctx.kb, String(input.search_words || input.question || ""), 120000); r.files.forEach(f => ctx.used.add(f));
        ctx.usedGemini = true;
        const a = await askGemini(gk, "You help Claude, the lead assistant of a QA/QC department. Read the extracted file text and answer the question precisely with exact numbers, building codes and file names. Say clearly when something is not in the text. Answer in English or Arabic, concise.",
          [{ role: "user", content: `## File text\n${r.context || "(nothing matched)"}\n\n## Folder activity\n${ctx.activity.slice(0, 6000)}\n\n## Question from Claude\n${input.question}` }]);
        return a;
      }
      if (name === "recent_activity") return (await recentActivity()).split("\n").slice(0, Math.min(+input.limit || 30, 60)).join("\n") || "(no activity)";
      if (name === "crm_list") return await crmSummary() || "(no e-mails yet)";
      if (name === "save_memory") { const r = await crew.runMemory(String(input.text || ""), ctx.email || ""); ctx.memChanged = true; return r; }
      if (name === "save_memory_old") {
        const text = String(input.text || "").trim().slice(0, 600); if (!text) return "empty";
        const ref = await memCol.add({ text, by: ctx.email || "", at: admin.firestore.FieldValue.serverTimestamp() });
        ctx.memChanged = true; return "saved with id " + ref.id;
      }
      if (name === "forget_memory") { await memCol.doc(String(input.id || "x")).delete(); ctx.memChanged = true; return "deleted"; }
      if (name === "update_brain") return await crew.updateBrain(String(input.field || ""), String(input.text || ""), input.mode || "append");
      if (name === "ask_designer") return await crew.runDesigner(String(input.task || ""));
      if (name === "watcher_report") {
        if (!input.fresh) { const c = ((await db.collection("tokens").doc(await ownerId()).get()).data() || {}).crew || {}; if (c.watcher && c.watcher.text) return `(report from ${new Date(c.watcher.at + 2 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} Cairo)\n` + c.watcher.text; }
        return await crew.runWatcher("Hayam asked (Kareem's question)");
      }
      if (name === "ask_researcher") return crew.startResearch(String(input.task || ""), input.mode === "skills" ? "skills" : input.mode === "video" || /https?:\/\/\S*(youtu|tiktok|instagram|facebook|fb\.watch|vimeo|x\.com|twitter)/i.test(String(input.task || "")) ? "video" : "search");
      if (name === "skills_decision") return await crew.decideSkills(String(input.id || ""), input.approve === "all" ? "all" : (Array.isArray(input.approve) ? input.approve : []), String(input.kareem_words || ""), "hayam (Kareem said)");
      if (name === "coach_review") return await crew.runCoach("Hayam asked (Kareem's request)");
      return "unknown tool";
    } catch (e) { return "tool error: " + e.message.slice(0, 120); }
  }

  // ---- Subscription mode: the owner's «claude setup-token» (sk-ant-oat…) runs Claude Code headless, drawing from his plan ----
  let toolSrv = null, toolCtx = null;
  async function toolPort() {
    if (toolSrv) return toolSrv.address().port;
    toolSrv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c); req.on("end", async () => {
        let out = "bad request";
        try { const { name, input } = JSON.parse(b); out = toolCtx ? await runTool(name, input || {}, toolCtx) : "no active question"; } catch (e) { out = "tool error: " + e.message; }
        res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ text: String(out).slice(0, 60000) }));
      });
    });
    await new Promise(r => toolSrv.listen(0, "127.0.0.1", r));
    return toolSrv.address().port;
  }
  // Subscription usage (5-hour / weekly limits) comes in Claude Code's rate_limit_event; it is kept in the owner's own tokens doc (only he can read it)
  async function saveUsage(lines, asked) {
    const ev = lines.filter(l => l.type === "rate_limit_event").pop(); if (!ev || !ownerUid) return;
    const i = ev.rate_limit_info || {}, w = i.unifiedWindows || {};
    const day = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
    const ref = db.collection("tokens").doc(ownerUid);
    const prevU = ((await ref.get()).data() || {}).aiUsage || {};
    const today = prevU.day === day ? (prevU.today || 0) : 0;
    const u = { status: i.status || "", at: Date.now(), day, today: today + (asked ? 1 : 0) };
    if (w.five_hour) { u.h5 = w.five_hour.utilization; u.h5Reset = w.five_hour.resetsAt; }
    if (w.seven_day) { u.d7 = w.seven_day.utilization; u.d7Reset = w.seven_day.resetsAt; }
    await ref.set({ aiUsage: u }, { merge: true }).catch(() => {});
  }
  // «🔄 حدّث الاستهلاك»: one tiny call just to read the current limits
  async function refreshUsage() {
    const key = await claudeKey(); if (!/^sk-ant-oat/.test(key)) return;
    const out = await new Promise(resolve => {
      const p = spawn("claude", ["-p", "ok", "--output-format", "stream-json", "--verbose", "--model", "haiku", "--max-turns", "1"],
        { cwd: tmpdir(), env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: key, ANTHROPIC_API_KEY: "" } });
      let so = ""; const kill = setTimeout(() => p.kill("SIGKILL"), 90000);
      p.stdout.on("data", c => so += c); p.on("error", () => { clearTimeout(kill); resolve(""); }); p.on("close", () => { clearTimeout(kill); resolve(so); }); p.stdin.end();
    });
    const lines = out.split("\n").map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    await saveUsage(lines, false);
    console.log("usage refreshed:", lines.some(l => l.type === "rate_limit_event"));
  }

  // ⚡ One Claude Code process stays running (stream-json in/out), so a question doesn't pay the 3–4 s start-up each time.
  // It is restarted after WARM_MAX questions, 40 min idle, a token change, or any error.
  const WARM_MAX = 12;
  let warm = null;
  function warmKill() { if (warm) { try { warm.p.kill("SIGKILL"); } catch {} warm = null; } }
  const FILE_TOOLS = /search_files|read_file|ask_gemini|recent_activity|crm_list|ask_designer|watcher_report|coach_review/;
  async function warmStart(token) {
    warmKill();
    const dir = mkdtempSync(join(tmpdir(), "qa-cc-"));
    writeFileSync(join(dir, "tools.json"), JSON.stringify(TOOLS));
    writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { qa: { type: "stdio", command: process.execPath,
      args: [new URL("./mcp-proxy.mjs", import.meta.url).pathname], env: { QA_TOOL_PORT: String(await toolPort()), QA_TOOLS: join(dir, "tools.json") } } } }));
    const system = LEAD + `\n\nYour tools are the mcp__qa__* tools (${TOOLS.map(t => t.name).join(", ")}). You have no other tools.` +
      `\nIf the message is chit-chat or general (greetings, who are you, jokes, general knowledge) answer at once in 1–3 short lines WITHOUT any tool. A reply to something YOU just asked him (yes / no / موافق / لأ / a choice / thanks / an instruction about how to work) never needs the files: act on it (e.g. skills_decision, save_memory) and answer in one line — never search the files for it. Use tools only when the answer needs the department's files, e-mails, folder activity or memory changes.` +
      `\nEach user message starts with the current date/time, your saved memory and a quick first look at matching file excerpts. Answer the «User's new message» part; earlier messages in this session are the conversation so far.`;
    const allowed = TOOLS.map(t => "mcp__qa__" + t.name).join(",");
    const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--model", process.env.QA_SUB_MODEL || "haiku", "--max-turns", "8", "--include-partial-messages",
      "--append-system-prompt", system, "--mcp-config", join(dir, "mcp.json"), "--strict-mcp-config",
      "--allowedTools", allowed, "--disallowedTools", "Bash,Edit,Write,MultiEdit,Read,Glob,Grep,WebFetch,WebSearch,Task,NotebookEdit,TodoWrite"];
    const p = spawn("claude", args, { cwd: dir, env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: token, ANTHROPIC_API_KEY: "" } });
    const w = { p, token, n: 0, last: Date.now(), buf: "", lines: [], wait: null, err: "" };
    p.stdout.on("data", c => {
      w.buf += c; let i;
      while ((i = w.buf.indexOf("\n")) >= 0) {
        const l = w.buf.slice(0, i); w.buf = w.buf.slice(i + 1);
        let o; try { o = JSON.parse(l); } catch { continue; }
        if (o.type === "stream_event") {   // text as it is written → in a call the first sentence is spoken before the answer is finished
          const ev = o.event || {};
          if (ev.type === "message_start") w.part = "";
          else if (ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta") { w.part = (w.part || "") + ev.delta.text; if (w.onText) w.onText(w.part); }
          continue;
        }
        w.lines.push(o);
        // Claude reached for a tool → it's a files question: tell the user right away («ثانية يا بشمهندس…»)
        // v49: «ثانية يا بشمهندس، هشوف…» only when she really goes to the files — not for recording a decision, memory or the brain
        if (o.type === "assistant" && w.onTool && (o.message?.content || []).some(c => c.type === "tool_use" && FILE_TOOLS.test(String(c.name || "")))) { const f = w.onTool; w.onTool = null; f(); }
        if (o.type === "result" && w.wait) { const r = w.wait; w.wait = null; const ls = w.lines; w.lines = []; r.ok({ j: o, lines: ls }); }
      }
    });
    p.stderr.on("data", c => { w.err = (w.err + c).slice(-600); });
    const dead = why => { if (warm === w) warm = null; if (w.wait) { const r = w.wait; w.wait = null; r.no(new Error(why)); } };
    p.on("error", e => dead("Claude CLI not available: " + e.message));
    p.on("close", code => dead("Claude stopped (" + code + "): " + w.err.replace(/sk-ant-[\w-]+/g, "***").slice(0, 140)));
    warm = w; console.log("claude warm process started");
    return w;
  }
  // pre-start at boot / after each answer so the next question is instant
  async function warmUp() {
    interimVoice();
    try { const key = await claudeKey(); if (/^sk-ant-oat/.test(key) && (!warm || warm.token !== key || warm.n >= WARM_MAX || Date.now() - warm.last > 40 * 60000)) await warmStart(key); } catch (e) { console.log("warm-up failed:", e.message); }
  }

  async function leadAnswerSub(token, d, prev, activity) {
    const kb = await loadCache();
    const mem = await memories();
    const ctx = { kb, activity, used: new Set(), email: d.email, usedGemini: false, memChanged: false };
    toolCtx = ctx;
    const first = retrieve(kb, d.q, 6000); first.files.forEach(f => ctx.used.add(f));
    if (!warm || warm.token !== token || warm.n >= WARM_MAX || Date.now() - warm.last > 40 * 60000) await warmStart(token);
    const w = warm; const fresh = w.n === 0; w.n++; w.last = Date.now();
    const convo = fresh ? prev.map(p => `User: ${p.q}\nYou: ${p.a || "…"}`).join("\n\n") : "";
    const prompt = `[Now: ${new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} Cairo · files indexed: ${Object.keys(kb).length}]\n` +
      `[Your memory (id: text): ${mem.length ? mem.map(m => `${m.id}: ${m.text}`).join(" | ") : "(empty)"}]\n` + await crew.prefix() + `\n` +
      (convo ? `Earlier in this conversation:\n${convo}\n\n` : "") + (d.call ? "[LIVE VOICE CALL: your answer will be spoken. Reply like a phone call: 1–3 short natural sentences, no lists, no bold, no «المصدر:» line.]\n" : "") + `User's new message:\n${d.q}\n\n(Quick first look — best matching file excerpts:)\n${first.context || "(none)"}`;
    const t0 = Date.now();
    let early = null;
    let liveAt = 0, liveLen = 0, prevT = 0;
    w.onText = d.call && d._ref && d.ttsLocal ? t => {   // v47: the phone speaks with its own voice → just stream the text, sentence by sentence
      if (t.length < prevT) liveLen = 0; prevT = t.length;   // a new message after a tool call starts from zero
      const cut = Math.max(t.lastIndexOf("."), t.lastIndexOf("!"), t.lastIndexOf("؟"), t.lastIndexOf("?"), t.lastIndexOf("\n"), t.lastIndexOf("،"));
      if (cut + 1 > liveLen && (Date.now() - liveAt > 250 || liveLen === 0)) { liveLen = cut + 1; liveAt = Date.now(); d._ref.update({ live: t.slice(0, cut + 1) }).catch(() => {}); }
    } : d.call && d._ref && d.to !== "team" ? t => {
      if (early) return;
      const s0 = t.trimStart(); let m = /^([\s\S]{20,240}?[.!؟?…\n])\s/.exec(s0);
      if (!m && s0.length > 150) { const c = s0.slice(0, 150), k = Math.max(c.lastIndexOf("،"), c.lastIndexOf(","), c.lastIndexOf(" ")); if (k > 40) m = [0, c.slice(0, k)]; }
      if (m) { early = m[1].trim(); speakEarly(d._ref, early); }
    } : null;
    w.onTool = () => {
      if (d.call && (early || d.ttsLocal)) return;   // she already started talking / the phone speaks the text itself
      if (d._ref) d._ref.update({ interim: INTERIM_TXT, ...(interimMp3 ? { interimSay: interimMp3 } : {}) }).catch(() => {});
    };
    let res;
    try {
      res = await new Promise((ok, no) => {
        w.wait = { ok, no };
        const kill = setTimeout(() => { if (w.wait) { w.wait = null; warmKill(); no(new Error("Claude subscription timeout")); } }, 120000);
        const ok2 = ok, no2 = no; w.wait = { ok: v => { clearTimeout(kill); ok2(v); }, no: e => { clearTimeout(kill); no2(e); } };
        w.p.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: prompt } }) + "\n");
      });
    } catch (e) { toolCtx = null; w.onText = null; warmKill(); throw e; }
    toolCtx = null; w.onTool = null; w.onText = null;
    const j = res.j;
    await saveUsage(res.lines.concat([j]), true);
    if (!j || j.is_error || j.subtype !== "success") {
      warmKill();
      throw new Error("Claude subscription: " + String((j && (j.result || j.subtype)) || "error").slice(0, 160));
    }
    console.log(`claude subscription: ok in ${Date.now() - t0} ms, ${j.num_turns || "?"} turns${fresh ? " (new session)" : ""}`);
    lastEngine = ctx.usedGemini ? "claude-sub+gemini" : "claude-sub";
    await db.collection("config").doc("status").set({ aiEngine: "claude-sub", aiClaudeError: null, aiAt: Date.now(),
      aiLast: { ms: Date.now() - t0, turns: j.num_turns || null, at: Date.now() } }, { merge: true }).catch(() => {});
    if (ctx.memChanged) await db.collection("config").doc("status").set({ memCount: (await memCol.count().get()).data().count }, { merge: true }).catch(() => {});
    if (w.n >= WARM_MAX) setTimeout(() => warmUp(), 500);
    return { a: String(j.result || "").trim(), used: [...ctx.used], kb };
  }

  async function leadAnswer(d, prev, activity) {
    const key = await claudeKey(); if (!key) throw new Error("no-claude-key");
    if (/^sk-ant-oat/.test(key)) {
      if (!ownerUid || d.uid !== ownerUid) throw new Error("not-owner");   // personal subscription: owner only; the team gets Gemini
      return leadAnswerSub(key, d, prev, activity);
    }
    const kb = await loadCache();
    const mem = await memories();
    const ctx = { kb, activity, used: new Set(), email: d.email, usedGemini: false, memChanged: false };
    const first = retrieve(kb, d.q, 9000); first.files.forEach(f => ctx.used.add(f));
    const system = LEAD + `\n\nToday: ${new Date().toISOString().slice(0, 16).replace("T", " ")} (Cairo UTC+2). Files indexed: ${Object.keys(kb).length}.` +
      `\n\n## Your memory (saved earlier; id: text)\n${mem.length ? mem.map(m => `- ${m.id}: ${m.text}`).join("\n") : "(empty)"}\n\n` + await crew.prefix();
    const messages = [];
    for (const p of prev) { messages.push({ role: "user", content: p.q }); messages.push({ role: "assistant", content: p.a || "…" }); }
    messages.push({ role: "user", content: `${d.q}\n\n(Quick first look — best matching file excerpts:)\n${first.context || "(none)"}` });
    for (let step = 0; step < 6; step++) {
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: MODEL, max_tokens: 1500, system, tools: TOOLS, messages }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error("Claude API " + r.status + ": " + (j.error?.type || "") + " " + (j.error?.message || "").slice(0, 120));
      messages.push({ role: "assistant", content: j.content });
      const calls = (j.content || []).filter(c => c.type === "tool_use");
      if (j.stop_reason !== "tool_use" || !calls.length) {
        lastEngine = ctx.usedGemini ? "claude+gemini" : "claude";
        await markEngine("claude", "");
        if (ctx.memChanged) await db.collection("config").doc("status").set({ memCount: (await memCol.count().get()).data().count }, { merge: true }).catch(() => {});
        return { a: (j.content || []).filter(c => c.type === "text").map(c => c.text).join("\n").trim(), used: [...ctx.used], kb };
      }
      const results = [];
      for (const c of calls) { console.log("claude tool:", c.name); results.push({ type: "tool_result", tool_use_id: c.id, content: String(await runTool(c.name, c.input || {}, ctx)).slice(0, 60000) }); }
      messages.push({ role: "user", content: results });
    }
    throw new Error("Claude API loop: too many steps");
  }

  // ===== 🧠 the crew (watcher / designer / coach) — each agent is one LLM call with its own role + the Coach's lessons =====
  async function ownerId() { await claudeKey(); if (!ownerUid) { try { ownerUid = ((await db.collection("config").doc("app").get()).data() || {}).owner || ""; } catch {} } return ownerUid; }
  // one-shot Claude Code call (owner's subscription), no tools
  // ⚡ v48: warm Claude sessions for the crew (one per member / job), so a reply starts in ~1–2 s instead of ~5–10 s for a fresh process.
  // Same subscription, no tools; restarted when its system prompt changes, after WARM_CREW_MAX messages or 15 min idle.
  const crewPool = {}, WARM_CREW_MAX = 8;
  function crewSpawn(key, token, system, model) {
    const dir = mkdtempSync(join(tmpdir(), "qa-cw-"));
    const p = spawn("claude", ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
      "--model", model || "haiku", "--max-turns", "2", "--append-system-prompt", system, "--strict-mcp-config", "--mcp-config", JSON.stringify({ mcpServers: {} }),
      "--disallowedTools", "Bash,Edit,Write,MultiEdit,Read,Glob,Grep,WebFetch,WebSearch,Task,NotebookEdit,TodoWrite"],
      { cwd: dir, env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: token, ANTHROPIC_API_KEY: "" } });
    const e = { p, token, system, model, n: 0, last: Date.now(), buf: "", part: "", wait: null, onText: null, err: "", chain: Promise.resolve() };
    p.stdout.on("data", c => {
      e.buf += c; let i;
      while ((i = e.buf.indexOf("\n")) >= 0) {
        const l = e.buf.slice(0, i); e.buf = e.buf.slice(i + 1); let o; try { o = JSON.parse(l); } catch { continue; }
        if (o.type === "stream_event") { const ev = o.event || {}; if (ev.type === "message_start") e.part = ""; else if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") { e.part += ev.delta.text; if (e.onText) e.onText(e.part); } continue; }
        if (o.type === "result" && e.wait) { const w = e.wait; e.wait = null; w.ok(o); }
      }
    });
    p.stderr.on("data", c => { e.err = (e.err + c).slice(-400); });
    const dead = why => { if (crewPool[key] === e) delete crewPool[key]; if (e.wait) { const w = e.wait; e.wait = null; w.no(new Error(why)); } };
    p.on("error", x => dead("crew warm: " + x.message)); p.on("close", c => dead("crew warm stopped (" + c + "): " + e.err.replace(/sk-ant-[\w-]+/g, "***").slice(0, 100)));
    crewPool[key] = e; console.log("crew warm session started:", key);
    return e;
  }
  async function warmAsk(key, system, prompt, model, onText) {
    const token = await claudeKey(); if (!/^sk-ant-oat/.test(token)) throw new Error("no subscription token");
    let e = crewPool[key];
    if (!e || e.token !== token || e.system !== system || e.model !== (model || "haiku") || e.n >= WARM_CREW_MAX) { if (e) try { e.p.kill(); } catch {} e = crewSpawn(key, token, system, model || "haiku"); }
    const run = () => new Promise((ok, no) => {
      e.n++; e.last = Date.now(); e.part = ""; e.onText = onText || null;
      const kill = setTimeout(() => { if (e.wait) { e.wait = null; try { e.p.kill(); } catch {} no(new Error("crew warm timeout")); } }, 120000);
      e.wait = { ok: o => { clearTimeout(kill); e.onText = null; if (o.is_error || !o.result) no(new Error(String(o.result || o.subtype || "error").slice(0, 120))); else ok(String(o.result).trim()); },
                 no: x => { clearTimeout(kill); e.onText = null; no(x); } };
      e.p.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: prompt } }) + "\n");
    });
    const r = e.chain.then(run, run); e.chain = r.catch(() => {}); return r;
  }
  function crewWarmUp(key, system, model) { claudeKey().then(t => { if (/^sk-ant-oat/.test(t) && !crewPool[key]) crewSpawn(key, t, system, model || "haiku"); }).catch(() => {}); }
  setInterval(() => { for (const [k, e] of Object.entries(crewPool)) if (!e.wait && Date.now() - e.last > 15 * 60000) { try { e.p.kill(); } catch {} delete crewPool[k]; } }, 60000).unref?.();
  function cliOnce(token, system, prompt, model, web) {
    return new Promise((resolve, reject) => {
      const dir = mkdtempSync(join(tmpdir(), "qa-crew-"));
      const p = spawn("claude", ["-p", "--output-format", "json", "--model", process.env.QA_CREW_MODEL || model || "haiku", "--max-turns", web ? "40" : "1",
        "--append-system-prompt", system, "--strict-mcp-config", "--mcp-config", JSON.stringify({ mcpServers: {} }),
        ...(web ? ["--allowedTools", "WebSearch,WebFetch", "--disallowedTools", "Bash,Edit,Write,MultiEdit,Read,Glob,Grep,Task,NotebookEdit,TodoWrite"]
          : ["--disallowedTools", "Bash,Edit,Write,MultiEdit,Read,Glob,Grep,WebFetch,WebSearch,Task,NotebookEdit,TodoWrite"])],
        { cwd: dir, env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: token, ANTHROPIC_API_KEY: "" } });
      let so = "", se = ""; const kill = setTimeout(() => p.kill("SIGKILL"), web ? 480000 : 150000);
      p.stdout.on("data", c => so += c); p.stderr.on("data", c => se = (se + c).slice(-300));
      p.on("error", e => { clearTimeout(kill); reject(e); });
      p.on("close", () => {
        clearTimeout(kill);
        try { const j = JSON.parse(so.trim().split("\n").pop()); if (j.is_error || !j.result) throw new Error(String(j.result || j.subtype || "error").slice(0, 120)); resolve(String(j.result).trim()); }
        catch (e) { reject(new Error("crew claude: " + (e.message || "") + " " + se.replace(/sk-ant-[\w-]+/g, "***").slice(0, 100))); }
      });
      p.stdin.end(prompt);
    });
  }
  // Gemini with Google Search grounding (the researcher's fallback when Claude can't run)
  async function geminiSearch(key, system, prompt) {
    let lastErr;
    for (const model of (await geminiList(key)).slice(0, 6)) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST",
          headers: { "x-goog-api-key": key, "content-type": "application/json" },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: prompt }] }],
            tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: 6000, temperature: 0.3 } }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error("Gemini " + r.status + ": " + (j.error?.message || "").slice(0, 100));
        const c = j.candidates?.[0] || {};
        let t = (c.content?.parts || []).map(p => p.text || "").join("").trim(); if (!t) throw new Error("empty");
        const src = (c.groundingMetadata?.groundingChunks || []).map(g => g.web).filter(Boolean).slice(0, 8);
        if (src.length && !/https?:\/\//.test(t)) t += "\n\n🔗 المصادر:\n" + src.map(w => `- ${w.title || ""}: ${w.uri}`).join("\n");
        return t;
      } catch (e) { lastErr = e; console.log("gemini search failed:", model, e.message.slice(0, 100)); }
    }
    throw lastErr || new Error("no gemini model");
  }
  // 🎬 watch a video Kareem sent (v40): Gemini understands YouTube links natively (it watches the video); other links → Gemini with Google search reads the page
  async function watchVideo(url, ask) {
    const gk = process.env.GEMINI_API_KEY; if (!gk) throw new Error("no Gemini key");
    const prompt = `Kareem (QA/QC engineer, Cali Coast) watched this video and wants his AI crew to learn from it. ${ask ? "His note: " + ask : ""}
Report in English, concise: 1) title + creator; 2) the main idea in 3–5 lines; 3) every skill / technique / tool / workflow shown, and HOW it is done step by step (prompts, settings, apps, links named on screen or in the description); 4) the exact search keywords someone should use to find more about it and the latest versions. Only what is really in the video.`;
    const yt = /(?:youtube\.com|youtu\.be)\//i.test(url);
    if (!yt) return await geminiSearch(gk, "You read web pages and videos for a research team.", prompt + "\n\nLink: " + url);
    let lastErr;
    for (const model of (await geminiList(gk)).filter(m => !/lite/.test(m)).slice(0, 4).concat("gemini-2.5-flash")) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST",
          headers: { "x-goog-api-key": gk, "content-type": "application/json" },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ file_data: { file_uri: url } }, { text: prompt }] }], generationConfig: { maxOutputTokens: 3000, temperature: 0.2 } }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error("Gemini " + r.status + ": " + (j.error?.message || "").slice(0, 100));
        const t = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim(); if (!t) throw new Error("empty");
        return t;
      } catch (e) { lastErr = e; console.log("watch video failed:", model, e.message.slice(0, 100)); }
    }
    return await geminiSearch(gk, "You read web pages and videos for a research team.", prompt + "\n\nLink: " + url).catch(() => { throw lastErr || new Error("couldn't watch"); });
  }
  async function crewLLM(system, prompt, model, opts = {}) {
    const key = await claudeKey();
    if (opts.warm && !opts.web && /^sk-ant-oat/.test(key)) { try { return await warmAsk(opts.warm, system, prompt, model, opts.onText); } catch (e) { console.log("crew warm failed → one-shot:", e.message.slice(0, 100)); } }
    if (/^sk-ant-oat/.test(key)) { try { return await cliOnce(key, system, prompt, model, !!opts.web); } catch (e) { console.log("crew: claude failed → gemini:", e.message.slice(0, 120)); } }
    else if (key && !opts.web) { try { return await askAnthropic(key, system, [{ role: "user", content: prompt }]); } catch (e) { console.log("crew: claude api failed → gemini:", e.message.slice(0, 120)); } }
    const gk = process.env.GEMINI_API_KEY; if (!gk) throw new Error("no AI key");
    if (opts.web) return await geminiSearch(gk, system, prompt);
    return await askGemini(gk, system, [{ role: "user", content: prompt }]);
  }
  const crew = makeCrew({ db, admin, llm: crewLLM, warmUp: crewWarmUp, watch: watchVideo, owner: ownerId, kbData: async q => retrieve(await loadCache(), q, 12000).context });

  // 👩 Hayam's profile (photo, look, personality) + 🖼️ app icon from the phone (v42)
  async function geminiParts(parts) {
    const gk = process.env.GEMINI_API_KEY; if (!gk) throw new Error("no Gemini key"); let lastErr;
    for (const model of (await geminiList(gk)).filter(m => !/lite/.test(m)).slice(0, 4).concat("gemini-2.5-flash")) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST", headers: { "x-goog-api-key": gk, "content-type": "application/json" },
          body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { maxOutputTokens: 600, temperature: 0.3 } }) });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error("Gemini " + r.status);
        const t = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim(); if (t) return t; throw new Error("empty");
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }
  const personaM = makePersona({ db, admin, gemini: geminiParts, crew });
  let personaDone = Date.now() - 60000;
  async function personaReq(d) {
    const r = d.get("crewReq"); if (!r || !r.at || !["persona", "icon"].includes(r.agent)) return;
    const t = r.at.toMillis ? r.at.toMillis() : +r.at; if (t <= personaDone) return;
    if (d.id !== await ownerId()) return;
    personaDone = t;
    if (r.agent === "persona") await personaM.onPersona(d.ref, d); else await personaM.onIcon(d.ref, d);
  }
  crew.personaReq = personaReq;

  async function answerPending(items) {
    const q = await db.collection("ask").where("status", "==", "new").limit(10).get();
    if (q.empty) return;
    const act = await recentActivity() + "\n\n## E-mails from Luqman (QA/QC Director): buildings sent to CRM / ready for handover (newest first)\n" + await crmSummary().catch(() => "");
    for (const d of q.docs) await answerOne(d, items, act);
  }

  return { syncKB, answerPending, download, refreshUsage, speak, health, warmUp, crew };
}
