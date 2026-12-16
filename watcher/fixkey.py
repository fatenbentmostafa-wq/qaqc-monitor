# Repairs a service-account JSON mangled by phone copy/paste. Never prints the key.
import json, sys
p = sys.argv[1]
t = open(p, encoding="utf-8", errors="replace").read()
fixes = []
for a, b in (("\ufeff", ""), ("\u200b", ""), ("\u200e", ""), ("\u200f", ""), ("\u00a0", " "),
             ("\u201c", '"'), ("\u201d", '"'), ("\u201e", '"'), ("\u201f", '"'), ("\u2033", '"'), ("\u2036", '"'),
             ("\uff02", '"'), ("\u00ab", '"'), ("\u00bb", '"'), ("\u02ba", '"'), ("\u05f4", '"'), ("\u3003", '"'),
             ("\u2018", "'"), ("\u2019", "'"), ("\u2028", "\n"), ("\u2029", "\n"), ("\r", "")):
    if a in t:
        t = t.replace(a, b); fixes.append(repr(a))
t = t.strip()
if not t.startswith("{"):
    i = t.find("{"); t = t[i:] if i >= 0 else t; fixes.append("leading text")
if not t.endswith("}"):
    j = t.rfind("}"); t = t[:j + 1] if j >= 0 else t; fixes.append("trailing text")
try:
    d = json.loads(t)
except Exception:
    try:
        d = json.loads(t, strict=False); fixes.append("raw line breaks")
    except json.JSONDecodeError as e:
        # show only the code of the one punctuation char where parsing stopped (never any value)
        c = t[e.pos] if e.pos < len(t) else ""
        print("cannot parse key file at char", e.pos, "line", e.lineno, "code", hex(ord(c)) if c else "end", "| total length", len(t))
        raise SystemExit(1)
k = d.get("private_key", "")
if "BEGIN PRIVATE KEY" in k and "\n" not in k:
    k = k.replace(" ", "\n").replace("-----BEGIN\nPRIVATE\nKEY-----", "-----BEGIN PRIVATE KEY-----").replace("-----END\nPRIVATE\nKEY-----", "-----END PRIVATE KEY-----")
    d["private_key"] = k; fixes.append("key line breaks")
open(p, "w", encoding="utf-8").write(json.dumps(d))
print("fixes:", fixes or "none", "| type:", d.get("type"), "| project:", d.get("project_id"),
      "| key lines:", d.get("private_key", "").count("\n"), "| email domain:", str(d.get("client_email", "")).split("@")[-1])
