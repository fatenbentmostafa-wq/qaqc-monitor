import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.applicationDefault() }); const db = admin.firestore();
const app = (await db.collection("config").doc("app").get()).data() || {};
const ref = await db.collection("ask").add({ uid: app.owner, email: app.ownerEmail || "", q: "انتي مين؟", probe: true, status: "new", want: "claude", at: admin.firestore.FieldValue.serverTimestamp() });
const t1 = Date.now(); let ans = null, v0 = null, all = null, a = "";
for (let i = 0; i < 400; i++) { await new Promise(r => setTimeout(r, 200)); const d = (await ref.get()).data() || {}; if (!ans && d.status === "done") { ans = Date.now() - t1; a = d.a; }
  if (!v0 && d.say0) v0 = Date.now() - t1; if (d.tts === "done" || d.tts === "fail") { all = d.tts === "done" ? Date.now() - t1 : "fail " + d.ttsErr; break; } }
await ref.delete();
console.log("RESULT ans=" + ans + " firstVoice=" + v0 + " all=" + all + " hayam=" + /هيام/.test(a)); process.exit(0);
