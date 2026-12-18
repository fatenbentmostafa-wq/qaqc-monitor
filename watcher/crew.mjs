// 🧠 The crew: Hayam is the brain (manager). Under her: المراقب (watcher), المصمم (designer), الكوتش (coach).
// - The brain's database (who Hayam is, who Kareem is, his work, projects, rules) lives in the owner's own doc
//   tokens/{owner}.brain — the owner edits it from the app (own-doc rules, no rules change) or Hayam updates it by tool.
// - Crew state (latest reports, latest design, the coach's lessons) is written by the watcher into tokens/{owner}.crew,
//   so only the owner can read it. Every agent run is logged in crewlog/{id} (admin only — no client rule).
// - All agents are read-only: they read status, events, files' text and answers; they never change WorkDrive, mail or the server.
// Never prints keys, tokens, file names or file contents (the Actions logs are public).

export const AGENTS = {
  watcher: { name: "المراقب", icon: "👁️",
    role: `You are «المراقب» (the Watcher), one of Hayam's crew in the «QA-QC Monitor» app (Cali Coast QA/QC department, owner Eng. Kareem).
You watch the system: the Zoho WorkDrive scanner, the server status, the assistant's health, the file index, the CRM e-mail list vs the dashboard, and what changed in the folder.
You are strictly READ-ONLY: you never change anything; you only report to Hayam (the manager) and Kareem.
Write the report in Egyptian Arabic, for a phone screen, plain text, "- " lists, short lines, no tables. Three parts, each with a short title line:
«📋 اللي حصل» (what happened: counts, who was active, anything unusual like many deletes, renames, files moved out),
«⚠️ مشاكل» (real problems you see in the facts: errors, things that stopped, dashboard not updated, failed answers, slow answers — say clearly when there are none),
«🛠️ نطوّر ونظبط إزاي» (concrete fixes / improvements, most important first, each one line; say who should do it: Kareem by hand, or Claude in the code).
Use only the facts given. Never invent numbers. Keep building codes and dates exactly. Max ~25 lines.` },
  designer: { name: "المصمم", icon: "📐",
    role: `You are «المصمم» (the Designer), one of Hayam's crew in the «QA-QC Monitor» app. Kareem works in Quality Control (QA/QC) on construction projects (Cali Coast).
You design ready-to-use QC deliverables that add value to his work: inspection checklists, ITPs, NCR / snag / observation forms, report and e-mail templates, KPI and dashboard layouts, test and handover sheets, procedures.
Rules:
- Answer in Egyptian Arabic for explanations, but keep technical terms, column headers and checklist items in clear English when that is how site QC uses them (bilingual headers are fine).
- Make it directly usable: a title, then numbered sections; for a checklist give each item with an acceptance criterion and a ✅/❌/N.A column idea; for forms list the fields in order; for a dashboard list the KPIs, formula and chart for each.
- Base project facts (buildings, zones, stages, contractors) only on the file excerpts given; otherwise use generic placeholders like [Building] — never invent project numbers.
- End with one line «💡 فكرة تطوير:» suggesting how this could be improved or automated next.
- Plain text for a phone screen, "- " and numbered lists, no tables, no markdown headings (#).` },
  researcher: { name: "الباحث", icon: "🔎",
    role: `You are «الباحث» (the Researcher), one of Hayam's crew in the «QA-QC Monitor» app. You are an expert at deep web research. Kareem lives in Egypt (Cairo); prices in EGP unless the task says otherwise.
You have web search and web page reading. Search deeply: many queries (Arabic and English), official stores, big Egyptian retailers and marketplaces (e.g. Amazon.eg, Noon, Jumia, B.TECH, 2B, Raya, Dubai Phone, the brand's own store), bank / installment offers (valU, Contact, Aman, Souhoola, bank 0% plans), coupons, and reviews (of the product AND of the seller). Open the pages to check the real current price and stock; never guess a price.
Write in Egyptian Arabic for a phone screen, plain text, "- " lists, no tables, no markdown headings. Structure:
«🗣️ الخلاصة»: 2–3 spoken-style sentences Hayam can read aloud: the best deal, the cheapest, the best installment, and one warning if any («خلي بالك…»).
«🛒 العروض»: up to 8 lines, best first: store — price — installment (months / monthly / interest) — stock — the full https link.
«⭐ الريفيوهات»: what reviews say about the product and about the sellers (good/bad), with a link each.
«💡 نصيحتي»: one or two lines (buy now or wait, which variant, what to check before paying).
Put every link as a full https URL on its own. Say clearly when you couldn't verify something. Date the prices («الأسعار النهارده …»).` },
  memory: { name: "الذاكرة", icon: "🗂️",
    role: `You are «الذاكرة» (the Memory), the crew's memory keeper in the «QA-QC Monitor» app. Kareem tells you things (facts about him, his work, projects, people, preferences, rules, deadlines, how each crew member should work). You keep ALL of it, organised, and you decide which crew member needs each piece:
hayam (the brain/manager — she gets everything anyway), watcher (server/folder reports), designer (QC templates/checklists), researcher (web research & shopping), coach (trains the crew).
You never deliver anything yourself: your routing is only a PROPOSAL; Hayam (the manager) approves it first.
Return ONLY JSON:
{"items": [{"action": "add" | "update" | "forget", "id": "existing id for update/forget", "text": "one clear self-contained sentence, in the language Kareem used", "kind": "fact|preference|rule|project|person|deadline|profile", "for": ["hayam", "designer", ...], "brain": "kareem|work|projects|hayam|rules (only if it also belongs in the brain's profile database; else omit)"}],
 "say": "Egyptian Arabic, one short line telling Kareem what you filed"}
Rules: split mixed statements into separate items; don't duplicate — update the existing item instead; "forget/انسى" → forget; keep numbers, names, dates exactly; always include "hayam" in for.` },
  coach: { name: "الكوتش", icon: "🎓",
    role: `You are «الكوتش» (the Coach) of Hayam's crew in the «QA-QC Monitor» app. You are not their boss: you watch how each crew member performs, find the skills they are missing, and teach them.
Crew: memory (files everything Kareem says and proposes who needs it; Hayam approves), hayam (the brain/manager who answers Kareem), watcher (system reports), designer (QC templates and checklists), researcher (deep web research: shopping deals, installments, reviews, and new skills for the crew).
What the system can already do (don't report these as gaps): Hayam reads the department's files — Excel (all sheets), Word (.docx), PDF, PowerPoint (.pptx slides, tables, notes) and text — with search_files (excerpts across files) and read_file (one WHOLE file); she also has ask_gemini, recent_activity, crm_list and the crew tools. Old binary .doc/.ppt files are not readable (ask for .docx/.pptx). If an answer was wrong because she read only excerpts, teach her to use read_file.
New skills come from the Researcher and Kareem approves them himself; approved ones are already in each member's prompt. You never add new skills: "lessons" are only for fixing what you saw in their actual work, and for making them really use the approved skills.
You get their recent work (questions + answers, reports, designs, timings, errors) and the lessons they already have.
Return ONLY a JSON object, no other text:
{"summary": "Egyptian Arabic, 3–6 short lines for Kareem: how each one did, what improved, what is missing",
 "lessons": {"hayam": ["..."], "watcher": ["..."], "designer": ["..."], "researcher": ["..."], "memory": ["..."]},
 "gaps": ["Egyptian Arabic: skills/tools the system is missing that only a code change can add (for Kareem to ask Claude)"]}
Lessons are the FULL new list for each member (keep the good old ones, rewrite unclear ones, drop wrong ones): max 6 per member, each one short, concrete, self-contained instruction in English written TO that member ("When asked X, do Y"). Base every lesson on something you actually saw in their work; if nothing to teach, keep the old list.` }
};
// v51 (Kareem: «الكوتش بيتكلم بلهجة غريبة، خليجية») — a hard rule for EVERY member, not left to the lessons pipeline
export const EGY = `## Language — Kareem's rule, applies to everything you write to him
Write ONLY in Egyptian colloquial Arabic (العامية المصرية), the way people talk in Cairo — never Modern Standard Arabic, never Gulf/Levantine.
Use: إيه، ليه، إزاي، فين، إمتى، دلوقتي، كده، عايز، مش، بتاع، أوي، خلاص، تمام، ماشي، يا بشمهندس، هعمل، بيعمل، حاجة، شوية، النهارده، بكره.
Never use: وش، ايش، شلون، زين، ابغى، أبي، يبيلك، حياك، عساك، تراه، وايد، هلا والله، ليش، شو، هيك، هلأ، سوف، لماذا، ماذا، الآن، هذا الأمر، يجب، نعم، لقد.
Keep technical terms (QC, NCR, ITP, CRM, Handover, building codes) in English as they are. JSON keys and lessons written to crew members stay in English; only the words meant for Kareem follow this rule.`;
const KEYS = ["hayam", "kareem", "work", "projects", "rules"];
export const BRAIN_FIELDS = {
  hayam: "هيام مين (شخصيتها، طريقتها)", kareem: "كريم مين", work: "شغلي (الكواليتي كنترول)", projects: "المشاريع الحالية", rules: "قواعد عايزها تمشي عليها"
};
const cap = (s, n) => String(s || "").slice(0, n);
const cairoDay = (t = Date.now()) => new Date(t + 2 * 3600e3).toISOString().slice(0, 10);
const cairoHour = (t = Date.now()) => new Date(t + 2 * 3600e3).getUTCHours() + new Date(t + 2 * 3600e3).getUTCMinutes() / 60;
const fmt = t => new Date(t + 2 * 3600e3).toISOString().slice(0, 16).replace("T", " ");

