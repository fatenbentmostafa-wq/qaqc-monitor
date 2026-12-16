// One-off: Claude-lead path without a key must fall back to Gemini (prints status only).
import admin from "firebase-admin";
import { makeKB } from "./kb.mjs";
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const db = admin.firestore();
const KB = makeKB({ db, admin, zget: null, API: "", pathOf: () => "" });
const ref = await db.collection("ask").add({ uid: "probe", email: "probe", q: "آخر مبنى اتبعت للـ CRM إيه؟", want: "claude", status: "new", at: admin.firestore.FieldValue.serverTimestamp() });
const t0 = Date.now(); await KB.answerPending({});
const d = (await ref.get()).data();
console.log("STATUS:", d.status, "| engine:", d.engine, "| ms:", Date.now() - t0, "| starts with note:", /^ℹ️/.test(d.a || ""), "| len:", (d.a || "").length);
await ref.delete();
process.exit(0);
