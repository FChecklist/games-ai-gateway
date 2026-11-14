// HUMAN APPROVAL for the steps that move money or credit (audit F02, owner order 2026-11-14).
//
// The old "typed sentence + token" protocol could be completed by the AI alone, because the gateway handed the AI both halves in one answer.
// Here the AI can only ASK. A pending request is parked in this store. A person approves it on a gateway page, in their own browser, by entering their
// own organizer key (ctk_), which the AI does not hold. The gateway then runs the step itself with that key. The key is never stored; only a keyed hash is.
// No answer of the API carries anything that can approve: the approval id only names the request, it grants nothing.
//
// Memory only, per instance, like the other stores (decision D10). A Worker with several instances needs the shared store of docs/AUDIT-2026-11-14.md section 7;
// until then the Worker entry file passes no store and these steps answer "approval_unavailable" (fail closed).

const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const APPROVAL_ID_RE = /^ap_[A-Za-z0-9_-]{22}$/;
export const APPROVAL_TTL_MS = 10 * 60_000;
export const APPROVAL_MAX_ATTEMPTS = 5;

export class MemoryApprovalStore {
  constructor({ ttlMs = APPROVAL_TTL_MS, max = 2000, maxPerKey = 5, clock = () => Date.now() } = {}) { this.ttlMs = ttlMs; this.max = max; this.maxPerKey = maxPerKey; this.clock = clock; this.m = new Map(); }
  #id() { return "ap_" + b64u(crypto.getRandomValues(new Uint8Array(16))); }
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
}