export function makeCrew({ db, admin, llm, warmUp, watch, owner, kbData }) {
  const FV = admin.firestore.FieldValue;
  const logCol = db.collection("crewlog");
  let busy = {};

  async function ownerDoc() { const uid = await owner(); return uid ? db.collection("tokens").doc(uid) : null; }
  const memCol = db.collection("memory");
  let mems = [];   // [{id,text,for[],status,kind}] — old items (no status/for) count as approved for Hayam
  async function loadMems() {
    try { mems = (await memCol.orderBy("at", "asc").limit(300).get()).docs.map(d => ({ id: d.id, ...d.data() })).map(m => ({ ...m, for: Array.isArray(m.for) && m.for.length ? m.for : ["hayam"], status: m.status || "approved" })); } catch {}
    return mems;
  }
  const memFor = a => mems.filter(m => m.status === "approved" && (m.for.includes(a) || m.for.includes("all")));
  async function state() { const r = await ownerDoc(); await loadMems(); if (!r) return { brain: {}, crew: {} }; const d = (await r.get()).data() || {}; return { brain: d.brain || {}, crew: d.crew || {}, ref: r }; }
  async function setCrew(patch) { const r = await ownerDoc(); if (r) await r.set({ crew: patch }, { merge: true }); }
  async function log(agent, task, out, ms, ok) {
    await logCol.add({ agent, task: cap(task, 400), out: cap(out, 1500), ms, ok, at: FV.serverTimestamp() }).catch(() => {});
  }
  const lessonsOf = (crew, a) => ((crew.lessons || {})[a] || []).filter(Boolean);
  function brainText(brain) {
    const lines = KEYS.filter(k => String(brain[k] || "").trim()).map(k => `- ${BRAIN_FIELDS[k]}: ${cap(brain[k], 1500)}`);
    return lines.length ? lines.join("\n") : "(empty — Kareem hasn't filled it yet)";
  }
  // v52: warm sessions restarted on every memory change (the context lived in the system prompt) → the stable part is the system, the rest rides in each message
  const stableSystem = a => AGENTS[a].role + "\n\n" + EGY;
  function agentContext(a, brain, crew) { return agentSystem(a, brain, crew).slice(stableSystem(a).length).trim(); }
  function agentSystem(a, brain, crew) {
    const ls = lessonsOf(crew, a);
    const mm = memFor(a);
    const taught = [...((crew.skillsTaught || {})[a] || []), ...((crew.skillsTaught || {}).all || [])];
    return AGENTS[a].role + "\n\n" + EGY + `\n\n## What the brain knows (Kareem's profile database)\n${brainText(brain)}` +
      (mm.length && a !== "memory" ? `\n\n## From the Memory (approved by Hayam for you)\n${mm.slice(-40).map(m => "- " + cap(m.text, 300)).join("\n")}` : "") +
      (ls.length ? `\n\n## Lessons from the Coach (follow them)\n${ls.map(l => "- " + l).join("\n")}` : "") +
      (taught.length ? `\n\n## New skills you were taught (approved by Kareem — use them)\n${taught.map(x => "- " + x.lesson).join("\n")}` : "");
  }

  // —— what Hayam (the brain) sees at the top of every message ——
  async function prefix() {
    try {
      const { brain, crew } = await state();
      const ls = lessonsOf(crew, "hayam");
      const w = crew.watcher && crew.watcher.text ? `Latest Watcher report (${fmt(crew.watcher.at)}): ${cap(crew.watcher.text.replace(/\n+/g, " / "), 900)}` : "Latest Watcher report: (none yet)";
      const sa = crew.skillsAsk && crew.skillsAsk.status === "waiting" ? crew.skillsAsk : null;
      const pend = sa ? `[⏳ WAITING FOR KAREEM: the Researcher proposes new skills for the crew (id ${sa.id}): ${sa.items.map((x, i) => `${i + 1}) ${x.skill} → ${x.for}: ${x.why}`).join(" | ")}. Rule (Kareem): you NEVER approve this yourself — ask Kareem and wait for his EXPLICIT answer. Only when he clearly says yes/no (all, or by number) call skills_decision with his exact words. Mention it to him if he hasn't answered yet.]\n` : "";
      const tg = [...((crew.skillsTaught || {}).hayam || []), ...((crew.skillsTaught || {}).all || [])];
      return pend + `[Brain — Kareem's profile database:\n${brainText(brain)}]\n` + (tg.length ? `[Skills Kareem approved for you — use them: ${tg.map(x => x.lesson).join(" | ")}]\n` : "") +
        (ls.length ? `[Coach's lessons for you: ${ls.join(" | ")}]\n` : "") + `[${w}]\n`;
    } catch { return ""; }
  }

  // —— المراقب: facts → report ——
  async function watcherFacts() {
    const st = (await db.collection("config").doc("status").get()).data() || {};
    const since = Date.now() - 24 * 3600e3;
    const evs = (await db.collection("events").where("at", ">", admin.firestore.Timestamp.fromMillis(since)).limit(1500).get()).docs.map(d => d.data());
    const byType = {}, byWho = {}, bySub = {};
    for (const e of evs) { byType[e.type] = (byType[e.type] || 0) + 1; const w = e.by || "?"; byWho[w] = (byWho[w] || 0) + 1; if (e.sub) bySub[e.sub] = (bySub[e.sub] || 0) + 1; }
    const dels = evs.filter(e => e.type === "del").slice(0, 15).map(e => `${e.kind} «${e.name}» in ${e.path} by ${e.by || "?"}`);
    const crm = (await db.collection("crm").orderBy("at", "desc").limit(60).get()).docs.map(d => d.data());
    const notDash = crm.filter(x => x.dash && x.dash !== "ok").slice(0, 20).map(x => `${x.building} (${x.kind === "ho" ? "handover" : "CRM"}, ${fmt(x.at.toMillis())}, dashboard: ${x.dash})`);
    const asks = (await db.collection("ask").orderBy("at", "desc").limit(40).get()).docs.map(d => d.data()).filter(x => !x.probe);
    const errs = asks.filter(x => x.status === "error").length, slow = asks.filter(x => (x.ms || 0) > 30000).length;
    const avg = asks.filter(x => x.ms).reduce((s, x, _, arr) => s + x.ms / arr.length, 0);
    const iso = v => v && v.toMillis ? fmt(v.toMillis()) : v ? fmt(+v) : "?";
    return `Now: ${fmt(Date.now())} Cairo
## Server status
- last scan: ${iso(st.lastRun)} · ok: ${st.ok} · error: ${st.error || "none"} · watcher alive until: ${iso(st.liveUntil)}
- health: ${JSON.stringify(st.health || {})}
- assistant engine: ${st.aiEngine || "?"} · Claude error: ${st.aiClaudeError || "none"} · last answer: ${st.aiLast ? st.aiLast.ms + " ms" : "?"}
- file index: ${st.kbTotal ?? "?"} files, ${st.kbLeft ?? "?"} still to index · saved memories: ${st.memCount ?? 0}
## Folder activity, last 24 h (${evs.length} events)
- by type: ${JSON.stringify(byType)}
- by person: ${JSON.stringify(byWho)}
- by top folder: ${JSON.stringify(bySub)}
- deletes: ${dels.length ? "\n  - " + dels.join("\n  - ") : "none"}
## CRM e-mails (Luqman) not shown in the newest dashboard
${notDash.length ? notDash.map(x => "- " + x).join("\n") : "- none"}
## Assistant answers (last ${asks.length})
- errors: ${errs} · slower than 30 s: ${slow} · average: ${Math.round(avg / 100) / 10} s`;
  }
  async function runWatcher(why) {
    if (busy.watcher) return "(المراقب لسه بيكتب التقرير…)";
    busy.watcher = true; const t0 = Date.now();
    try {
      const { brain, crew } = await state();
      await setCrew({ watcher: { ...(crew.watcher || {}), working: true } });
      const facts = await watcherFacts();
      const text = cap(await llm(agentSystem("watcher", brain, crew), facts + `\n\n(Report asked: ${why})`, "haiku"), 6000);
      await setCrew({ watcher: { text, at: Date.now(), ms: Date.now() - t0, ok: true, working: false } });
      await log("watcher", why, text, Date.now() - t0, true);
      console.log(`crew: watcher report in ${Date.now() - t0} ms`);
      return text;
    } catch (e) {
      await setCrew({ watcher: { working: false, ok: false, err: cap(e.message, 140), at: Date.now() } }).catch(() => {});
      await log("watcher", why, "error: " + e.message, Date.now() - t0, false);
      return "المراقب معرفش يكتب التقرير دلوقتي: " + cap(e.message, 100);
    } finally { busy.watcher = false; }
  }

  // —— المصمم ——
  async function runDesigner(task) {
    task = cap(task, 1500).trim(); if (!task) return "قولي عايز تصميم لإيه.";
    if (busy.designer) return "(المصمم مشغول في تصميم تاني، ثواني ونخلص)";
    busy.designer = true; const t0 = Date.now();
    try {
      const { brain, crew } = await state();
      await setCrew({ designer: { ...(crew.designer || {}), working: true, task } });
      const ctx = await kbData(task).catch(() => "");
      const text = cap(await llm(agentSystem("designer", brain, crew), `## Task from Hayam / Kareem\n${task}\n\n## Matching excerpts from the department's files (for real project facts)\n${ctx || "(none)"}`, "sonnet"), 9000);
      await setCrew({ designer: { task, text, at: Date.now(), ms: Date.now() - t0, ok: true, working: false } });
      await log("designer", task, text, Date.now() - t0, true);
      console.log(`crew: design done in ${Date.now() - t0} ms`);
      return text;
    } catch (e) {
      await setCrew({ designer: { working: false, ok: false, err: cap(e.message, 140), at: Date.now(), task } }).catch(() => {});
      await log("designer", task, "error: " + e.message, Date.now() - t0, false);
      return "المصمم معرفش يخلّص التصميم دلوقتي: " + cap(e.message, 100);
    } finally { busy.designer = false; }
  }

  // —— الباحث: deep web research in the background; the result arrives as a new message from Hayam in the chat (text + links + voice) ——
  const SCOUT = `Task: SKILLS SCOUTING (not shopping). Search the web for NEW skills, tools and features released recently that could make this crew better: Claude Code skills / plugins / MCP servers, Claude and Gemini new features (models, voice, search, vision, memory), agent frameworks ideas, and QA/QC construction tools (inspection apps, AI defect detection, dashboards, Excel/Zoho automations).
For our crew: hayam (brain, chat + voice, reads Zoho WorkDrive files and Zoho Mail), watcher (server reports), designer (QC templates), coach (trains the crew), researcher (you).
Write in Egyptian Arabic, plain text: «🧩 سكيلز جديدة» up to 8 items, each: the name — what it does in one line — which member it helps and how — the https link — «سهل (تعليمات)» or «محتاج كود». End with «🗣️ الخلاصة» in 2 sentences. Only real things you found, with links.
Never say these skills are taught or sent to the Coach: they are PROPOSALS waiting for Kareem's approval (he gets a yes/no message right after this); only what he approves goes to the Coach.`;
  async function ownerInfo() { const a = (await db.collection("config").doc("app").get()).data() || {}; return { uid: await owner(), email: String(a.ownerEmail || "").toLowerCase() }; }
  function linksOf(text) {
    const out = [], seen = new Set();
    for (const m of String(text).matchAll(/https?:\/\/[^\s)>\]«»"']+/g)) {
      const l = m[0].replace(/[.,،؛]+$/, ""); let host = ""; try { host = new URL(l).hostname.replace(/^www\./, ""); } catch { continue; }
      if (seen.has(host)) continue; seen.add(host); out.push({ n: "🔗 " + host, l });
      if (out.length >= 8) break;
    }
    return out;
  }
  async function deliver(title, text, engineTag, to) {
    const { uid, email } = await ownerInfo(); if (!uid) return;
    await db.collection("ask").add({ uid, email, q: title, want: "claude", ...(to ? { to } : {}), status: "done", a: text, src: linksOf(text), engine: engineTag,
      crew: "researcher", at: FV.serverTimestamp(), doneAt: FV.serverTimestamp(), ms: 0 });
  }
  function startResearch(task, mode, slot) {
    task = cap(task, 1500).trim();
    if (mode !== "skills" && !task) return "قولي عايز أدوّر على إيه.";
    const urls = mode === "video" ? [...new Set((task.match(/https?:\/\/[^\s<>"'«»]+/g) || []).map(u => u.replace(/[.,،؛)]+$/, "")))].slice(0, 3) : [];
    if (mode === "video" && !urls.length) mode = "search";
    if (busy.researcher) return "الباحث لسه بيدوّر على حاجة تانية — أول ما يخلص ابعتهاله تاني.";
    busy.researcher = true;
    (async () => {
      const t0 = Date.now(), label = mode === "skills" ? "سكيلز جديدة للفريق" : mode === "video" ? "🎬 سكيلز من فيديو" + (urls.length > 1 ? "هات (" + urls.length + ")" : "") : task;
      try {
        const { brain, crew } = await state();
        await setCrew({ researcher: { ...(crew.researcher || {}), working: true, task: label, mode: mode || "search" } });
        let prompt = mode === "skills" ? SCOUT : `## Research task from Kareem (via Hayam)\n${task}\n\nToday: ${fmt(Date.now())} Cairo.`;
        if (mode === "video") {
          const notes = await Promise.all(urls.map(async u => { try { return `### ${u}\n${cap(await watch(u, task), 5000)}`; } catch (e) { return `### ${u}\n(couldn't watch it: ${cap(e.message, 80)})`; } }));
          prompt = `## Kareem sent video(s) he watched — learn from them FAST so the crew improves
Kareem's words: ${task}

## What is in the video(s) (watched for you)
${notes.join("\n\n")}

${SCOUT.replace("Task: SKILLS SCOUTING (not shopping). Search the web for NEW skills", "Task: take the IDEA and the SKILL from the video(s) above and the way they search/build it. Search the web for that skill: the newest version, official docs/repos, how to apply it, and close alternatives. Also NEW skills")}
Start with «🎬 فكرة الفيديو» (2–4 lines per video: what it shows and the skill in it), then «🧩 سكيلز جديدة», then «🗣️ الخلاصة».`;
        }
        const text = cap(await llm(agentSystem("researcher", brain, crew), prompt, "sonnet", { web: true }), 9000);
        const patch = { task: label, mode: mode || "search", text, at: Date.now(), ms: Date.now() - t0, ok: true, working: false };
        if (mode === "skills" || mode === "video") patch.skills = { text, at: Date.now(), slot: slot || (mode === "video" ? "video" + Date.now() : ""), from: mode === "video" ? urls : undefined };
        if (patch.skills && !patch.skills.from) delete patch.skills.from;
        await setCrew({ researcher: patch });
        await log("researcher", label, text, Date.now() - t0, true);
        await deliver((mode === "skills" ? "🧩 الباحث: " : mode === "video" ? "" : "🔎 الباحث: ") + label, text, "researcher", mode === "skills" || mode === "video" ? "researcher" : "");
        // from Kareem's videos → straight to the Coach (fast), who proposes them → Hayam asks Kareem before anything is taught
        if (mode === "skills" || mode === "video") proposeFromScout(text).catch(e => console.log("skills proposal failed:", e.message));
        console.log(`crew: research done in ${Date.now() - t0} ms`);
      } catch (e) {
        await setCrew({ researcher: { working: false, ok: false, err: cap(e.message, 140), at: Date.now(), task: label } }).catch(() => {});
        await log("researcher", label, "error: " + e.message, Date.now() - t0, false);
        await deliver("🔎 الباحث: " + label, "معلش، البحث ماكملش المرة دي (" + cap(e.message, 80) + "). جرّب تطلبه تاني كمان شوية.", "researcher").catch(() => {});
      } finally { busy.researcher = false; }
    })();
    if (mode === "video") return `started: the Researcher is watching ${urls.length} video(s) now, then searches the skill on the web (~3–6 min). His findings go to the Researcher's chat and straight to the Coach, who sends Kareem the skills to approve (nothing is taught without Kareem's yes). Tell Kareem that in one short line.`;
    return mode === "skills" ? "started: the Researcher is scouting new skills; his list will arrive as a new message in the chat in ~2–5 min and goes to the Coach."
      : "started: the Researcher is searching the web now (deep search ~2–5 min). His full result (offers, installments, links, reviews) will arrive as a new message in Kareem's chat and be read aloud. Tell Kareem that in one short line.";
  }

  // —— 🗂️ الذاكرة: files what Kareem says → proposes who needs it → Hayam approves → then it reaches them ——
  const HAYAM_OK = `You are «هيام» (Hayam), the manager (the brain) of the crew in the «QA-QC Monitor» app (owner Eng. Kareem). Your Memory keeper proposes how to file what Kareem said and which crew members should get each piece.
Crew: watcher (server/folder reports), designer (QC templates), researcher (web research & shopping), coach (trains the crew). You (hayam) always get everything.
Approve or fix each proposal as a manager: give each member only what helps their job (need-to-know), fix wrong routing, reject anything unclear, duplicated or that Kareem didn't really ask to keep.
Return ONLY JSON: {"decisions": [{"i": 0, "ok": true, "for": ["hayam", ...], "why": "short, Egyptian Arabic"}], "say": "Egyptian Arabic, one short line to Kareem: what was filed and who got it"}`;
  async function mirrorMems() {
    await loadMems();
    const items = mems.slice(-60).reverse().map(m => ({ id: m.id, t: cap(m.text, 220), f: m.for, s: m.status, k: m.kind || "" }));
    await setCrew({ memory: { items, count: mems.length } }).catch(() => {});
    await db.collection("config").doc("status").set({ memCount: mems.length }, { merge: true }).catch(() => {});
  }
  let lastFiled = 0;
  async function runMemory(said, by) {
    said = cap(said, 2000).trim(); if (!said) return "قولي أحفظ إيه.";
    while (busy.memory) await new Promise(r => setTimeout(r, 1000));
    busy.memory = true; const t0 = Date.now();
    try {
      const { brain, crew } = await state();
      await setCrew({ memory: { working: true, task: said } });
      const list = mems.filter(m => m.status !== "rejected").slice(-120).map(m => `${m.id} | for: ${m.for.join(",")} | ${cap(m.text, 250)}`).join("\n") || "(empty)";
      const raw = await llm(stableSystem("memory"), `## Your current context\n${agentContext("memory", brain, crew)}\n\n## Kareem said\n${said}\n\n## Existing memory (id | for | text)\n${list}`, "haiku", { warm: "memory" });
      const prop = JSON.parse((/\{[\s\S]*\}/.exec(raw) || ["{}"])[0]);
      const items = (Array.isArray(prop.items) ? prop.items : []).slice(0, 10);
      if (!items.length) { lastFiled = 0; const msg = prop.say || "مالقيتش حاجة واضحة أحفظها."; await setCrew({ memory: { working: false, text: msg, at: Date.now(), ok: true } }); return msg; }
      // Hayam approves before anything reaches anyone
      const okRaw = await llm(HAYAM_OK, `## Brain profile\n${brainText(brain)}\n\n## Kareem said\n${said}\n\n## Memory's proposals\n${items.map((x, i) => `${i}. ${x.action} ${x.id || ""} → for ${JSON.stringify(x.for || [])}: ${x.text || ""}${x.brain ? " (also brain field " + x.brain + ")" : ""}`).join("\n")}`, "haiku", { warm: "hayam-ok" });
      const ok = JSON.parse((/\{[\s\S]*\}/.exec(okRaw) || ["{}"])[0]);
      const dec = {}; for (const d of (ok.decisions || [])) dec[d.i] = d;
      const AG = ["hayam", "watcher", "designer", "researcher", "coach", "memory", "all"];
      let done = 0; const news = [];
      for (const [i, x] of items.entries()) {
        const d = dec[i] || { ok: true, for: x.for };
        const forList = [...new Set(["hayam", ...((d.for || x.for || []).filter(a => AG.includes(a)))])];
        const base = { text: cap(x.text, 600), kind: cap(x.kind, 20), for: forList, proposedFor: (x.for || []).filter(a => AG.includes(a)), why: cap(d.why, 200), by: by || "", approvedBy: "hayam", via: "هيام بلّغت الذاكرة بناءً على تعليمات كريم" };
        if (x.action === "forget" && x.id) { if (d.ok !== false) { await memCol.doc(String(x.id)).delete().catch(() => {}); done++; } continue; }
        if (d.ok === false) { await memCol.add({ ...base, status: "rejected", at: FV.serverTimestamp() }); continue; }
        if (x.action === "update" && x.id && mems.some(m => m.id === x.id)) await memCol.doc(String(x.id)).set({ ...base, status: "approved", at: FV.serverTimestamp() }, { merge: true });
        else await memCol.add({ ...base, status: "approved", at: FV.serverTimestamp() });
        if (x.brain && KEYS.includes(x.brain)) await updateBrain(x.brain, x.text, "append");
        news.push(`- ${cap(x.text, 220)}${forList.length > 1 ? " ← " + forList.filter(a => a !== "hayam").map(a => AGENTS[a] ? AGENTS[a].name : a).join("، ") : ""}`);
        done++;
      }
      lastFiled = done;
      // v50 (Kareem: «لما حاجة جديدة تتحفظ ابعتلي من نفسك»): the Memory tells him what's new — except when he was talking to her directly (her reply already says it)
      if (news.length && by !== "chat") { const { uid, email } = await ownerInfo().catch(() => ({})); if (uid) await db.collection("ask").add({ uid, email, q: "🗂️ جديد في الذاكرة", want: "claude", to: "memory", crew: "memory", quiet: true, tts: "none",
        status: "done", a: `${/^chat:|^persona|^app/.test(String(by)) ? "هيام بلّغتني أحفظ (بتعليمات كريم)" : "اتحفظ عندي (وهيام وافقت)"}:\n${news.join("\n")}`, src: [], engine: "crew-memory", at: FV.serverTimestamp(), doneAt: FV.serverTimestamp(), ms: 0 }).catch(() => {}); }
      const msg = cap(ok.say || prop.say || `اتحفظ ${done} حاجة ✓`, 400);
      await setCrew({ memory: { working: false, text: msg, task: said, at: Date.now(), ms: Date.now() - t0, ok: true } });
      await mirrorMems();
      await log("memory", said, msg, Date.now() - t0, true);
      console.log(`crew: memory filed ${done} items in ${Date.now() - t0} ms`);
      return msg;
    } catch (e) {
      await setCrew({ memory: { working: false, ok: false, err: cap(e.message, 140), at: Date.now() } }).catch(() => {});
      await log("memory", said, "error: " + e.message, Date.now() - t0, false);
      return "الذاكرة ماقدرتش تحفظ دلوقتي: " + cap(e.message, 100);
    } finally { busy.memory = false; }
  }

  // —— الكوتش ——
  async function runCoach(why) {
    if (busy.coach) return "(الكوتش لسه بيراجع…)";
    busy.coach = true; const t0 = Date.now();
    try {
      const { brain, crew } = await state();
      await setCrew({ coach: { ...(crew.coach || {}), working: true } });
      const since = admin.firestore.Timestamp.fromMillis(Date.now() - 7 * 24 * 3600e3);
      const logs = (await logCol.where("at", ">", since).orderBy("at", "desc").limit(30).get()).docs.map(d => d.data());
      const uid = await owner();
      const asks = uid ? (await db.collection("ask").where("uid", "==", uid).get()).docs.map(d => d.data())
        .filter(x => !x.probe && x.at).sort((a, b) => b.at.toMillis() - a.at.toMillis()).slice(0, 20) : [];
      const work = `## Hayam's recent answers to Kareem (newest first)
${asks.map(x => `- Q: ${cap(x.q, 200)}\n  A (${x.status}, ${x.ms ? Math.round(x.ms / 1000) + " s" : "?"}, ${x.engine || "?"}): ${cap(x.a, 400)}`).join("\n") || "(none)"}
## Crew runs (newest first)
${logs.map(l => `- ${l.agent} · ${l.ok ? "ok" : "FAILED"} · ${Math.round((l.ms || 0) / 1000)} s · task: ${cap(l.task, 150)}\n  output: ${cap(l.out, 500)}`).join("\n") || "(none)"}
## Lessons they have now
${JSON.stringify(crew.lessons || {})}
## Skills already taught (approved by Kareem)
${JSON.stringify(crew.skillsTaught || {})}
## Skills pending Kareem's answer, or rejected by him (don't propose again)
${JSON.stringify(((crew.skillsAsk || {}).items || []).map(x => x.skill))} · rejected: ${JSON.stringify((crew.skillsRejected || []).slice(-20))}
(New skills are approved by Kareem at the Researcher's step; you don't propose skills — make sure each member really uses the approved ones and coach them when they don't.)`;
      const raw = await llm(agentSystem("coach", brain, crew), work + `\n\n(Review asked: ${why})`, "sonnet");
      const m = /\{[\s\S]*\}/.exec(raw); if (!m) throw new Error("coach answer was not JSON");
      const j = JSON.parse(m[0]);
      const lessons = {};
      for (const a of ["hayam", "watcher", "designer", "researcher", "memory"]) lessons[a] = (Array.isArray(j.lessons?.[a]) ? j.lessons[a] : lessonsOf(crew, a)).map(s => cap(s, 300)).filter(Boolean).slice(0, 6);
      const text = cap(j.summary, 2500), gaps = (Array.isArray(j.gaps) ? j.gaps : []).map(s => cap(s, 300)).slice(0, 6);
      const r = await ownerDoc();
      if (r) await r.set({ crew: { lessons, coach: { text, gaps, at: Date.now(), ms: Date.now() - t0, ok: true, working: false } } }, { merge: true });
      // lessons are a full replacement list → set them exactly (merge would keep removed array items? arrays are replaced, fine)
      await log("coach", why, text + (gaps.length ? "\nGAPS: " + gaps.join(" | ") : ""), Date.now() - t0, true);
      console.log(`crew: coach review in ${Date.now() - t0} ms`);
      return text + (gaps.length ? "\n\nناقص في السيستم:\n- " + gaps.join("\n- ") : "");
    } catch (e) {
      await setCrew({ coach: { working: false, ok: false, err: cap(e.message, 140), at: Date.now() } }).catch(() => {});
      await log("coach", why, "error: " + e.message, Date.now() - t0, false);
      return "الكوتش معرفش يراجع دلوقتي: " + cap(e.message, 100);
    } finally { busy.coach = false; }
  }

  // —— 💬 direct chat: Kareem talks to any crew member from the app (ask.to = agent) and gets that member's reply.
  //    Everything he says there also goes to the Memory (filed → Hayam approves → reaches who needs it), so it stays a reference.
  const CHAT_NOTE = a => `

## Now: a DIRECT CHAT with Kareem (from the app on his phone)
Kareem is talking to you («${AGENTS[a].name}») directly, not through Hayam. Answer him yourself, in Egyptian Arabic, short and friendly, as a team member who reports to Hayam.
- If he gives you an instruction about how you should work, confirm it in one line — the Memory files it and Hayam approves it, so it stays with you next time.
- Plain text for a phone screen, no tables, no markdown headings. Never invent facts or numbers.` +
    (a === "watcher" ? `\n- You get the live system facts below. If he wants a full fresh report, add the line [[REPORT]] at the very end.` : "") +
    (a === "researcher" ? `\n- You can't browse inside this chat. If he asks you to search/buy/compare something, reply with one short line that you're starting, and add at the very end the line [[SEARCH: <the full task in his words, with every detail>]]. If he asks for new skills for the crew, add [[SKILLS]]. You also scout new skills by yourself every day at 07:00 and 19:00. When he sends video links, you watch them and turn them into skill proposals. Kareem approves or rejects each proposal himself (a ✅/❌ message); only approved skills go to the Coach to teach. Never say a skill was taught or sent to the Coach unless Kareem approved it.` : "") +
    (a === "coach" ? `\n- If he asks you to review/train the team now, add the line [[REVIEW]] at the very end. You review the crew by yourself every day at 07:00 and 19:00, right after the Researcher's skills scouting.` : "") +
    (a === "designer" ? `\n- If he asks for a design (checklist, form, ITP, template, dashboard), make it right here in full.` : "");
  async function chat(a, q, prev, opts = {}) {
    if (!AGENTS[a] || a === "hayam") throw new Error("unknown agent");
    q = cap(q, 2000).trim();
    if (a === "memory" && opts.call) { runMemory(q, "chat").then(m => opts.ref && opts.ref.update({ mem: cap(m, 300) })).catch(() => {}); return { a: "تمام، سجّلت كلامك، وهيام هتوافق على مين ياخده.", engine: "crew-memory" }; }
    if (a === "memory") return { a: await runMemory(q, "chat"), engine: "crew-memory" };
    if (a === "researcher" && /https?:\/\//.test(q) && !/(سعر|اشتري|أشتري|عرض|تقسيط|price|buy)/i.test(q)) {
      const r = startResearch(q, "video");
      return { a: /^started/.test(r) ? "🎬 استلمت يا بشمهندس — هتفرّج على الفيديو، وآخد الفكرة والسكيل وطريقة البحث عنها، وأدوّر عليها على النت. النتيجة هتنزل هنا خلال ٣–٦ دقايق، وهسلّمها للكوتش على طول، وهو هيبعتلك عن طريق هيام توافق قبل ما يعلّمها للفريق." : r, engine: "crew-researcher" };
    }
    const { brain, crew } = await state();
    let ctx = "";
    if (a === "watcher") ctx = "## Live system facts\n" + await watcherFacts().catch(() => "(couldn't read)") + (crew.watcher && crew.watcher.text ? `\n\n## Your last report (${fmt(crew.watcher.at)})\n${cap(crew.watcher.text, 2500)}` : "");
    if (a === "designer") ctx = "## Matching excerpts from the department's files\n" + (await kbData(q).catch(() => "") || "(none)");
    if (a === "researcher") ctx = (crew.researcher && crew.researcher.text ? `## Your last result (${fmt(crew.researcher.at)}: ${crew.researcher.task || ""})\n${cap(crew.researcher.text, 2500)}` : "") + (crew.researcher && crew.researcher.skills ? `\n\n## Your last skills scouting (${fmt(crew.researcher.skills.at)})\n${cap(crew.researcher.skills.text, 2000)}` : "");
    if (a === "coach") ctx = `## The lessons you gave the crew\n${JSON.stringify(crew.lessons || {})}` + (crew.coach && crew.coach.text ? `\n\n## Your last review (${fmt(crew.coach.at)})\n${cap(crew.coach.text, 2000)}\nGaps: ${(crew.coach.gaps || []).join(" | ")}` : "");
    const convo = (prev || []).map(p => `Kareem: ${cap(p.q, 400)}\nYou: ${cap(p.a, 700)}`).join("\n\n");
    const user = `Now: ${fmt(Date.now())} Cairo\n\n${ctx}\n\n` + (convo ? `## Earlier in this chat\n${convo}\n\n` : "") +
      (opts.group ? "[GROUP CHAT: Kareem wrote this to the whole crew (Hayam and the others are in the chat too); you were picked to answer the part that concerns you. Answer only your part, briefly. If he greeted everyone, greet him back yourself in ONE short line in your own character — don't speak for the others.]\n" : "") +
      (opts.call ? "[LIVE VOICE CALL: your answer will be spoken. 1–3 short natural sentences, no lists.]\n" : "") + `## Kareem says\n${q}`;
    const t0 = Date.now();
    let out = String(await llm(stableSystem(a) + CHAT_NOTE(a), `## Your current context (brain, memory, lessons, taught skills)\n${agentContext(a, brain, crew)}\n\n` + user, a === "designer" && !opts.call ? "sonnet" : "haiku", { warm: "chat-" + a + (a === "designer" && !opts.call ? "-s" : ""), onText: opts.onText }) || "").trim();
    let m;
    if ((m = /\[\[SEARCH:\s*([\s\S]*?)\]\]/.exec(out))) { startResearch(m[1], "search"); out = out.replace(m[0], "").trim() + "\n\n🔎 بدأت أدوّر — النتيجة هتوصلك هنا في رسالة جديدة خلال ٢–٥ دقايق."; }
    else if (/\[\[SKILLS\]\]/.test(out)) { startResearch("", "skills"); out = out.replace(/\[\[SKILLS\]\]/g, "").trim(); }
    if (/\[\[REPORT\]\]/.test(out)) { out = out.replace(/\[\[REPORT\]\]/g, "").trim(); out += "\n\n" + await runWatcher("Kareem asked in direct chat"); }
    if (/\[\[REVIEW\]\]/.test(out)) { out = out.replace(/\[\[REVIEW\]\]/g, "").trim(); out += "\n\n" + await runCoach("Kareem asked in direct chat"); }
    await log(a, "chat: " + q, out, Date.now() - t0, true);
    return { a: cap(out, 9000), engine: "crew-" + a };
  }
  // —— 👥 group chat (v38): Kareem talks to the whole crew at once; a quick router picks who answers ——
  const WHO = { hayam: "هيام — the manager; Kareem's answers to pending approvals (موافق / لأ on the Coach's new skills); questions about the department's files, CRM e-mails, buildings, the folder, general talk, anything unclear",
    memory: "الذاكرة — when he ONLY wants something remembered/forgotten (احفظ / افتكر / انسى) and asks nothing else",
    watcher: "المراقب — the system/server/scanner status, problems, what's broken, health of the app",
    designer: "المصمم — designing QC checklists, NCR/ITP forms, templates, dashboards",
    researcher: "الباحث — web search: buying, prices, offers, installments, reviews, new skills/tools, and video links Kareem sends to learn skills from",
    coach: "الكوتش — how the crew performs, training them, lessons, what skills are missing" };
  const NAMES = { hayam: /هيام|يا هانم/, memory: /(يا |ال)ذاكر[ةه]/, watcher: /(يا |ال)مراقب/, designer: /(يا |ال)مصمم/, researcher: /(يا |ال)باحث/, coach: /(يا |ال)?كوتش/ };
  async function route(q, prev) {
    // v54: «يا جماعة / كلكم / يا فريق» → everybody answers (one short line each), not Hayam on their behalf
    if (/(يا جماعة|يا جماعه|كلكم|يا شباب|يا فريق|يا تيم|الفريق كله|التيم كله)/.test(q)) return ["hayam", "memory", "watcher", "designer", "researcher", "coach"];
    const named = Object.keys(NAMES).filter(k => NAMES[k].test(q));
    if (/(دوّر|دور لي|دورلي|ابحث|إبحث|بحث على النت|شوفلي على النت|search)/i.test(q) && !/(ملف|الفولدر|فولدر|الداشبورد|داشبورد|إيميل|ايميل|مبنى|مباني|\bB\s?\d)/i.test(q) && !named.includes("researcher")) named.push("researcher");   // a web search, not the department's files   // called by name → no need to ask the router
    if (named.length && !/(كلكم|يا جماعة|الكل)/.test(q)) return named.slice(0, 3);
    if (String(q).replace(/^🎤\s*/, "").trim().length < 30) return ["hayam"];   // a greeting / short line → the manager answers at once, no router round
    try {
      const raw = await llm(`You route a message in a GROUP CHAT between Eng. Kareem and his AI crew. Pick who must answer.
Crew:\n${Object.entries(WHO).map(([k, v]) => `- ${k}: ${v}`).join("\n")}
Rules: if he addresses someone by name (هيام، يا مصمم، الباحث، الكوتش، المراقب، الذاكرة, «يا جماعة/كلكم» = all relevant), they answer. Otherwise pick by topic: whoever the question or the information concerns. Usually ONE; at most 3 when the message really has several parts for different members. If unsure → hayam.
Return ONLY JSON: {"to": ["designer"]}`, (prev && prev.length ? `Earlier in the group (for follow-ups):\n${prev.slice(-2).map(p => `Kareem: ${cap(p.q, 200)} → answered by: ${(p.replies || []).map(r => r.from).join(", ") || "hayam"}`).join("\n")}\n\n` : "") + `Kareem now says: ${cap(q, 1500)}`, "haiku", { warm: "router" });
      const j = JSON.parse((/\{[\s\S]*\}/.exec(raw) || ["{}"])[0]);
      const to = [...new Set((j.to || []).filter(a => WHO[a]))].slice(0, 3);
      return to.length ? to : ["hayam"];
    } catch { return ["hayam"]; }
  }

  // what Kareem said in any chat → the Memory files it (if worth keeping) → Hayam approves → it reaches who needs it
  async function fileChat(a, q) {
    const who = a === "hayam" ? "Hayam (the manager)" : a === "team" ? "the whole crew in the group chat" : `«${AGENTS[a].name}» (${a})`;
    const msg = await runMemory(`[Kareem said this to ${who} in a direct chat in the app. File only what is worth keeping as a reference (facts, instructions, preferences, rules, decisions, deadlines). Plain questions or chit-chat → no items. ${a === "team" ? "Route each piece to the member(s) it concerns." : `Anything about how ${a} should work must include "${a}" in for.`}]\n${q}`, "chat:" + a);
    return { msg, n: lastFiled };
  }

  // v55 (Kareem: «خلّي القصة كلها واقفة عند الباحث»): the Researcher's finds become proposals → Kareem says yes/no right there → approved ones are taught (the Coach no longer proposes)
  async function proposeFromScout(text) {
    const { crew } = await state();
    const known = [...Object.values(crew.skillsTaught || {}).flat().map(x => x.skill), ...(crew.skillsRejected || []), ...(((crew.skillsAsk || {}).items) || []).map(x => x.skill)];
    const raw = await llm(`You turn the Researcher's skills scouting into proposals for Kareem to approve. Crew: hayam (manager, answers Kareem from the department's files), memory, watcher (system reports), designer (QC templates), researcher (web research), coach (trains them), or "all".
Return ONLY JSON: {"items":[{"skill":"short name","for":"designer|all|…","lesson":"the instruction in English, written TO that member","why":"Egyptian Arabic, one line: what it adds for Kareem"}]}
Only ideas that can be taught by instructions (no code / new tools), max 5, skip anything in this list: ${JSON.stringify(known.slice(-60))}. [] if nothing is worth it.`, cap(text, 6000), "haiku");
    const j = JSON.parse((/\{[\s\S]*\}/.exec(raw) || ["{}"])[0]);
    const props = (Array.isArray(j.items) ? j.items : []).filter(x => x && (AGENTS[x.for] || x.for === "all") && x.lesson && x.skill).slice(0, 5)
      .map(x => ({ for: x.for, skill: cap(x.skill, 80), lesson: cap(x.lesson, 300), why: cap(x.why, 200) }));
    if (!props.length) return;
    const old = crew.skillsAsk && crew.skillsAsk.status === "waiting" ? crew.skillsAsk.items : [];
    const merged = [...old, ...props.filter(p => !old.some(o => o.skill === p.skill))].slice(0, 8);
    if (merged.length > old.length) await askSkills(merged);
  }
  // —— 🎓→👩→🧔 new skills need Kareem's EXPLICIT yes (Kareem, v39): Coach proposes → Hayam asks Kareem → his answer is recorded by the Memory → only then the skill is taught ——
  const NMA = a => (AGENTS[a] ? AGENTS[a].icon + " " + AGENTS[a].name : a);
  async function askSkills(items) {
    const id = "s" + Date.now().toString(36);
    await setCrew({ skillsAsk: { id, items, status: "waiting", at: Date.now() } });
    const { uid, email } = await ownerInfo(); if (!uid) return;
    const text = `🔎 لقيت سكيلز جديدة ممكن تفيد الفريق — ومفيش حاجة هتروح للكوتش يعلّمها غير لما توافق:\n\n` +
      items.map((x, i) => `${i + 1}) ${x.skill} — لـ ${NMA(x.for)}\n   ${x.why}`).join("\n\n") +
      `\n\n🗣️ موافق؟ قولي «موافق» على الكل، أو «موافق على ١ و٣»، أو «لأ». أو دوس الزرار تحت.`;
    await db.collection("ask").add({ uid, email, q: "🔎 الباحث مستني موافقتك: سكيلز جديدة", want: "claude", to: "researcher", status: "done", a: text, src: [], engine: "crew-skills",
      crew: "researcher", skillsId: id, tts: "none", at: FV.serverTimestamp(), doneAt: FV.serverTimestamp(), ms: 0 });
    await log("coach", "asked Kareem (via Hayam) to approve skills", text, 0, true);
    try { await globalThis.QM_PUSH_OWNER?.({ title: "🔎 الباحث مستني موافقتك", body: `${items.length} سكيل جديدة للفريق — مفيش حاجة هتتعلّم غير لما توافق` }); } catch (e) { console.log("skills push failed:", e.message); }
  }
  async function decideSkills(id, approve, words, via) {
    const { crew } = await state(); const sa = crew.skillsAsk;
    if (!sa || sa.status !== "waiting" || (id && id !== sa.id)) return "no pending skills request with that id";
    const all = sa.items.map((_, i) => i + 1);
    const yes = approve === "all" ? all : (Array.isArray(approve) ? approve.map(Number).filter(n => all.includes(n)) : []);
    const taught = { ...(crew.skillsTaught || {}) }, rej = [...(crew.skillsRejected || [])];
    sa.items.forEach((x, i) => {
      if (yes.includes(i + 1)) { const k = x.for === "all" || x.for === "team" ? "all" : x.for; taught[k] = [...(taught[k] || []).filter(y => y.skill !== x.skill), { skill: x.skill, lesson: x.lesson, at: Date.now() }].slice(-10); }
      else rej.push(x.skill);
    });
    const r = await ownerDoc(); if (!r) return "owner not known";
    await r.set({ crew: { skillsTaught: taught, skillsRejected: rej.slice(-40), skillsAsk: { ...sa, status: "decided", yes, words: cap(words, 300), via, decidedAt: Date.now() } } }, { merge: true });
    // the Memory records Kareem's explicit answer (as approved fact, for Hayam + the Coach + whoever was taught)
    const d = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
    const lines = sa.items.map((x, i) => `${x.skill} (لـ ${AGENTS[x.for] ? AGENTS[x.for].name : x.for}): ${yes.includes(i + 1) ? "وافق" : "رفض"}`).join("، ");
    await memCol.add({ text: `قرار كريم الصريح على سكيلز الكوتش (${d}): ${lines}. كلامه: «${cap(words, 200)}»`, kind: "decision",
      for: [...new Set(["hayam", "coach", ...sa.items.filter((_, i) => yes.includes(i + 1)).map(x => x.for)])], status: "approved", by: "kareem", approvedBy: "kareem", via, at: FV.serverTimestamp() });
    await mirrorMems();
    await log("coach", "Kareem decided on skills", lines, 0, true);
    return `recorded: ${yes.length} of ${sa.items.length} skills approved and taught; the Memory saved Kareem's decision.`;
  }
  // v49: Kareem's short, clear answer to a pending request («موافق» / «لأ» / «موافق على ١ و٣») is recorded at once — no Claude round, no file search
  const AR = { "٠": 0, "١": 1, "٢": 2, "٣": 3, "٤": 4, "٥": 5, "٦": 6, "٧": 7, "٨": 8, "٩": 9 };
  async function quickSkillsAnswer(q) {
    const { crew } = await state(); const sa = crew.skillsAsk; if (!sa || sa.status !== "waiting") return null;
    const t = String(q || "").replace(/^🎤\s*/, "").replace(/[.!،,؟?]+/g, " ").trim();
    if (t.length > 60) return null;
    const no = /^(لا+|لأ|لاء|مش موافق|مش عايز|ارفض|رافض|بلاش)( خالص| شكرا)?$/.test(t);
    const yesAll = /^((اه|آه|أيوه|ايوه|تمام|ماشي) )?(موافق|موافقة|اه|آه|أيوه|ايوه|تمام|ماشي|اوكي|أوكي|ok|okay|yes|علّمهم|علمهم)( (على|علي) (الكل|كله|كلهم))?( يا (هيام|كوتش))?$/i.test(t);
    const nums = (t.match(/موافق[ة]? (على|علي) (.+)$/) || [])[2]; const isAll = nums && /^(الكل|كله|كلهم)/.test(nums);
    let pick = null;
    if (nums && !isAll) { const ns = [...nums.replace(/[٠-٩]/g, c => AR[c])].join("").match(/\d+/g); if (ns && /^[\d\s و,]+$/.test(nums.replace(/[٠-٩]/g, c => AR[c]))) pick = ns.map(Number); }
    if (!no && !yesAll && !pick) return null;
    const r = await decideSkills(sa.id, yesAll ? "all" : no ? [] : pick, t, "Kareem in Hayam's chat");
    if (!/^recorded/.test(r)) return null;
    const names = sa.items.map((x, i) => ({ x, i: i + 1 }));
    const ok = yesAll ? names : no ? [] : names.filter(n => pick.includes(n.i));
    return ok.length ? `تمام يا بشمهندس، اتسجّلت موافقتك ✅ — الكوتش هيعلّم: ${ok.map(n => n.x.skill + " لـ " + (AGENTS[n.x.for] ? AGENTS[n.x.for].name : n.x.for)).join("، ")}. والذاكرة حفظت قرارك.`
      : "تمام يا بشمهندس، مفيش حاجة هتتعلّم ❌ — والذاكرة حفظت قرارك.";
  }
  // v61 (Kareem: «علامة X جنب السكيل تمسحها، كأنها ما اتعلمتش لحد»): removed skills leave every member's prompt and are never proposed again
  async function unteach(k, skill) {
    const { crew } = await state(); const T = { ...(crew.skillsTaught || {}) };
    T[k] = (T[k] || []).filter(x => x.skill !== skill);
    const r = await ownerDoc(); if (!r) return;
    await r.set({ crew: { skillsTaught: T, skillsRejected: [...(crew.skillsRejected || []), skill].slice(-40), skillsRemoved: [...(crew.skillsRemoved || []), skill].slice(-40) } }, { merge: true });
    await log("coach", "Kareem removed a taught skill", `${skill} (${k})`, 0, true);
  }
  async function seedEgy() {
    const { crew } = await state(); const all = (crew.skillsTaught || {}).all || [];
    if (all.some(x => x.skill === "العامية المصرية") || (crew.skillsRemoved || []).includes("العامية المصرية")) return;
    const r = await ownerDoc(); if (!r) return;
    await r.set({ crew: { skillsTaught: { ...(crew.skillsTaught || {}), all: [...all, { skill: "العامية المصرية", lesson: "Talk to Kareem only in pure Egyptian colloquial Arabic (Cairo), never MSA or Gulf words — follow the Language rule exactly.", at: Date.now() }] } } }, { merge: true });
    console.log("crew: Egyptian dialect skill taught to everyone");
  }
  // the rule itself lives in the Memory (once): Kareem's words, for Hayam, the Coach and the Memory
  async function seedSkillRule() {
    await loadMems();
    if (mems.some(m => m.kind === "rule" && /سكيل/.test(m.text) && /موافقة صريحة/.test(m.text))) return;
    await memCol.add({ text: "قاعدة من كريم: أي سكيل جديدة يجيبها الباحث ويسلّمها للكوتش، الكوتش ما يعلّمهاش للفريق غير بموافقة هيام، وهيام ما تردش على الكوتش (لا موافقة ولا رفض) غير لما ترجع لكريم وتاخد منه موافقة صريحة. وموافقة كريم (أو رفضه) تتسجّل في الذاكرة.",
      kind: "rule", for: ["hayam", "coach", "researcher", "memory"], status: "approved", by: "kareem", approvedBy: "kareem", at: FV.serverTimestamp() });
    await mirrorMems();
  }

  // —— brain edits by Hayam (Kareem tells her by voice/text) ——
  async function updateBrain(field, text, mode) {
    if (!KEYS.includes(field)) return "field must be one of: " + KEYS.join(", ");
    const { brain, ref } = await state(); if (!ref) return "owner not known yet";
    const old = String(brain[field] || "").trim(), t = cap(text, 1500).trim();
    const val = mode === "append" && old ? cap(old + "\n" + t, 3000) : t;
    await ref.set({ brain: { [field]: val, at: Date.now() } }, { merge: true });
    return "saved";
  }

  // —— requests from the app (crew sheet buttons): tokens/{owner}.crewReq = {agent, task, at} ——
  let reqDone = Date.now();
  async function onReq(d) {
    const r = d.get("crewReq"); if (!r || !r.at) return;
    const t = r.at.toMillis ? r.at.toMillis() : +r.at; if (t <= reqDone) return;
    if (d.id !== await owner()) return;
    reqDone = t;
    if (r.agent === "watcher") runWatcher("Kareem pressed the button");
    else if (r.agent === "coach") runCoach("Kareem pressed the button");
    else if (r.agent === "designer" && r.task) runDesigner(r.task);
    else if (r.agent === "memory" && r.task) runMemory(r.task, "app");
    else if (r.agent === "memory" && r.forget) { memCol.doc(String(r.forget)).delete().then(mirrorMems).catch(() => {}); }
    else if (r.agent === "warm" && AGENTS[r.task]) { const { brain, crew } = await state(); warmUp && warmUp("chat-" + r.task, stableSystem(r.task) + CHAT_NOTE(r.task), "haiku"); }
    else if (r.agent === "unteach" && r.k && r.skill) unteach(String(r.k), String(r.skill)).catch(e => console.log("unteach failed:", e.message));
    else if (r.agent === "skills") decideSkills(r.id, r.approve === "all" ? "all" : (r.approve || []), r.words || "", "app button");
    else if (r.agent === "researcher") startResearch(r.task || "", r.mode === "skills" ? "skills" : "search");
  }

  // —— automatic: a daily Watcher report (from 8:00 Cairo); the Coach reviews twice a day, 07:00 and 19:00 (Kareem) ——
  let autoAt = 0, mirrored = false;
  async function auto() {
    if (Date.now() - autoAt < 3 * 60000) return; autoAt = Date.now();
    try {
      if (!(await owner())) return;
      if (!mirrored) { mirrored = true; await seedSkillRule().catch(() => {}); await seedEgy().catch(() => {}); await mirrorMems(); }
      const { crew } = await state(); const day = cairoDay(), h = cairoHour();
      const slot = h >= 19 ? day + "pm" : h >= 7 ? day + "am" : null;
      // the Researcher scouts new skills twice a day, 07:00 and 19:00 Cairo (Kareem, v36; was every Saturday)
      const sk = crew.researcher && crew.researcher.skills;
      if (slot && (!sk || sk.slot !== slot) && !busy.researcher && !(crew.researcher && crew.researcher.scoutSlot === slot)) { await setCrew({ researcher: { scoutSlot: slot } }); startResearch("", "skills", slot); }
      // the Coach reviews right after the scouting of the same slot lands (or 40 min later at most), so he teaches the fresh skills
      const fresh = sk && sk.slot === slot, late = (h >= 19 ? h - 19 : h - 7) >= 0.67;
      if (slot && (!crew.coach || crew.coach.slot !== slot) && !busy.coach && (fresh || late)) { await runCoach(slot.endsWith("am") ? "morning review (07:00)" : "evening review (19:00)"); await setCrew({ coach: { slot } }); }
      if (h < 8) return;
      if (!crew.watcher || !crew.watcher.at || cairoDay(crew.watcher.at) !== day) await runWatcher("daily report");
    } catch (e) { console.log("crew auto failed:", cap(e.message, 120)); }
  }

  return { quickSkillsAnswer, decideSkills, chat, fileChat, route, prefix, runWatcher, runDesigner, runCoach, startResearch, runMemory, mirrorMems, updateBrain, onReq, auto };
}
