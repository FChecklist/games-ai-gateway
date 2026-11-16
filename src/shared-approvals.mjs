// THE SHARED APPROVAL STORE (docs/AUDIT-2026-11-14.md section 7, build order 1 and 4; docs/SHARED_APPROVALS.md). Built and tested here; NOT deployed, no binding is active.
//
// Why: the human approval of a money step (audit F02) keeps its request in a store. In memory (src/approvals.mjs) that is per Worker instance: the AI asks on instance A, the
// person's browser lands on instance B, B has never heard of the request ("Request not found"), and two instances could even run the same step twice. One Durable Object
// (SQLite storage) is one place with one order of events, so there is exactly one answer to "may this request run now".
//
// Three pieces, kept apart so each can be tested alone:
//   ApprovalLedger        the rules and the SQL. Takes any object shaped like a Durable Object's `ctx.storage.sql` (exec(query, ...bindings) -> cursor with toArray()).
//   GatewayApprovals      the Durable Object class: receives { op, args } over fetch() (only the Worker holds the binding) and calls the ledger. Nothing else.
//   SharedApprovalStore   what the gateway engine holds: the same contract as MemoryApprovalStore, but every call is awaited and goes to the object.
//
// Never stored: the API key of the AI, the organizer key of the approver (the engine only ever keeps a keyed 12-character hash, as before), guest names, numbers or e-mails.
// What is stored: the approval id, the asker's key hash, the step name, the game id, the hash of the input, the input itself (ids, times and step options that passed the
// schema), the assistant's self-declared name, the status, the number of wrong tries, three times and a short outcome sentence. Finished rows are dropped an hour after expiry.
//
// Fail closed: an unreachable or misbehaving object raises ApprovalStoreError; the engine then answers "nothing was done" and runs no step.
import { APPROVAL_ID_RE, APPROVAL_MAX_ATTEMPTS, APPROVAL_TTL_MS, ApprovalStoreError, makeApprovalId } from "./approvals.mjs";

