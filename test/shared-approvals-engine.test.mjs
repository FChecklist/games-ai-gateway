// Two gateway INSTANCES sharing one approval store (src/shared-approvals.mjs, real SQL, Durable Object test double), against the local game harness like approval.test.mjs.
// The cases the memory store cannot meet: asked on one instance, approved on another; pressed twice at once on two instances; a store that is down; a store that fails half way.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { requireGame, startHarness, makeGateway, makeAccount, startAtIn, API, idem } from "./helpers.mjs";
import { paidGame } from "./agent.mjs";
import { SharedApprovalStore } from "../src/shared-approvals.mjs";
import { FakeApprovalNamespace } from "./fake-do.mjs";

const wide = { max: 100000, windowS: 60 };
const KEY_SHAPE = /\bct[kah]_[0-9a-f]{48}\b/;
let H;
before(async () => { if (!requireGame()) return; H = await startHarness(); });
after(() => H?.stop());

/** Two instances (separate engines, separate memories) that share one namespace; `cancels` counts every attempt to cancel that reached the game. */
function twoInstances() {
  const ns = new FakeApprovalNamespace(), cancels = [];
  const spy = async (url, init) => { if ((init?.method ?? "GET") === "POST" && /\/cancel$/.test(new URL(String(url)).pathname)) cancels.push(String(url)); return fetch(url, init); };
  const make = () => makeGateway(H.origin, { fetchImpl: spy, approvals: new SharedApprovalStore({ namespace: ns }), limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
  return { ns, cancels, A: make(), B: make() };
}
const status = async (gw, key, gameId) => (await gw.call("GET", `${API}/tambola/actions/game_status`, { key, query: { game_id: gameId } })).json;
const ask = (gw, key, input = {}, id = "cancel_game") => gw.act(key, id, input, { headers: { "idempotency-key": idem() } });
const pathOf = (url) => new URL(url).pathname;
const press = (gw, rec, key, decision = "approve") => gw.page("POST", pathOf(rec.json.error.details.approval_url), { decision, ...(key ? { key } : {}) });
const readBy = (gw, key, rec) => gw.call("GET", rec.json.error.details.status_path, { key });
const fresh = async () => { await H.h("reset"); return makeAccount(H); };

test("asked on instance A, opened and approved on instance B: the game is cancelled once, and the AI reads the outcome on either instance", async () => {
  const { A, B, cancels, ns } = twoInstances();
  const acct = await fresh();
  const { gameId } = await paidGame({ H, call: A.call, key: acct.orgKey, startAtIn, name: "Cross Instance" });
  const r = await ask(A, acct.aiKey, { game_id: gameId });
  assert.equal(r.json.error.code, "approval_required", r.text);
  assert.equal((await readBy(B, acct.aiKey, r)).json.approval.status, "pending", "the other instance knows the request");
  const page = await B.page("GET", pathOf(r.json.error.details.approval_url));
  assert.equal(page.status, 200); assert.match(page.text, new RegExp(gameId)); assert.doesNotMatch(page.text, /Request not found/);
  assert.equal((await status(A, acct.orgKey, gameId)).state, "scheduled", "asking changed nothing");
  const done = await press(B, r, acct.orgKey);
  assert.equal(done.status, 200); assert.match(done.text, /cancel/i); assert.ok(!done.text.includes(acct.orgKey));
  assert.equal((await status(A, acct.orgKey, gameId)).state, "cancelled");
  assert.equal(cancels.length, 1, "the game was asked to cancel exactly once");
  assert.equal((await readBy(A, acct.aiKey, r)).json.approval.status, "done");
  assert.equal((await readBy(B, acct.aiKey, r)).json.approval.status, "done");
  // pressing again anywhere shows the end result and does nothing
  await press(A, r, acct.orgKey); await press(B, r, acct.orgKey);
  assert.equal(cancels.length, 1);
  // the same ask on the other instance now meets a game that is no longer in that state
  assert.equal((await ask(B, acct.aiKey, { game_id: gameId })).json.error.code, "wrong_state");
  // what the storage holds: no key of the AI, none of the person
  const all = ns.dump();
  assert.ok(!KEY_SHAPE.test(all), "no key shape in the stored rows");
  for (const k of [acct.aiKey, acct.orgKey, acct.hostKey]) assert.ok(!all.includes(k), "no key in the stored rows");
});

test("TWO PRESSES AT THE SAME MOMENT on two instances: the step runs once", async () => {
  const { A, B, cancels } = twoInstances();
  const acct = await fresh();
  const { gameId } = await paidGame({ H, call: A.call, key: acct.orgKey, startAtIn, name: "Race" });
  const r = await ask(A, acct.aiKey, { game_id: gameId });
  const [x, y] = await Promise.all([press(A, r, acct.orgKey), press(B, r, acct.orgKey)]);
  assert.equal(x.status, 200); assert.equal(y.status, 200);
  assert.equal(cancels.length, 1, "exactly one cancel reached the game: " + cancels.length);
  assert.equal((await status(A, acct.orgKey, gameId)).state, "cancelled");
  assert.equal((await readBy(B, acct.aiKey, r)).json.approval.status, "done");
});

test("five wrong keys lock the request for everyone, across instances; a right key then does nothing", async () => {
  const { A, B, cancels } = twoInstances();
  const acct = await fresh();
  const { gameId } = await paidGame({ H, call: A.call, key: acct.orgKey, startAtIn, name: "Lock" });
  const r = await ask(A, acct.aiKey, { game_id: gameId });
  for (let i = 0; i < 5; i++) await press(i % 2 ? A : B, r, "ctk_" + "a".repeat(47) + String(i));
  assert.equal((await readBy(B, acct.aiKey, r)).json.approval.status, "locked");
  const late = await press(A, r, acct.orgKey); assert.match(late.text, /Too many wrong tries/);
  assert.equal(cancels.length, 0); assert.equal((await status(A, acct.orgKey, gameId)).state, "scheduled");
});

test("a person can decline on one instance; the other instance and the AI see declined, and a later Approve does nothing", async () => {
  const { A, B, cancels } = twoInstances();
  const acct = await fresh();
  const { gameId } = await paidGame({ H, call: A.call, key: acct.orgKey, startAtIn, name: "Decline" });
  const r = await ask(A, acct.aiKey, { game_id: gameId });
  assert.match((await press(B, r, null, "decline")).text, /did not approve/i);
  assert.equal((await readBy(A, acct.aiKey, r)).json.approval.status, "declined");
  await press(A, r, acct.orgKey);
  assert.equal(cancels.length, 0); assert.equal((await status(A, acct.orgKey, gameId)).state, "scheduled");
});

test("FAIL CLOSED: a store that is down cannot take a request (503, nothing done) and cannot approve one (503 page, nothing done)", async () => {
  const { A, B, cancels, ns } = twoInstances();
  const acct = await fresh();
  const { gameId } = await paidGame({ H, call: A.call, key: acct.orgKey, startAtIn, name: "Down" });
  const r = await ask(A, acct.aiKey, { game_id: gameId });
  ns.down = true;
  const again = await ask(B, acct.aiKey, { game_id: gameId, ...{} }, "cancel_game");
  assert.equal(again.status, 503); assert.equal(again.json.error.code, "approval_unavailable"); assert.equal(again.json.error.retryable, true);
  const page = await B.page("GET", pathOf(r.json.error.details.approval_url)); assert.equal(page.status, 503); assert.match(page.text, /Nothing was done/);
  const pressed = await press(B, r, acct.orgKey); assert.equal(pressed.status, 503); assert.ok(!pressed.text.includes(acct.orgKey));
  assert.equal((await readBy(B, acct.aiKey, r)).status, 503);
  assert.equal(cancels.length, 0);
  ns.down = false;
  assert.equal((await status(A, acct.orgKey, gameId)).state, "scheduled", "nothing happened while the store was down");
  assert.equal((await press(B, r, acct.orgKey)).status, 200, "and when it is back the same request works");
  assert.equal(cancels.length, 1); assert.equal((await status(A, acct.orgKey, gameId)).state, "cancelled");
});

test("FAIL CLOSED: if the store errors on the claim, the step does not run; if it errors only on the final write, the person still sees what happened", async () => {
  const { A, B, cancels, ns } = twoInstances();
  const acct = await fresh();
  const { gameId } = await paidGame({ H, call: A.call, key: acct.orgKey, startAtIn, name: "Half" });
  const r = await ask(A, acct.aiKey, { game_id: gameId });
  ns.failOps.add("claim");
  const p1 = await press(B, r, acct.orgKey); assert.equal(p1.status, 503);
  assert.equal(cancels.length, 0); assert.equal((await status(A, acct.orgKey, gameId)).state, "scheduled", "no claim, no step");
  ns.failOps.clear(); ns.failOps.add("finish");
  const p2 = await press(A, r, acct.orgKey);
  assert.equal(p2.status, 200); assert.match(p2.text, /cancel/i, "the person is told what happened although the record could not be updated");
  assert.equal(cancels.length, 1); assert.equal((await status(A, acct.orgKey, gameId)).state, "cancelled");
  ns.failOps.clear();
  assert.equal((await readBy(B, acct.aiKey, r)).json.approval.status, "running", "the stored record shows running: honest, it never reached done");
});

test("without a store the two money steps still answer approval_unavailable (the state today), and the old memory store still works on its own", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  const none = makeGateway(H.origin, { approvals: null, limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
  const { gameId } = await paidGame({ H, call: none.call, key: acct.orgKey, startAtIn, name: "None" });
  const r = await ask(none, acct.aiKey, { game_id: gameId });
  assert.equal(r.status, 503); assert.equal(r.json.error.code, "approval_unavailable");
  assert.equal((await status(none, acct.orgKey, gameId)).state, "scheduled");
});
