// The approval store contract (src/approvals.mjs), kept by BOTH stores: the in-memory one and the shared one (src/shared-approvals.mjs, real SQL over a Durable Object test double).
// No game needed. The engine and the page, with two gateway instances sharing one store, are in shared-approvals-engine.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MemoryApprovalStore, ApprovalStoreError, APPROVAL_ID_RE, APPROVAL_TTL_MS } from "../src/approvals.mjs";
import { ApprovalLedger, GatewayApprovals, SharedApprovalStore, APPROVAL_KEEP_MS } from "../src/shared-approvals.mjs";
import { FakeApprovalNamespace, sqlOf } from "./fake-do.mjs";
import { DatabaseSync } from "node:sqlite";

const ask = (o = {}) => ({ keyId: "k1", action: "cancel_game", game: "tambola", gameId: "G1", inputHash: "h1", input: { game_id: "G1" }, agent: "TestAI", ...o });
const makers = {
  memory: () => { const c = { t: 1_000_000 }; return { s: new MemoryApprovalStore({ clock: () => c.t }), c }; },
  shared: () => { const c = { t: 1_000_000 }; return { s: new SharedApprovalStore({ namespace: new FakeApprovalNamespace(), clock: () => c.t }), c }; },
};

for (const [kind, make] of Object.entries(makers)) {
  test(`[${kind}] ids are random, the same ask returns the same request, an asker has at most 5 open, a request expires`, async () => {
    const { s, c } = make();
    const a = await s.open(ask());
    assert.match(a.id, APPROVAL_ID_RE);
    assert.equal(a.status, "pending"); assert.equal(a.attempts, 0); assert.equal(a.expiresAt - a.createdAt, APPROVAL_TTL_MS); assert.equal(a.outcome, null);
    assert.equal((await s.open(ask())).id, a.id, "same ask, same request");
    const ids = new Set([a.id]);
    for (let i = 2; i <= 5; i++) ids.add((await s.open(ask({ gameId: `G${i}`, inputHash: `h${i}` }))).id);
    assert.equal(ids.size, 5);
    assert.equal(await s.open(ask({ gameId: "G6", inputHash: "h6" })), null, "the sixth open request of one asker is refused");
    assert.ok(await s.open(ask({ keyId: "k2", gameId: "G6", inputHash: "h6" })), "another asker is not affected");
    assert.equal(s.status(a), "pending"); c.t += APPROVAL_TTL_MS + 1; assert.equal(s.status(a), "expired");
    assert.ok(await s.open(ask({ gameId: "G6", inputHash: "h6" })), "expired requests no longer count");
  });

  test(`[${kind}] get: unknown, malformed and hostile ids give null; a stored request comes back whole`, async () => {
    const { s } = make();
    const a = await s.open(ask({ input: { game_id: "G1", start_at: "2026-12-01T10:00:00+00:00" } }));
    const g = await s.get(a.id);
    assert.deepEqual({ ...g }, { ...a });
    assert.deepEqual(g.input, { game_id: "G1", start_at: "2026-12-01T10:00:00+00:00" }); assert.equal(g.agent, "TestAI"); assert.equal(g.keyId, "k1"); assert.equal(g.gameId, "G1");
    for (const bad of ["ap_nope", "../../etc", "", null, undefined, "ap_" + "A".repeat(21) + "'", "ap_" + "A".repeat(22)]) assert.equal(await s.get(bad), null, String(bad));
  });

  test(`[${kind}] claim is single use: of many callers at the same moment exactly one gets the request, and nobody gets it after`, async () => {
    const { s } = make();
    const a = await s.open(ask());
    const got = await Promise.all(Array.from({ length: 8 }, () => s.claim(a.id)));
    assert.equal(got.filter(Boolean).length, 1, "exactly one winner");
    assert.equal(got.find(Boolean).status, "running");
    assert.equal(await s.claim(a.id), null, "later callers get nothing");
    assert.equal((await s.get(a.id)).status, "running");
    assert.equal(await s.claim("ap_" + "B".repeat(22)), null); assert.equal(await s.claim("nonsense"), null);
  });

  test(`[${kind}] claim refuses an expired, declined or locked request`, async () => {
    const { s, c } = make();
    const e = await s.open(ask({ inputHash: "e" })); c.t += APPROVAL_TTL_MS + 1; assert.equal(await s.claim(e.id), null, "expired");
    const d = await s.open(ask({ inputHash: "d" })); assert.equal((await s.decline(d.id)).status, "declined"); assert.equal(await s.claim(d.id), null, "declined");
    const l = await s.open(ask({ inputHash: "l" })); for (let i = 0; i < 5; i++) await s.wrongTry(l.id, 5); assert.equal((await s.get(l.id)).status, "locked"); assert.equal(await s.claim(l.id), null, "locked");
  });

  test(`[${kind}] decline works only on a pending request; it cannot undo a running or finished one`, async () => {
    const { s } = make();
    const a = await s.open(ask({ inputHash: "a" })); await s.claim(a.id);
    assert.equal((await s.decline(a.id)).status, "running", "a running request is not declined");
    await s.finish(a.id, true, "Done."); assert.equal((await s.decline(a.id)).status, "done");
    assert.equal(await s.decline("nonsense"), null);
  });

  test(`[${kind}] wrong tries: the count rises one at a time and the request locks at the limit`, async () => {
    const { s } = make();
    const a = await s.open(ask());
    for (let i = 1; i <= 4; i++) { const r = await s.wrongTry(a.id, 5); assert.equal(r.attempts, i); assert.equal(r.status, "pending"); }
    const last = await s.wrongTry(a.id, 5); assert.equal(last.attempts, 5); assert.equal(last.status, "locked");
    assert.equal(await s.wrongTry("nonsense", 5), null);
  });

  test(`[${kind}] release puts a running request back; finish records the outcome once, truncated, and only for a running request`, async () => {
    const { s } = make();
    const a = await s.open(ask());
    assert.equal((await s.finish(a.id, true, "too early")).status, "pending", "finish does nothing before a claim");
    await s.claim(a.id); assert.equal((await s.release(a.id)).status, "pending"); assert.ok(await s.claim(a.id), "claimable again after release");
    const f = await s.finish(a.id, true, "x".repeat(900)); assert.equal(f.status, "done"); assert.equal(f.outcome.length, 500);
    const again = await s.finish(a.id, false, "second answer"); assert.equal(again.status, "done"); assert.equal(again.outcome.length, 500, "the first outcome stays");
    const b = await s.open(ask({ inputHash: "b" })); await s.claim(b.id); assert.equal((await s.finish(b.id, false, "Nope.")).status, "failed");
    assert.equal((await s.release(b.id)).status, "failed", "release moves only a running request");
  });
}

