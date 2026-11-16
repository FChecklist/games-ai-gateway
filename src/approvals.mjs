// HUMAN APPROVAL for the steps that move money or credit (audit F02, owner order 2026-11-14).
//
// The old "typed sentence + token" protocol could be completed by the AI alone, because the gateway handed the AI both halves in one answer.
// Here the AI can only ASK. A pending request is parked in this store. A person approves it on a gateway page, in their own browser, by entering their
// own organizer key (ctk_), which the AI does not hold. The gateway then runs the step itself with that key. The key is never stored; only a keyed hash is.
// No answer of the API carries anything that can approve: the approval id only names the request, it grants nothing.
//
// MemoryApprovalStore (this file) is per instance, like the other stores (decision D10): fine for tests and the local dev server. A Worker with several instances
// needs the shared store of docs/AUDIT-2026-11-14.md section 7: src/shared-approvals.mjs (the same contract over one Durable Object, SQLite storage). The Worker entry
// file passes it only when the GATEWAY_APPROVALS binding exists; without it these steps answer "approval_unavailable" (fail closed).
//
// THE CONTRACT every store keeps (test/shared-approvals.test.mjs runs the same checks against both): open, get, status, and four ONE-STEP changes that decide inside the store
// and return the new record: decline (pending to declined), claim (pending and not expired to running: single use, only one caller ever gets it), release (running back to
// pending), wrongTry (count a wrong key and lock at the limit), finish (running to done or failed, with the outcome text). The engine never edits a record itself.

const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const makeApprovalId = () => "ap_" + b64u(crypto.getRandomValues(new Uint8Array(16)));
/** A store that cannot be reached or answered wrongly. The engine treats it as "nothing was done" and never lets a step through. */
export class ApprovalStoreError extends Error { constructor(m, cause) { super(m); this.name = "ApprovalStoreError"; if (cause) this.cause = cause; } }
export const APPROVAL_ID_RE = /^ap_[A-Za-z0-9_-]{22}$/;
export const APPROVAL_TTL_MS = 10 * 60_000;
export const APPROVAL_MAX_ATTEMPTS = 5;

export class MemoryApprovalStore {
  constructor({ ttlMs = APPROVAL_TTL_MS, max = 2000, maxPerKey = 5, clock = () => Date.now() } = {}) { this.ttlMs = ttlMs; this.max = max; this.maxPerKey = maxPerKey; this.clock = clock; this.m = new Map(); }
  #id() { return makeApprovalId(); }
  /** pending, done, failed, declined, locked or expired */
  status(rec) { return rec.status === "pending" && this.clock() > rec.expiresAt ? "expired" : rec.status; }
  get(id) { return APPROVAL_ID_RE.test(String(id)) ? this.m.get(id) ?? null : null; }
  save(rec) { this.m.set(rec.id, rec); }
  /** The same asker asking the same thing again gets the same pending request back. Returns null when the asker already has too many open requests. */
  open({ keyId, action, game, gameId, inputHash, input, agent }) {
    const now = this.clock();
    for (const r of this.m.values()) if (r.keyId === keyId && r.action === action && r.inputHash === inputHash && this.status(r) === "pending") return r;
    let mine = 0; for (const r of this.m.values()) if (r.keyId === keyId && this.status(r) === "pending") mine++;
    if (mine >= this.maxPerKey) return null;
    if (this.m.size >= this.max) for (const [k, r] of this.m) if (this.status(r) !== "pending") { this.m.delete(k); if (this.m.size < this.max) break; }
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value);
    const rec = { id: this.#id(), keyId, action, game, gameId, inputHash, input, agent, status: "pending", attempts: 0, createdAt: now, expiresAt: now + this.ttlMs, outcome: null };
    this.m.set(rec.id, rec);
    return rec;
  }
  decline(id) { const r = this.get(id); if (r && this.status(r) === "pending") r.status = "declined"; return r; }
  /** pending and not expired to running, once. Returns the record, or null when it cannot be claimed (already running, done, declined, locked or expired). */
  claim(id) { const r = this.get(id); if (!r || this.status(r) !== "pending") return null; r.status = "running"; return r; }
  release(id) { const r = this.get(id); if (r && r.status === "running") r.status = "pending"; return r; }
  wrongTry(id, max = APPROVAL_MAX_ATTEMPTS) { const r = this.get(id); if (!r) return null; r.attempts++; if (r.attempts >= max && (r.status === "pending" || r.status === "running")) r.status = "locked"; return r; }
  finish(id, ok, text) { const r = this.get(id); if (r && r.status === "running") { r.status = ok ? "done" : "failed"; r.outcome = String(text ?? "").slice(0, 500); } return r; }
}