export const APPROVAL_KEEP_MS = 60 * 60_000; // a finished or expired request stays readable for the AI's status call for this long after it ran out
export const APPROVAL_INPUT_MAX = 4000; // characters of JSON; inputs are schema-checked ids and options, so this is generous
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS approvals (
     id TEXT PRIMARY KEY, key_id TEXT NOT NULL, action TEXT NOT NULL, game TEXT NOT NULL, game_id TEXT, input_hash TEXT NOT NULL, input TEXT NOT NULL,
     agent TEXT, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, outcome TEXT)`,
  `CREATE INDEX IF NOT EXISTS approvals_by_key ON approvals (key_id, status, expires_at)`,
  `CREATE INDEX IF NOT EXISTS approvals_by_age ON approvals (created_at)`,
];
const OPS = ["open", "get", "decline", "claim", "release", "wrongTry", "finish"];

const toRec = (r) => r && ({ id: r.id, keyId: r.key_id, action: r.action, game: r.game, gameId: r.game_id, inputHash: r.input_hash, input: JSON.parse(r.input), agent: r.agent ?? "unknown", status: r.status, attempts: Number(r.attempts), createdAt: Number(r.created_at), expiresAt: Number(r.expires_at), outcome: r.outcome ?? null });

export class ApprovalLedger {
  constructor(sql, { ttlMs = APPROVAL_TTL_MS, max = 2000, maxPerKey = 5, keepMs = APPROVAL_KEEP_MS } = {}) {
    this.sql = sql; this.ttlMs = ttlMs; this.max = max; this.maxPerKey = maxPerKey; this.keepMs = keepMs;
    for (const q of SCHEMA) sql.exec(q);
  }
  #all(q, ...b) { return this.sql.exec(q, ...b).toArray(); }
  #one(q, ...b) { return this.#all(q, ...b)[0] ?? null; }
  get(id) { return APPROVAL_ID_RE.test(String(id)) ? toRec(this.#one("SELECT * FROM approvals WHERE id=?", id)) : null; }
  /** The same asker asking the same thing again gets the same pending request back. null when the asker already has too many open requests. */
  open({ keyId, action, game, gameId, inputHash, input, agent }, now) {
    const json = JSON.stringify(input ?? {});
    if (json.length > APPROVAL_INPUT_MAX) throw new Error("input too large");
    this.#all("DELETE FROM approvals WHERE expires_at < ?", now - this.keepMs);
    const same = this.#one("SELECT * FROM approvals WHERE key_id=? AND action=? AND input_hash=? AND status='pending' AND expires_at>=?", keyId, action, inputHash, now);
    if (same) return toRec(same);
    const mine = this.#one("SELECT COUNT(*) AS c FROM approvals WHERE key_id=? AND status='pending' AND expires_at>=?", keyId, now);
    if (Number(mine.c) >= this.maxPerKey) return null;
    const total = Number(this.#one("SELECT COUNT(*) AS c FROM approvals").c);
    if (total >= this.max) { // make room: finished or expired first, oldest first; then, if every row is still pending, the oldest
      const over = total - this.max + 1;
      this.#all("DELETE FROM approvals WHERE id IN (SELECT id FROM approvals WHERE status<>'pending' OR expires_at<? ORDER BY created_at LIMIT ?)", now, over);
      const left = Number(this.#one("SELECT COUNT(*) AS c FROM approvals").c);
      if (left >= this.max) this.#all("DELETE FROM approvals WHERE id IN (SELECT id FROM approvals ORDER BY created_at LIMIT ?)", left - this.max + 1);
    }
    const id = makeApprovalId();
    this.#all("INSERT INTO approvals (id,key_id,action,game,game_id,input_hash,input,agent,status,attempts,created_at,expires_at,outcome) VALUES (?,?,?,?,?,?,?,?,'pending',0,?,?,NULL)",
      id, String(keyId), String(action), String(game), gameId == null ? null : String(gameId), String(inputHash), json, agent == null ? null : String(agent).slice(0, 80), now, now + this.ttlMs);
    return this.get(id);
  }
  // ---- the one-step changes. Each is ONE conditional UPDATE ... RETURNING: the database decides, in one step, whether this caller is the one that gets to change the row.
  decline(id, now) { return this.#change(id, "UPDATE approvals SET status='declined' WHERE id=? AND status='pending' AND expires_at>=? RETURNING id", id, now); }
  /** pending and not expired to running, once. Exactly one caller ever gets a record back; every other caller (and every later one) gets null. */
  claim(id, now) { return APPROVAL_ID_RE.test(String(id)) && this.#all("UPDATE approvals SET status='running' WHERE id=? AND status='pending' AND expires_at>=? RETURNING id", id, now).length === 1 ? this.get(id) : null; }
  release(id) { return this.#change(id, "UPDATE approvals SET status='pending' WHERE id=? AND status='running' RETURNING id", id); }
  /** One wrong key: the count goes up and, at the limit, the request locks, in the same statement. */
  wrongTry(id, max = APPROVAL_MAX_ATTEMPTS) { return this.#change(id, "UPDATE approvals SET attempts=attempts+1, status=CASE WHEN attempts+1>=? AND status IN ('pending','running') THEN 'locked' ELSE status END WHERE id=? RETURNING id", Math.max(1, Number(max) || APPROVAL_MAX_ATTEMPTS), id); }
  finish(id, ok, text) { return this.#change(id, "UPDATE approvals SET status=?, outcome=? WHERE id=? AND status='running' RETURNING id", ok ? "done" : "failed", String(text ?? "").slice(0, 500), id); }
  #change(id, q, ...b) { if (!APPROVAL_ID_RE.test(String(id))) return null; this.#all(q, ...b); return this.get(id); }
}

/** The Durable Object (SQLite). Only the Worker that holds the binding can reach it; it has no public address. A fetch() with { op, args } runs one ledger method and answers { ok, value }. */
export class GatewayApprovals {
  constructor(ctx /* , env */) { this.ledger = new ApprovalLedger(ctx.storage.sql); }
  async fetch(request) {
    if (request.method !== "POST") return new Response("POST only", { status: 405 });
    let msg; try { msg = JSON.parse(await request.text()); } catch { return new Response("bad request", { status: 400 }); }
    if (!msg || !OPS.includes(msg.op) || !Array.isArray(msg.args)) return new Response("bad request", { status: 400 });
    try { return new Response(JSON.stringify({ ok: true, value: this.ledger[msg.op](...msg.args) ?? null }), { headers: { "content-type": "application/json" } }); }
    catch { return new Response(JSON.stringify({ ok: false }), { status: 500, headers: { "content-type": "application/json" } }); }
  }
}

/** What the engine holds on a Worker with several instances. Same contract as MemoryApprovalStore, every call awaited. `namespace` is the Durable Object binding (env.GATEWAY_APPROVALS). */
export class SharedApprovalStore {
  constructor({ namespace, name = "approvals", clock = () => Date.now() } = {}) {
    if (!namespace || typeof namespace.idFromName !== "function" || typeof namespace.get !== "function") throw new ApprovalStoreError("no Durable Object binding for the approval store");
    this.ns = namespace; this.name = name; this.clock = clock;
  }
  /** pending, running, done, failed, declined, locked or expired (the same words as the memory store; time is judged by this gateway's clock, as there). */
  status(rec) { return rec.status === "pending" && this.clock() > rec.expiresAt ? "expired" : rec.status; }
  async #call(op, ...args) {
    let r;
    try { r = await this.ns.get(this.ns.idFromName(this.name)).fetch("https://approvals.internal/", { method: "POST", body: JSON.stringify({ op, args }) }); }
    catch (e) { throw new ApprovalStoreError("the approval store could not be reached", e); }
    let j = null; try { j = await r.json(); } catch { /* not json */ }
    if (!r.ok || !j || j.ok !== true) throw new ApprovalStoreError(`the approval store answered ${r.status}`);
    return j.value ?? null;
  }
  async get(id) { return APPROVAL_ID_RE.test(String(id)) ? this.#call("get", id) : null; }
  open(a) { return this.#call("open", a, this.clock()); }
  decline(id) { return this.#call("decline", id, this.clock()); }
  claim(id) { return this.#call("claim", id, this.clock()); }
  release(id) { return this.#call("release", id); }
  wrongTry(id, max = APPROVAL_MAX_ATTEMPTS) { return this.#call("wrongTry", id, max); }
  finish(id, ok, text) { return this.#call("finish", id, !!ok, text); }
}