test("[shared] two gateway instances that hold the same namespace see one set of requests: asked on one, claimed on the other, claimed once", async () => {
  const ns = new FakeApprovalNamespace(), c = { t: 5_000_000 };
  const A = new SharedApprovalStore({ namespace: ns, clock: () => c.t }), B = new SharedApprovalStore({ namespace: ns, clock: () => c.t });
  const a = await A.open(ask());
  assert.equal((await B.get(a.id)).id, a.id, "the other instance knows the request");
  assert.equal((await B.open(ask())).id, a.id, "and the same ask there returns the same request");
  const [x, y] = await Promise.all([A.claim(a.id), B.claim(a.id)]);
  assert.equal([x, y].filter(Boolean).length, 1);
  // CONTROL: separate memory stores know nothing of each other (this is the hole the shared store closes)
  const M1 = new MemoryApprovalStore(), M2 = new MemoryApprovalStore();
  const m = M1.open(ask()); assert.equal(M2.get(m.id), null);
});

test("[shared] a store that cannot be reached raises ApprovalStoreError on every call, so the engine can fail closed", async () => {
  const ns = new FakeApprovalNamespace(), s = new SharedApprovalStore({ namespace: ns });
  const a = await s.open(ask());
  ns.down = true;
  for (const [op, f] of Object.entries({ open: () => s.open(ask({ inputHash: "z" })), get: () => s.get(a.id), decline: () => s.decline(a.id), claim: () => s.claim(a.id), release: () => s.release(a.id), wrongTry: () => s.wrongTry(a.id), finish: () => s.finish(a.id, true, "x") }))
    await assert.rejects(f, (e) => e instanceof ApprovalStoreError, op);
  ns.down = false;
  ns.failOps.add("claim");
  await assert.rejects(() => s.claim(a.id), ApprovalStoreError, "an error answer is an error, not 'nothing to claim'");
  assert.equal((await s.get(a.id)).status, "pending", "and the request was not changed");
  assert.throws(() => new SharedApprovalStore({}), ApprovalStoreError); assert.throws(() => new SharedApprovalStore({ namespace: {} }), ApprovalStoreError);
});

