# QA-QC Monitor — instructions for Claude

The owner is Kareem («الحج»), `fatenbentmostafa@gmail.com`. Reply in **Egyptian Arabic**, short and friendly. He works **from his phone**, so there is no laptop: you do the whole cycle yourself (edit → test → push → verify).
**Mobile only (Kareem, Dec 18 2026):** everything about running the app, the crew and Hayam — talking to them, changing, adding, settings — must be doable from the app on his phone. Never design a step that needs a laptop/desktop; any new setting or control goes in the app. We build this **step by step** («شويه بشويه»): start small, then improve.

## What this app is
A **read-only notification app**. It watches one Zoho WorkDrive folder and everything inside it (subfolders too). Every change becomes an event: added, edited, deleted, or moved/renamed. Each event records the file name, path, who did it, the time, and the size. The event shows in the app and is pushed as a notification to everyone the admin added. Nobody can change anything from the app.

## Repo files
- `index.html`: the whole app. Single file, RTL Arabic, dark navy + amber theme. Firebase Auth + Firestore (project `qaqc-monitor`).
- `sw.js`: service worker. **Bump `const VERSION = "vNN"` on every deploy**, or phones keep the old cached copy.
- `firestore.rules`: server rules. Pushing a change publishes it automatically via `.github/workflows/firebase-rules.yml`. That needs the secret `FIREBASE_SERVICE_ACCOUNT` (role **Firebase Rules Admin**), which Kareem adds himself; never ask for or handle any key. Until the secret exists, he pastes the rules into the console by hand.
- `manifest.webmanifest`, `icon-*.png`: the PWA bits.

## Data (Firestore)
- `config/app`: `{owner, ownerEmail, emails[], folderName}`. The owner's first sign-in creates this doc. Only the admin manages `emails` (menu ☰ → the people list).
- `config/status`: `{lastRun (timestamp), ok, error}`, written by the watcher. The app shows «آخر فحص…».
- `events/{id}`: one doc per change, written **only by the watcher** (admin SDK; the rules allow nobody else to write).
  - Fields: `{type: add|edit|del|move, kind: file|folder, name, path, from (move only), sub (top-level subfolder, for the filter), by, byEmail, at (timestamp), size, link}`.
- `tokens/{uid}`: each person's phone push token (for later).
- Rules: members (the owner, or anyone in `config/app.emails`) read; nobody writes events or status from the app. Username accounts use `<name>@qaqc-monitor.firebaseapp.com`.

## Plan (step by step)
1. ✅ App UI with demo data. Rules written.
2. Push to GitHub, then GitHub Pages: `https://fatenbentmostafa-wq.github.io/qaqc-monitor/`. Kareem enables Pages himself: Settings → Pages → Deploy from branch `main` `/ (root)`.
3. **Watcher**: a scheduled GitHub Action, every 5 min (often delayed to 10–15 min).
   - It calls the Zoho WorkDrive API with secrets `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REFRESH_TOKEN`, and `WORKDRIVE_FOLDER_ID`.
   - It compares the folder with the last snapshot and writes `events`, then updates `config/status`.
   - It uses the secret `FIREBASE_DATA_SA`: a service-account key with the Cloud Datastore User role, plus Firebase Cloud Messaging for push.
   - The repo stays public so Actions minutes are free. No data or keys go in the repo.
4. **Push notifications** with the app closed: a Capacitor Android shell, the same way as `masareef/android-app` (`server.url` points to the Pages URL), plus FCM.

## Watcher (built)
- `watcher/watch.mjs`, run by `.github/workflows/watcher.yml`. It runs every 5 min, on a push to `watcher/**`, and on manual dispatch: `gh api -X POST repos/fatenbentmostafa-wq/qaqc-monitor/actions/workflows/watcher.yml/dispatches -f ref=main`.
- The folder id lives in `watcher/config.json` (`folderId`, not a secret). Zoho .com data center.
- Secrets: `FIREBASE_SERVICE_ACCOUNT` (the firebase-adminsdk key; added and verified Dec 2026), `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_GRANT_CODE`.
  - The grant code comes from the Self Client «Generate Code» tab.
  - Scope: `WorkDrive.files.READ,WorkDrive.teamfolders.READ,WorkDrive.team.READ`.
  - It lives at most 10 min. The watcher exchanges it once and keeps the refresh token in Firestore `private/zoho`; no client rule allows reading it.
