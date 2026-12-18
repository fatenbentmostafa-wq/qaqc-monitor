// 👩 Hayam's profile database + 🖼️ the app icon — both set by Kareem from the app on his phone (v42).
// - Profile: tokens/{owner}.persona = {name, photo (small jpeg data URL), age, from, look, personality, voice, details, at}.
//   On save the watcher: describes the photo with Gemini (lookAuto), writes the profile into the brain (brain.hayam) and hands it to the Memory.
// - Icon: tokens/{owner}.iconReq = {png (512px data URL), at}. The watcher makes every size with ffmpeg, commits them to the repo
//   (GitHub API, the run's GITHUB_TOKEN) and starts the APK build. Status in tokens/{owner}.iconStatus. Never prints keys or contents.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const FFMPEG = (() => { try { return require("ffmpeg-static") || "ffmpeg"; } catch { return "ffmpeg"; } })();
const REPO = process.env.GITHUB_REPOSITORY || "fatenbentmostafa-wq/qaqc-monitor";
const cap = (s, n) => String(s || "").slice(0, n);

function ff(args) {
  return new Promise((res, rej) => { const p = spawn(FFMPEG, ["-y", "-loglevel", "error", ...args]); let e = ""; p.stderr.on("data", d => e += d); p.on("close", c => c === 0 ? res() : rej(new Error("ffmpeg " + c + " " + e.slice(0, 100)))); });
}
async function gh(path, opts = {}) {
  const tok = process.env.GH_TOKEN || process.env.GITHUB_TOKEN; if (!tok) throw new Error("no GitHub token in this run");
  const r = await fetch("https://api.github.com/repos/" + REPO + path, { ...opts, headers: { authorization: "Bearer " + tok, accept: "application/vnd.github+json", "content-type": "application/json", ...(opts.headers || {}) } });
  const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("GitHub " + r.status + " " + cap(j.message, 80));
  return j;
}

export function makePersona({ db, admin, gemini, crew }) {
  const FV = admin.firestore.FieldValue;
  let busy = false;

  async function describe(photo) {
    const m = /^data:(image\/\w+);base64,(.+)$/.exec(photo || ""); if (!m) return "";
    try {
      return cap(await gemini([{ inlineData: { mimeType: m[1], data: m[2] } }, { text: "دي صورة «هيام»، المساعدة الافتراضية لكريم. اوصف شكلها في سطرين بالمصري: الشعر، اللبس، الملامح العامة، الإحساس اللي بتديه (من غير تخمين سن أو أصل). من غير مقدمات." }]), 400).trim();
    } catch (e) { console.log("persona: describe failed:", cap(e.message, 100)); return ""; }
  }
  const textOf = p => [
    `الاسم: ${p.name || "هيام"}`, p.age && `السن: ${p.age}`, p.from && `منين: ${p.from}`,
    (p.look || p.lookAuto) && `شكلها: ${[p.look, p.lookAuto && "(من صورتها) " + p.lookAuto].filter(Boolean).join(" — ")}`,
    p.personality && `شخصيتها وطريقة كلامها: ${p.personality}`, p.details && `تفاصيل تانية: ${p.details}`
  ].filter(Boolean).join("\n");

  async function onPersona(ref, d) {
    if (busy) return; busy = true;
    try {
      const p = { ...(d.get("persona") || {}) };
      await ref.set({ persona: { status: "working" } }, { merge: true });
      const hash = String(p.photo || "").length + ":" + String(p.photo || "").slice(-40);
      if (p.photo && p.photoHash !== hash) { p.lookAuto = await describe(p.photo); p.photoHash = hash; }
      const text = textOf(p);
      await crew.updateBrain("hayam", text, "replace");   // the brain's «who is Hayam» = her profile
      const mem = await crew.runMemory("[Kareem filled Hayam's PROFILE DATABASE in the app (her name, photo, look, personality, details). File it as kind=profile for hayam (and all crew members who should know who their manager is); UPDATE the old profile items instead of adding duplicates.]\nبروفايل هيام:\n" + text, "persona");
      await ref.set({ persona: { lookAuto: p.lookAuto || "", photoHash: p.photoHash || "", status: "done", savedAt: Date.now(), mem: cap(mem, 300) } }, { merge: true });
      console.log("persona: saved");
    } catch (e) {
      console.log("persona failed:", cap(e.message, 120));
      await ref.set({ persona: { status: "fail", err: cap(e.message, 120) } }, { merge: true }).catch(() => {});
    } finally { busy = false; }
  }

  async function onIcon(ref, d) {
    const req = d.get("iconReq") || {}; const m = /^data:image\/\w+;base64,(.+)$/.exec(req.png || "");
    if (!m) return;
    const st = s => ref.set({ iconStatus: { ...s, at: Date.now() } }, { merge: true }).catch(() => {});
    try {
      await st({ step: "working" });
      const dir = mkdtempSync(join(tmpdir(), "icon-")), src = join(dir, "src.png");
      writeFileSync(src, Buffer.from(m[1], "base64"));
      const out = {
        "icon-512.png": ["-vf", "scale=512:512:flags=lanczos"],
        "icon-192.png": ["-vf", "scale=192:192:flags=lanczos"],
        "android-app/assets/icon-only.png": ["-vf", "scale=1024:1024:flags=lanczos"],
        // adaptive icon: the picture inside the safe zone (≈66%) on a transparent square; the background is the picture blurred big
        "android-app/assets/icon-foreground.png": ["-vf", "scale=680:680:flags=lanczos,format=rgba,pad=1024:1024:172:172:color=0x00000000"],
        "android-app/assets/icon-background.png": ["-vf", "scale=1024:1024:flags=lanczos,boxblur=40:5"]
      };
      const files = {};
      for (const [name, vf] of Object.entries(out)) { const f = join(dir, name.replace(/\//g, "_")); await ff(["-i", src, ...vf, "-frames:v", "1", f]); files[name] = readFileSync(f).toString("base64"); }
      // one commit with all the icons
      const ref0 = await gh("/git/ref/heads/main"), base = await gh("/git/commits/" + ref0.object.sha);
      const tree = await gh("/git/trees", { method: "POST", body: JSON.stringify({ base_tree: base.tree.sha,
        tree: await Promise.all(Object.entries(files).map(async ([path, b64]) => ({ path, mode: "100644", type: "blob", sha: (await gh("/git/blobs", { method: "POST", body: JSON.stringify({ content: b64, encoding: "base64" }) })).sha }))) }) });
      const commit = await gh("/git/commits", { method: "POST", body: JSON.stringify({ message: "🖼️ new app icon (set by Kareem from the app)", tree: tree.sha, parents: [ref0.object.sha] }) });
      await gh("/git/refs/heads/main", { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
      await gh("/actions/workflows/android.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });
      await st({ step: "building", sha: commit.sha.slice(0, 7) });
      console.log("icon: committed + APK build started");
    } catch (e) {
      console.log("icon failed:", cap(e.message, 140));
      await st({ step: "fail", err: cap(e.message, 140) });
    }
  }
  return { onPersona, onIcon };
}
