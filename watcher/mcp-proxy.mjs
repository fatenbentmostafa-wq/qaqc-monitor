// Tiny stdio MCP server for Claude Code (subscription mode). It exposes the QA tools and forwards each call
// to the watcher's local tool endpoint (127.0.0.1). No secrets here.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
const PORT = process.env.QA_TOOL_PORT, TOOLS = JSON.parse(readFileSync(process.env.QA_TOOLS, "utf8"));
const send = m => process.stdout.write(JSON.stringify(m) + "\n");
const rl = createInterface({ input: process.stdin });
rl.on("line", async line => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return;                       // notifications
  try {
    if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "qa", version: "1.0" } } });
    if (m.method === "ping") return send({ jsonrpc: "2.0", id: m.id, result: {} });
    if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) } });
    if (m.method === "tools/call") {
      const r = await fetch(`http://127.0.0.1:${PORT}/tool`, { method: "POST", body: JSON.stringify({ name: m.params?.name, input: m.params?.arguments || {} }) });
      const j = await r.json();
      return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: String(j.text || "") }] } });
    }
    send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "method not found" } });
  } catch (e) { send({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: String(e.message || e) } }); }
});