- ✅ Connected Dec 16 2026. Root folder «QA-QC Monitoring Cali Coast», id `uqi2qb776201ebd324717b2f81b3003dceaf4` (same as its share-link id). The first scan saw 728 items in 113 API calls. Watch the Zoho API limits; a later optimization could skip subtrees whose folders didn't change.
- **Live loop + «🔄 حدّث دلوقتي»**:
  - Each run stays alive `LOOP_MIN`=20 min and scans every `SCAN_EVERY`=5 min. It also listens to `tokens` where `refreshAt` > its start time, and scans within seconds when someone presses 🔄 (the app writes `tokens/{uid}.refreshAt`).
  - `config/status.liveUntil` tells the app whether a run is alive.
  - The next run queues behind (concurrency group `watcher`); the job timeout is 30 min.
- **Always on + 10-second refresh (v24, Kareem: «🔄 must take 10 s max»)**: each run lives `LOOP_MIN`=115 min (job timeout 125) and its first step queues the next run (`gh workflow run`, `permissions: actions: write`; GITHUB_TOKEN may dispatch), so a run is almost always alive (only ~40 s of setup between runs). `listTree` lists 8 folders in parallel (~2 s instead of ~12 s); `scanOnce` writes `config/status` right after the events, before push/backfill/KB/CRM; the loop polls every 1 s. To deploy new watcher code: push, then cancel the in-progress run (a dispatched run keeps the commit it was queued with).
- **🔊 Spoken answers (v24)**: each answer has «🔊 اسمع الرد». The app writes its own `tokens/{uid}.ttsId/ttsAt` (no rules change); the watcher's listener calls `KB.speak(askDoc)`: Gemini TTS (models with `tts` in the name, voice «Charon», Egyptian prompt) → PCM → ffmpeg (bundled `ffmpeg-static`; trims the last 0.12 s + 0.25 s fade-out + trailing silence, because the model leaves a crackle at the end) mp3 40k; the TTS prompt is the answer text only (an instruction there gets read aloud) → `ask.say` (base64, `sayMime`), `ask.tts` = working|done|fail. If it fails, the app falls back to the device's `speechSynthesis` (ar-EG). The chat header 🔊/🔇 toggle (`LS qm-voice`, on by default) speaks every new answer automatically; questions asked with 🎤 are always answered by voice. Chat bar order (v23): send on the right, mic on the left.
- **Hayam (v30)**: the assistant's persona is «هيام» (30, from Imbaba, «خريجة شوارع» — Kareem's joke), set in `LEAD` and `SYSTEM`; she speaks in feminine forms. TTS voice «Sulafat» (female, warm; override with env `QA_VOICE`). Chat title «✳ هيام»; the ready-made suggestion buttons were removed (Kareem). The app hides asks with `probe:true`, but tests on his account need his permission first (see Hard rules).
- **Speed (v29)**: one Claude Code process stays warm (`warmStart()`, `--input-format stream-json`; each question is one user message, the answer is the next `result` line). Restarted after `WARM_MAX`=12 questions, 40 min idle, token change or any error; `KB.warmUp()` runs at boot and every minute. The voice is split by `sayChunks()` into ≤3 parts (first ≤160 chars) made in parallel → `ask.say0/say1/say2` + `sayCount`; the app plays them in order (`sayParts`, `sayPlay(x,i)`, waits for a part still coming via `sayNext`).
- **Quick replies + «ثانية يا بشمهندس» (v31)**: the warm session is told to answer chit-chat/general questions at once without tools. When Claude's stream shows its first `tool_use` (a files question), `w.onTool` writes `ask.interim`=«ثانية يا بشمهندس، هشوف وأرجعلك 👀» + `interimSay` (an mp3 of that phrase made once at boot by `interimVoice()` and kept in memory); the app shows it as the answer bubble with «بدوّر في الملفات…» and plays the clip at once (`interimPlayed`).
- **📞 Live call (v32)**: chat header 📞 (`#chatCall`) opens `#call` (full screen). `startCall()` keeps one mic stream (echo cancel) + WebAudio analyser; `callListen()` records with a simple voice-activity check (first 0.6 s = room noise, then threshold; 1.3 s of quiet after speech → `callSend()`, 40 s max, 20 s silence → restart). It sends an `ask` with `audio` + `call:true` (transcribed by the watcher as usual); the watcher tells Claude it's a live call (1–3 short spoken sentences, no «المصدر»). `callTick()` (every 300 ms) shows the text, waits for her voice parts to finish, then listens again. «✋ قاطعها» stops her and listens; red button / back ends the call. Mic blocked → `micHelp()`.
- **🧠 Brain + crew (v33, Kareem: «عقل وتحته ايجنتس»)**: `watcher/crew.mjs` (wired in `kb.mjs` as `crew`, exported `KB.crew`).
  - Hayam = the brain/manager. `LEAD` has a «How you lead» playbook (understand → brief the right member fully → check output → report who did what → coach when weak → keep memory right).
  - Hayam = the brain/manager. Her profile database lives in the owner's own `tokens/{owner}.brain` `{hayam,kareem,work,projects,rules,at}` (own-doc rules, no rules change): edited in ☰ → «🧠 العقل والفريق» or by her tool `update_brain`. `crew.prefix()` puts it, the Coach's lessons for her, and the latest Watcher report at the top of every message.
  - Crew (all read-only, each = one LLM call with its own role + the Coach's lessons; `crewLLM`: owner's subscription via one-shot `claude -p --output-format json` (`cliOnce`, watcher haiku / designer+coach sonnet, override `QA_CREW_MODEL`) → API key → Gemini):
    - 👁️ المراقب `runWatcher`: facts from `config/status`, last-24h `events`, `crm` not in dashboard, `ask` errors/slowness → report «اللي حصل / مشاكل / نطوّر ونظبط إزاي». Auto daily from 08:00 Cairo.
    - 📐 المصمم `runDesigner(task)`: QC checklists, ITPs, NCR forms, templates, dashboards, with file excerpts for real facts.
    - 🎓 الكوتش `runCoach`: reviews Hayam's last 20 answers + `crewlog` (7 days) and returns JSON → replaces `crew.lessons.{hayam,watcher,designer,researcher,memory}` (≤6 each) + `gaps`. Auto twice a day, 07:00 and 19:00 Cairo (Kareem, v35; `crew.coach.slot` = day+am|pm).
    - 🗂️ الذاكرة `runMemory(said, by)` (v35, Kareem: «كل الميموري عندها، ومبتوصّلش معلومة لحد غير بعد ما ترجع لهيام»): LLM files Kareem's words as add/update/forget items with `for:[agents]` (+ optional `brain` field) → a second LLM call as Hayam (`HAYAM_OK`) approves/fixes the routing → written to `memory/{id}` `{text,kind,for,proposedFor,status:approved|rejected,why,by,approvedBy}`; approved items with `for` reach that agent's system prompt (`memFor`). Old items without `for` = Hayam only. Hayam's `save_memory` tool now calls it (~10–20 s). Mirror for the app: `crew.memory.items` (last 60) via `mirrorMems()`; app «انسى» → `crewReq {agent:"memory", forget:id}`.
    - 🔎 الباحث `startResearch(task, mode)` (v34): deep web research — shopping in Egypt (prices, offers, installments, sellers, reviews) or `mode:"skills"` scouting new skills/tools for the crew (auto twice a day, 07:00 and 19:00 Cairo — Kareem v36, was Saturdays; `researcher.skills.slot` / `scoutSlot` = day+am|pm; the Coach's review of the same slot waits for the scouting to land, max 40 min, then teaches it; scouting results go to the Researcher's chat (`ask.to:"researcher"`), not Hayam's. The Coach reads it and turns ideas into lessons or `gaps`). Runs in the BACKGROUND (`cliOnce(..., web)`: sonnet, `--allowedTools WebSearch,WebFetch`, 40 turns, 8 min; fallback Gemini + `google_search` grounding `geminiSearch`). The result is delivered as a new `ask` doc for the owner (`crew:"researcher"`, `engine:"researcher"`, `src` = up to 8 links) → shows in the chat (links tappable via `linkify`) and is spoken: `speak()` reads only the «🗣️ الخلاصة» part.
  - **💬 Direct chat with every member (v36, Kareem: «كل الايجنتس يبقى ليهم طريقة تواصل معايا»)**: the chat has a tab row (`#chatTo`, owner only, `TALK`, `setTalk`, `chatTo`) هيام / الذاكرة / المراقب / المصمم / الباحث / الكوتش; ☰ crew cards have «💬 كلّمه» (`data-talk`). The app writes `ask.to` (absent = Hayam; works for 🎤 and 📞 too). `answerOne` → `crew.chat(to, q, prev)` (owner only; history = last 4 asks with the same `to`): the member's role + memory + lessons + `CHAT_NOTE` + its context (watcher = live facts, designer = file excerpts, researcher/coach = last outputs). Action tags in the reply: `[[SEARCH: …]]`/`[[SKILLS]]` (researcher starts the background search), `[[REPORT]]` (fresh watcher report), `[[REVIEW]]` (coach review). Engine tag `crew-<agent>`. Talking to الذاكرة = `runMemory` directly.
  - **👥 Group chat (v38, Kareem: «شات جماعي لما احب اكلمهم كلهم على بعض» — the 1:1 chats stay)**: tab «👥 الجروب» (`to:"team"`). `crew.route(q, prev)` (one haiku call, `WHO`) picks 1–3 members: named ones first, else by topic, else hayam → `ask.route`. They answer in parallel (hayam via `leadAnswer` with a group note; others via `crew.chat(..., {group:true})`), each written as it lands to `ask.replies=[{from,a}]` (in route order); final `a` = the replies joined with names (for TTS), engine `crew-team`. The app shows one bubble per member with its name, «… بيكتب» for those still working. Memory filing as usual (`fileChat("team")`), skipped when الذاكرة itself was routed.
  - **🎓 New skills need Kareem's explicit yes (v39, Kareem)**: the Coach's JSON has `skills:[{for,skill,lesson,why}]` (ideas from the Researcher's scouting) — they are NEVER put in `lessons`. `askSkills()` → `crew.skillsAsk={id,items,status:"waiting"}` + a message in Hayam's chat (`ask.skillsId`, engine `crew-skills`) with ✅/❌ buttons (`skBtns`, `crewReq {agent:"skills",id,approve:"all"|[],words}`). Hayam sees «WAITING FOR KAREEM» in `prefix()` and may only call her tool `skills_decision {id, approve, kareem_words}` after Kareem's explicit answer. `decideSkills()` → approved ones go to `crew.skillsTaught.{agent}` (≤10, shown in that agent's system prompt), the rest to `skillsRejected`; the Memory gets a `kind:"decision"` item with his words. The rule itself is seeded once in `memory` (`seedSkillRule`, kind rule, for hayam/coach/researcher/memory). A new proposal waits while one is still pending.
  - **Everything Kareem says goes to the Memory**: after every owner message (Hayam's chat too) `crew.fileChat(to, q)` runs `runMemory` in the background with a note «said to X in a direct chat; file only what's worth keeping; instructions for X → for includes X» → Hayam approves as usual. When something was filed, the ask gets `mem` (shown as a small «🗂️ …» line).
  - Hayam's tools: `ask_designer`, `watcher_report {fresh}`, `ask_researcher {task, mode}`, `coach_review`, `update_brain`.
  - State: `tokens/{owner}.crew = {watcher,designer,coach:{text,at,ms,ok,working,err,task,gaps}, lessons}`; log `crewlog/{id}` (admin only). App buttons write `tokens/{owner}.crewReq={agent,task,at}` → watcher listener `crew.onReq` (owner only).
- **Top connection row (v26)**: `#health` chips النت / السيرفر / Zoho / Claude / Gemini (`renderHealth()`, tap → toast). The watcher writes `config/status.health={zoho,claude,gemini,at}` after each scan's background extras (`KB.health()`: Gemini = model list answers; Claude = key saved and no `aiClaudeError`). Questions from non-owners throw `not-owner` → Gemini without touching `aiEngine`/the «Claude down» note.
- **Self-update (v26)**: `APP_VER` (top of the script) must equal `sw.js` VERSION, and `NEWS[APP_VER]` lists what's new. `checkUpdate()` (every 45 s + on resume) reads `sw.js`; on a new version it shows the «بنحدّث البرنامج…» cover (`#updCover`) and reloads by itself, then the 🔔 badge +1 opens «📲 البرنامج اتحدث» (`showNews`). Bump all three with `/home/claude/work/bump.sh vNN`.
- **APK**: `android-app/` (Capacitor, appId `Com.kareem.qaqcmonitor` — capital C to match the Firebase Android app).
  - Built by `.github/workflows/android.yml` and published to the release tag `app`: https://github.com/fatenbentmostafa-wq/qaqc-monitor/releases/download/app/qaqc-monitor.apk
  - The signing key is made once by `android-app/scripts/keystore.mjs` and kept in Firestore `private/keystore` (alias `qaqc`).
  - SHA-1 `71:03:3F:D0:A5:5F:89:D7:B1:9F:EB:BB:FD:44:59:CE:8C:50:49:16` must be in the Firebase Android app for Google sign-in.
  - Push uses `@capacitor-firebase/messaging`; the token is saved in `tokens/{uid}`, and the watcher's `notify()` sends via FCM.
- **🤖 Assistant (Q&A only)**: `watcher/kb.mjs`.
  - `syncKB` downloads new/changed xlsx/csv/pdf/docx/pptx/txt files (pptx since v37: `pptxText()` reads the zip with `XLSX.CFB`, per slide: paragraphs, tables as «a | b» rows, notes via the slide's rels; old binary .doc/.ppt are not read) (`KB_PER_SCAN`=40 per scan, newest first) and keeps their text in `kb/{fileId}`. What's already indexed is tracked in `private/kbmeta`; progress shows in `config/status.kbTotal/kbLeft`.
  - The app writes `ask/{id}` = `{uid,email,q,status:"new",at}`. The watcher listens to `status=="new"` and answers with **Google Gemini, free tier** (secret `GEMINI_API_KEY` from aistudio.google.com, added by Kareem; the newest `gemini-X-flash` is picked from the live model list, overridable with `GEMINI_MODEL`). Free-tier content may be used by Google to improve its products (Kareem was told). If he ever adds `ANTHROPIC_API_KEY` and no Gemini key, it uses Claude (`QA_MODEL`).
  - **v18 — Claude leads (Kareem's final choice)**:
    - One header icon ✳ opens the Claude chat. `leadAnswer()` runs a Claude tool-use loop (≤6 steps, `claude-haiku-5-5`) with the tools `search_files` (18k chars), `read_file {name, part}` (v37: one WHOLE indexed file, newest match, 50k-char parts — Kareem: the Coach found answers wrong from excerpts / no PowerPoint), `ask_gemini` (Gemini reads ~120k chars and answers Claude's sub-question; Claude checks it), `recent_activity`, `crm_list`, `save_memory`, and `forget_memory`.
    - **Memory** lives in Firestore `memory/{id}` `{text,by,at}` and is written only by the watcher; it is shown to Claude in every system prompt, and the count is in `config/status.memCount`.
    - When Claude has no key, no credits, or errors, Gemini answers with the note «ℹ️ Claude مش متاح دلوقتي…». Verified Dec 16 (no key yet → Gemini fallback OK).
    - Answer tags: ✳ Claude / ✳ Claude · استعان بـ ✦ Gemini / ✦ Gemini.
  - **v19 — subscription mode (Kareem has Pro, so no API credits)**:
    - The owner runs `claude setup-token` once on a PC (a one-year `sk-ant-oat…` token) and pastes it in ☰ «✳ توكن / مفتاح Claude». It is saved in `tokens/{owner}.ai.claudeKey`.
    - When the key starts with `sk-ant-oat`, `leadAnswerSub()` runs **Claude Code headless** (`claude -p --output-format stream-json --verbose --model haiku` since v28 for speed — Sonnet took ~8 s; override with env `QA_SUB_MODEL`, with `CLAUDE_CODE_OAUTH_TOKEN`). This draws from his plan's limits.
    - Our tools reach it through `watcher/mcp-proxy.mjs`, a stdio MCP server that forwards `tools/call` to the watcher's local HTTP endpoint (`toolPort()` → `runTool`). Built-in tools are disallowed; only `mcp__qa__*` are allowed.
    - The workflow installs the CLI (`curl … install.sh`). If it fails, Gemini still answers.
    - Tag: «✳ Claude (اشتراكك)». `config/status.aiEngine` is `claude-sub`; `aiLast` = {ms, turns}.
    - Personal use only (Kareem was told not to share it with the whole team).
    - Only the owner's questions use it (`ownerUid` check); everyone else gets Gemini. Verified Dec 16 2026: a test question was answered by `claude-sub` in about 2.4 s.
    - **Usage (v21)**: the CLI runs with `--output-format stream-json --verbose`, and its `rate_limit_event` (`unifiedWindows.five_hour` / `seven_day` utilization + resetsAt) is saved by `saveUsage()` to the owner's own `tokens/{owner}.aiUsage` `{h5,h5Reset,d7,d7Reset,status,at,day,today}`. «🔄 حدّث الاستهلاك» sets `tokens.usageReq` → `KB.refreshUsage()` (one tiny haiku call). `/api/oauth/usage` and `/profile` refuse setup-token tokens (scope `user:profile` missing), so we don't use them. The ☰ card is `usageHTML()` (`#aiUse`). Since v27 the main loop refreshes usage by itself every 10 min (the numbers are Anthropic's own rate-limit report, not a guess). The account line shows `ai.acct` (editable ✏️, default = the app email): the setup-token token can't read the Claude account's email (`claude auth status` and the init event carry no account info).
  - (v17, replaced) **Two separate assistants**:
    - Two header icons: ✳ orange = Claude, ✦ blue = Gemini (`data-ai`, `openChat(engine)`). Each has its own conversation (`ask.want` = claude|gemini, `pickAsks()`), colour, and history used for follow-ups.
    - The watcher answers `want:"claude"` with Claude only; with no key or no credits it says «جرّب أيقونة Gemini». `want:"gemini"` gets Gemini only.
    - Old asks without `want` count as Gemini and still use Claude→Gemini fallback.
  - (Legacy fallback) **Claude first, Gemini fallback**:
    - The owner pastes a Claude API key in menu ☰ «🤖 مخ المساعد: Claude». It is stored in his own `tokens/{owner}.ai={claudeKey,on}`, readable only by him.
    - `askClaude()` tries `claude-haiku-5-5` with it first. On any failure (no credits, plan stopped…) it falls back to free Gemini automatically.
    - `config/status.aiEngine`/`aiClaudeError` show in the menu, and each answer shows 🟠 Claude / 🔵 Gemini (`ask.engine`).
    - Kareem's plan: API credits come with Max/Ultra/Team (link a Console org); Pro does NOT include API.
  - Gemini free quotas are per model: on any failure (429 quota, 5xx) the next model in the live list is tried, and the **fastest models (flash-lite) are tried first**: about 5–12 s per answer. «Low» thinking keeps it fast. The prompt is ~30k chars of file text plus the recent activity plus Luqman's CRM/Handover list (`crmSummary`).
  - Questions are answered **the moment they arrive** (the `ask` listener calls `answerNow()`), in parallel with folder scans, not after them.
  - Retrieval is keyword-scored chunks (Arabic normalized) plus recent activity plus a newest-files catalog, along with the user's last 3 Q&As.
  - Answers go to `{status:"done", a, src:[{n,l}]}`.
  - **🎤 Voice**:
    - In a browser with SpeechRecognition (Chrome, not the APK), speech is dictated into the box (ar-EG) and sent when it ends.
    - Otherwise (the APK), MediaRecorder (≤90 s, ≤650 KB) is stored as base64 `audio`+`mime` on the `ask` doc. The watcher's `transcribe()` turns it into text with Gemini, sets `q` = «🎤 …» and deletes `audio`.
    - The APK needs the `RECORD_AUDIO` permission (in `patch-android.js`).
  - Rules: each person creates, reads and deletes only their own `ask` docs.
- **📧 CRM units** (`watcher/crm.mjs`, called every scan):
  - It reads Zoho Mail (`https://mail.zoho.com/api`; scopes `ZohoMail.accounts.READ,ZohoMail.messages.READ` added to the same Self Client grant) and searches for subject «Units Submitted to CRM». Subjects live in `SUBJECTS`. **Handover** comes in the same thread: a building line with «Ready for handover» (on the line, the next 2 lines, or the whole mail if it never says inspection) becomes `kind:"ho"`; «Ready for inspection» becomes `kind:"crm"`. The ho check uses the dashboard column «Ready for Handover Email Date» or a stage mentioning handover. Doc id is `{msgId}_{B448}_{kind}`; `private/crm.v`=3 (lenient parser: Bldg/B-448/tables, H.O, sections). A version bump rebuilds the list once, without push notifications.
  - **Only mails from `luqman.mohamed@medicon.co`** (`SENDERS`) with the tracked subject count. `parse()` looks ONLY at the block «Zone: 1C-2 / Building : B 255 Ready for Handing Over. / Total units : 5»: a building line must start with Building/Bldg; the kind comes from that line (Handing Over → ho, inspection → crm), otherwise from the mail's intro. Every reply quotes the whole thread, so `segments()` splits each mail at «From: … <mail> / Date: …» and «---- On <date> … <mail> wrote ----». Each quoted message keeps its own sender and date, which gives the full history back to the thread start (Nov 11). Doc id is `s{minute}_{B448}_{kind}`, so the same quoted message seen in many replies is stored once. Lines like «: B 256 …» continue the building line above. «177 & 178 … 2 units» → `groupUnits`/`group`. `private/crm.v`=6.
  - App CRM tab: «📨 بترتيب الإيميلات» (default) shows one card per Luqman mail, numbered #1 = first sent, newest on top, with its buildings and ✅/⚠️. «🏢 بالمباني» shows one card per building+kind. `crmAll` holds the raw docs and `crm` the deduped ones.
  - Each building becomes a `crm/{msgId}_{B448}` doc `{building, zone, units, from, at, resent, dash: ok|missing|old|none, dashNote, dashStage, dashCrmDate, dashFile, dashLink}`.
  - `dash` comes from the newest `QA-QC_Dashboard_*.xlsx`, sheet «QC Summary» (columns QC Stage, QC Email to CRM Date). Entries that aren't ok are re-checked every scan. **ok = the dashboard shows the building as sent** (stage mentions CRM/Handover/Ready, or a CRM date exists). Kareem said the date doesn't have to match the e-mail.
  - **WhatsApp**: each new Luqman e-mail (not during a rebuild) also sends one WhatsApp to Kareem via **CallMeBot** (free, personal use, only to his own number). **No GitHub step** (Kareem asked): each person enters their phone and CallMeBot APIKEY in the app menu ☰ «📲 إشعارات واتساب». They are stored in their own `tokens/{uid}.wa={phone,key,on}` (own-doc rules, no rules change). «احفظ وابعت رسالة تجربة» sets `waTest`, and the watcher's tokens listener sends a test and writes `waTestResult` ok|fail. `waTargets()` sends to every allowed member with `wa.on`. Logout keeps `wa` and only removes the push `token`. (The env secrets `WHATSAPP_PHONE`/`CALLMEBOT_APIKEY` still work as a fallback.) `waText()` lists the buildings per kind with ✅/⚠️ and ends with «محتاجين نحدّث الداشبورد» when one isn't in the dashboard. It does nothing without the secrets.
  - **Folder changes also go to WhatsApp** (Kareem chose «every movement»): `waFolder(ev)` in watch.mjs sends one message per scan with up to 12 changes (at most 3 messages, then «و X حركة كمان»), each stating the kind clearly, old→new name, from/to folder, who, and the time.
  - It sends a push notification for new entries. Already-processed message ids are kept in `private/crm.done`.
  - In the app, the «📧 وحدات الـ CRM» tab (`#views`, `setView`, `renderCRM`) shows a badge with the count not yet in the dashboard. Rules: members read `crm`.
- Snapshot: `private/snap` + `private/snap_N` chunks. The first run only saves the snapshot.
- Diff → events:
  - a new id → `add` (`created_by`)
  - a name change → `rename` (`oldName`)
  - a parent change → `move` (`from` = old folder path)
  - a size change, or a modified-time change without a rename or move → `edit` (`oldSize`)
  - Kareem wants each kind stated clearly (اتغيّر اسمه / اتنقل لمكان تاني / اتعدّل محتواه), and one file can get several events. Old `move` events whose `from` = path + « / oldName» are shown as rename (`fixOld`).
  - a missing id → `del` (who is unknown from a listing)
- Writes `config/status` and `config/app.folderName`. Until it is set up, it exits 0 (no failure emails).
- Rules publishing: the adminsdk key gets 403 on firebaserules. Kareem must add the IAM role «Firebase Rules Admin» to the `firebase-adminsdk` account; until then he pastes the rules by hand.
- **Keep alive**: `.github/workflows/keepalive.yml` runs on the 1st of each month. It re-enables `watcher.yml` and commits `.github/keepalive.txt`, so GitHub's 60-day inactivity rule never switches the schedule off.
- **Repo and logs are PUBLIC**: never print file contents or names from Kareem's data in Actions logs. For one-off data checks, use an encrypted probe: encrypt the output to a local RSA public key (AES-GCM + RSA-OAEP), commit only the public key, and decrypt locally. GitHub masks `{`/`}` at the ends of the printed JSON as `***`.
- A new `ZOHO_GRANT_CODE` (one that differs from `private/zoho.grantUsed`) always replaces the stored refresh token. Use this to add scopes such as Zoho Mail.
- Dashboard layout (`Dashboard and Summary/<date>/QA-QC_Dashboard_DD-MM-YYYY.xlsx`):
  - Sheet «QC Summary» has one row per building: Zone, Building (B177), Units, Contractor, Progress, QC Inspection Date, QC Stage, QC Email to CRM Date, CRM Snag Date, Ready for Handover Email Date, Units Handed Over…
  - «Nouby» has unit codes like CC-VC-177/1 with status and HO date; «HO Schedule» has client handovers; «QC Monitoring» has the Milestone 2 CRM stages.
- Logs: `gh api repos/fatenbentmostafa-wq/qaqc-monitor/actions/jobs/<job id>/logs` (never print secrets).

- **Back button**: opening a sheet (`showSheet`), the chat or the CRM tab pushes a history step (`pushLayer`). The phone/browser «back» fires `popstate` → `hideTop()`, which closes the sheet, then the chat, then the CRM tab. UI close buttons use `closeLayer()`, which calls `history.back()`.

## How to deploy
- Commit and push to `main` with `git -c push.negotiate=true push origin HEAD:main`. End commit messages with the attribution lines the session gives you.
- Verify with `gh api repos/fatenbentmostafa-wq/qaqc-monitor/commits/<sha>/check-runs`.

## How to test
- Serve the folder with `python3 -m http.server`.
- Open it with Playwright at 390px wide.
- Set `window.QM_DEMO = [events…]` (an init script) to get demo mode without Firebase.
- For UI changes, show Kareem a real screenshot.

## Hard rules
- Never type passwords, keys or tokens, and never create accounts or projects for him. He does that himself; you only tell him the secret name and the role it needs.
- Don't control his computer.
- **No tests on his account without his permission** (Kareem, Dec 16 2026): never write test questions, refreshes or any other probe into his Firestore data (`ask`, `tokens`, …) unless he says yes first — even hidden ones (`probe:true`). Ask him, and say what the test will do.
