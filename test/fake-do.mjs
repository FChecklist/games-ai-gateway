// A test double for a Durable Object namespace with SQLite storage. The SQL is REAL (node:sqlite, an in-memory database), only the Cloudflare plumbing is faked:
//   namespace.idFromName(name) / namespace.get(id).fetch(url, init)  ->  the GatewayApprovals class receives a Request, exactly as in production.
// One namespace holds one database per object name, like one Durable Object per name. Calls can be made to fail, to test that a store that is down never lets a step through.
import { DatabaseSync } from "node:sqlite";
import { GatewayApprovals } from "../src/shared-approvals.mjs";

/** The part of a Durable Object's `ctx.storage.sql` that the ledger uses: exec(query, ...bindings) -> a cursor with toArray(). */
export function sqlOf(db) {
  return { exec(query, ...bindings) { const rows = db.prepare(query).all(...bindings); return { toArray: () => rows.map((r) => ({ ...r })) }; } };
}

export class FakeApprovalNamespace {
  constructor() { this.objects = new Map(); this.down = false; this.failOps = new Set(); this.calls = []; this.dbs = new Map(); }
  idFromName(name) { return `id:${name}`; }
  object(id) {
    if (!this.objects.has(id)) { const db = new DatabaseSync(":memory:"); this.dbs.set(id, db); this.objects.set(id, new GatewayApprovals({ storage: { sql: sqlOf(db) } })); }
    return this.objects.get(id);
  }
  get(id) {
    return { fetch: async (url, init = {}) => {
      if (this.down) throw new Error("Durable Object is not reachable");
      const req = new Request(url, init);
      let op = null; try { op = JSON.parse(init.body ?? "null")?.op ?? null; } catch { /* not json */ }
      this.calls.push(op);
      if (op && this.failOps.has(op)) return new Response("{}", { status: 500 });
      return this.object(id).fetch(req);
    } };
  }
  /** Every row of every table of every object, as text: what a person with access to the storage could read. */
  dump() { return [...this.dbs.values()].map((db) => JSON.stringify(db.prepare("SELECT * FROM approvals").all())).join("\n"); }
}
