// Gets the app's signing key from Firestore private/keystore, or makes one the first time.
// The key never appears in logs. Writes android/app/release.jks and exports KS_PASS (masked).
import admin from "firebase-admin";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, appendFileSync, existsSync, unlinkSync } from "node:fs";
import { randomBytes } from "node:crypto";

admin.initializeApp({ credential: admin.credential.applicationDefault() });
const ref = admin.firestore().collection("private").doc("keystore");
const out = process.env.KS_OUT;
let d = (await ref.get()).data();
if (!d || !d.b64 || !d.pass) {
  const pass = randomBytes(18).toString("base64url");
  if (existsSync(out)) unlinkSync(out);
  execFileSync("keytool", ["-genkeypair", "-keystore", out, "-alias", "qaqc", "-keyalg", "RSA", "-keysize", "2048",
    "-validity", "10000", "-storepass", pass, "-keypass", pass, "-dname", "CN=QA-QC Monitor, O=Kareem, C=EG"], { stdio: "ignore" });
  d = { b64: readFileSync(out).toString("base64"), pass, alias: "qaqc", at: Date.now() };
  await ref.set(d);
  console.log("new signing key made and saved in Firestore private/keystore");
} else console.log("signing key loaded from Firestore");
writeFileSync(out, Buffer.from(d.b64, "base64"));
console.log(`::add-mask::${d.pass}`);
appendFileSync(process.env.GITHUB_ENV, `KS_PASS=${d.pass}\n`);
process.exit(0);
