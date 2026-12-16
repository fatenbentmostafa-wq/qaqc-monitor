// One-off check of the assistant: index status + one test question (answer printed, test doc deleted).
import admin from "firebase-admin";
import { makeKB } from "./kb.mjs";
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const db = admin.firestore();
console.log("gemini key present:", !!process.env.GEMINI_API_KEY);
const st = (await db.collection("config").doc("status").get()).data() || {};
console.log("kb total/left:", st.kbTotal, st.kbLeft, "| kb docs:", (await db.collection("kb").count().get()).data().count);
const KB = makeKB({ db, admin, zget: null, API: "", pathOf: () => "" });
const ref = await db.collection("ask").add({ uid: "probe", email: "probe", q: process.env.Q || "آخر مبنى اتبعت للـ CRM إيه؟", status: "new", at: admin.firestore.FieldValue.serverTimestamp() });
await KB.answerPending({});
const d = (await ref.get()).data();
console.log("STATUS:", d.status, "| ms:", d.ms);
console.log("ANSWER:\n" + d.a);
console.log("SOURCES:", (d.src || []).map(x => x.n).join(" | "));
await ref.delete();
process.exit(0);