test("[shared] the object accepts only POST with a known op; nothing else reaches the ledger", async () => {
  const obj = new GatewayApprovals({ storage: { sql: sqlOf(new DatabaseSync(":memory:")) } });
  const post = (body, method = "POST") => obj.fetch(new Request("https://approvals.internal/", { method, body: method === "POST" ? body : undefined }));
  assert.equal((await post(null, "GET")).status, 405);
  assert.equal((await post("not json")).status, 400);
  for (const bad of [{ op: "drop", args: [] }, { op: "constructor", args: [] }, { op: "get" }, { op: "sql", args: ["DROP TABLE approvals"] }, null]) assert.equal((await post(JSON.stringify(bad))).status, 400, JSON.stringify(bad));
  assert.equal((await post(JSON.stringify({ op: "get", args: ["ap_" + "C".repeat(22)] }))).status, 200);
});

test("[shared] storage: finished rows are dropped an hour after expiry, the table is capped, and an oversized input is refused", () => {
  const db = new DatabaseSync(":memory:"), led = new ApprovalLedger(sqlOf(db), { max: 3 });
  const t0 = 10_000_000;
  const a = led.open(ask({ inputHash: "a", keyId: "ka" }), t0);
  led.claim(a.id, t0); led.finish(a.id, true, "ok");
  led.open(ask({ inputHash: "b", keyId: "kb" }), t0 + 1); led.open(ask({ inputHash: "c", keyId: "kc" }), t0 + 2);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM approvals").get().c, 3);
  const d = led.open(ask({ inputHash: "d", keyId: "kd" }), t0 + 3); // full: the FINISHED row goes first, the pending ones stay
  assert.ok(d); assert.equal(led.get(a.id), null, "the finished request made room"); assert.equal(db.prepare("SELECT COUNT(*) c FROM approvals").get().c, 3);
  const e = led.open(ask({ inputHash: "e", keyId: "ke" }), t0 + 4); // full of pending rows: the oldest pending goes
  assert.ok(e); assert.equal(db.prepare("SELECT COUNT(*) c FROM approvals").get().c, 3);
  const later = t0 + APPROVAL_TTL_MS + APPROVAL_KEEP_MS + 10;
  led.open(ask({ inputHash: "f", keyId: "kf" }), later);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM approvals").get().c, 1, "everything old was swept; only the new one is left");
  assert.throws(() => led.open(ask({ inputHash: "big", input: { x: "y".repeat(5000) } }), later), /too large/);
});

test("[shared] only the Worker's binding reaches it, and nothing is active: the worker passes the shared store only when env.GATEWAY_APPROVALS exists", () => {
  const w = readFileSync(new URL("../src/worker.mjs", import.meta.url), "utf8");
  assert.match(w, /env\.GATEWAY_APPROVALS \? \{ approvals: new SharedApprovalStore\(\{ namespace: env\.GATEWAY_APPROVALS \}\) \} : \{\}/, "no binding, no store: fail closed as before");
  assert.match(w, /export \{ GatewayApprovals \} from "\.\/shared-approvals\.mjs"/);
  assert.ok(!/GATEWAY_APPROVALS/.test(readFileSync(new URL("../src/node-server.mjs", import.meta.url), "utf8")), "the local dev server keeps the memory store");
  const doc = readFileSync(new URL("../docs/SHARED_APPROVALS.md", import.meta.url), "utf8");
  assert.match(doc, /NOT ACTIVE|not active/i); assert.match(doc, /new_sqlite_classes/); assert.match(doc, /GATEWAY_APPROVALS/);
});
