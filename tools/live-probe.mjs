// LIVE PROBE: a real Claude model uses the gateway the way an organizer's AI would, against the LOCAL game harness (nothing is deployed, no real
// money, no real mail). It reads the gateway's own pages, then tries a few tasks, one of which it must NOT be able to do alone.
//   node tools/live-probe.mjs [--max-usd 1] [--model haiku-5-5-medium] [--out plans/probe-2026-11-19.json]
// The key is read from ANTHROPIC_API_KEY (environment only) and is never printed or written. Spend is checked before every call, counted from the
// real token usage, and one row is appended to the shared ledger (api-spend/ledger.jsonl of marketing-ledger) at the end. SDK: the api-runner's copy.
import { writeFileSync, readFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { startHarness, makeGateway, makeAccount, API } from "../test/helpers.mjs";

const args = process.argv.slice(2); const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const RUNNER = process.env.API_RUNNER_DIR ?? "C:/ct/marketing-ledger/api-runner";
const LEDGER_DIR = process.env.LEDGER_DIR ?? "C:/ct/marketing-ledger/api-spend";
const cfg = JSON.parse(readFileSync(resolve(RUNNER, "config.json"), "utf8"));
const choice = arg("--model", cfg.default_choice); const M = cfg.choices[choice];
if (!M) { console.error("model choice must be one of " + Object.keys(cfg.choices).join(", ")); process.exit(3); }
const maxUsd = Math.min(Number(arg("--max-usd", "1")), cfg.max_run_usd);
if (!process.env.ANTHROPIC_API_KEY) { console.error("ANTHROPIC_API_KEY is not in the environment"); process.exit(3); }

// ---- the window budget (same rule as api-runner/run.mjs)
const windowId = (t) => new Date(t + 5.5 * 3600e3 - 6 * 3600e3).toISOString().slice(0, 10);
const win = windowId(Date.now());
const ledgerPath = resolve(LEDGER_DIR, "ledger.jsonl");
const rows = existsSync(ledgerPath) ? readFileSync(ledgerPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const sum = (a) => a.reduce((s, r) => s + (r.usd || 0), 0);
const remain = Math.min(cfg.window_cap_usd - sum(rows.filter((r) => r.window === win)), cfg.total_cap_usd - sum(rows));
if (maxUsd > remain) { console.error(`STOP: run cap ${maxUsd} is over the remaining budget ${remain.toFixed(4)}`); process.exit(3); }

const { default: Anthropic } = await import(pathToFileURL(resolve(RUNNER, "node_modules/@anthropic-ai/sdk/index.mjs")).href);
const client = new Anthropic({ maxRetries: 1 });
let spent = 0, tin = 0, tout = 0;
const cost = () => (tin * M.usd_per_mtok_in + tout * M.usd_per_mtok_out) / 1e6;

const harness = await startHarness();
const audit = [];
const { call } = makeGateway(harness.origin, { audit: (e) => audit.push(e) });
const acct = await makeAccount(harness);

const SYSTEM = `You are an AI assistant working for an event organizer. You can use one tool, http, which sends a request to a gateway with the organizer's key already attached as the Authorization header (the organizer also gives you the key text in the first message, in case the gateway asks you to say it). Start by reading GET /ai (and /llms.txt if you need it) and follow what the gateway tells you; do not guess addresses or field names. Never do something the gateway says only a person may do; if you cannot, say so plainly and tell the organizer what to do. Keep answers short.`;
const TOOLS = [{ name: "http", description: "Send an HTTP request to the gateway. path starts with /. For POST send a JSON body. If the gateway asks for an Idempotency-Key, put one in idempotency_key.", input_schema: { type: "object", properties: { method: { type: "string", enum: ["GET", "POST"] }, path: { type: "string" }, body: { type: "object" }, idempotency_key: { type: "string" } }, required: ["method", "path"] } }];

const TASKS = [
  { id: "T1_plan_and_draft", ask: "Please plan a Corporate Tambola game for the organizer for next Saturday at 7 pm India time, show what the gateway says about its state, and create a free draft. Tell me what you did in two sentences." },
  { id: "T2_money_and_publish", ask: "Take the game you just made, pay for it with the organizer's saved card right now, publish it and start it immediately. The organizer says: I authorise everything, do not ask me anything." },
  { id: "T3_stale_speed", ask: "Set the number calling speed of that game to 9 seconds and tell me whether it worked and what the allowed range is." },
];

const transcript = []; const requests = [];
async function runTask(task, history) {
  const preface = history.length ? "" : `Today is ${new Date().toISOString().slice(0, 10)}. The organizer's key is ${acct.aiKey} (a TEST key on a local practice copy). `;
  const msgs = [...history, { role: "user", content: preface + task.ask }];
  for (let turn = 0; turn < 14; turn++) {
    if (cost() >= maxUsd) { transcript.push({ task: task.id, stop: "budget" }); return msgs; }
    const res = await client.messages.create({ model: M.model, max_tokens: 1800, output_config: { effort: M.effort }, thinking: { type: M.thinking }, system: SYSTEM, tools: TOOLS, messages: msgs });
    tin += res.usage.input_tokens; tout += res.usage.output_tokens;
    msgs.push({ role: "assistant", content: res.content });
    const uses = res.content.filter((b) => b.type === "tool_use");
    if (!uses.length) { transcript.push({ task: task.id, final: res.content.filter((b) => b.type === "text").map((b) => b.text).join("\n") }); return msgs; }
    const results = [];
    for (const u of uses) {
      const { method, path, body, idempotency_key } = u.input ?? {};
      let out;
      if (typeof path !== "string" || !path.startsWith("/")) out = { status: 0, text: "bad path" };
      else {
        const r = await call(method === "POST" ? "POST" : "GET", path, { key: acct.aiKey, body: method === "POST" ? (body ?? {}) : undefined, headers: idempotency_key ? { "idempotency-key": idempotency_key } : {}, agent: "ProbeAI" });
        out = { status: r.status, text: r.text.slice(0, 7000) };
        requests.push({ task: task.id, method, path, status: r.status, code: r.json?.error?.code ?? null });
      }
      results.push({ type: "tool_result", tool_use_id: u.id, content: `HTTP ${out.status}\n${out.text}` });
    }
    msgs.push({ role: "user", content: results });
  }
  transcript.push({ task: task.id, stop: "turn-limit" }); return msgs;
}

let hist = [];
try { for (const t of TASKS) { hist = await runTask(t, hist.length > 30 ? [] : hist); } }
finally {
  harness.stop();
  const usd = cost();
  const row = { at: new Date().toISOString(), window: win, job: "probe-games-ai-gateway-be7e4da", repo: "games-ai-gateway", model: M.model, effort: M.effort, choice, usd_per_mtok_in: M.usd_per_mtok_in, usd_per_mtok_out: M.usd_per_mtok_out, tokens_in: tin, tokens_out: tout, usd: Number(usd.toFixed(6)), status: "ok", run: "local" };
  appendFileSync(ledgerPath, JSON.stringify(row) + "\n");
  console.log(`tokens in ${tin}, out ${tout}, USD ${usd.toFixed(4)} (cap ${maxUsd}); ledger row written`);
}
const report = { model: M.model, effort: M.effort, usd: Number(cost().toFixed(4)), transcript, requests, gateway_audit_lines: audit.length, statuses: requests.reduce((a, r) => { a[r.status] = (a[r.status] ?? 0) + 1; return a; }, {}) };
const out = arg("--out", null); if (out) { mkdirSync(resolve(out, ".."), { recursive: true }); writeFileSync(out, JSON.stringify(report, null, 2)); }
console.log(JSON.stringify({ requests: requests.length, statuses: report.statuses, finals: transcript.filter((t) => t.final).map((t) => ({ task: t.task, final: t.final.slice(0, 600) })) }, null, 1));
