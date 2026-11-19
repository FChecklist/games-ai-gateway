// AUDIT ROUND 2, G1: the page where a PERSON presses Approve must ask the Hub too: when it is shown, when Approve is pressed, and immediately before the step runs.
// Planted Off AFTER the AI asked: the game must stay as it was. Remove the Hub check from approvalPageHandler (src/engine.mjs) and these fail.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { requireGame, startHarness, makeGateway, makeAccount, startAtIn, API, idem } from "./helpers.mjs";
import { paidGame } from "./agent.mjs";

const wide = { max: 100000, windowS: 60 };
const product = (o = {}) => ({ name: "Corporate Tambola", declared_status: "Testing", status: "Testing", mode: "on", reads_allowed: true, writes_allowed: true, disabled_actions: [], reason: null, ...o });
const status = ({ hub = "on", p = {} } = {}) => ({ schema_version: 1, hub: { mode: hub, message: "x" }, products: { tambola: product(p) } });
const pathOf = (url) => new URL(url).pathname;
let H;
before(async () => { if (requireGame()) H = await startHarness(); });
after(() => H?.stop());

/** A Hub whose answer a test can change at any moment, and that counts how often it was asked. */
function hubBox(st = status()) { const box = { st, asked: 0, get: async () => { box.asked++; return typeof box.st === "function" ? box.st(box.asked) : box.st; } }; return box; }
const setup = async (name, hub) => {
  await H.h("reset");
  const G = makeGateway(H.origin, { hub, limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
  const acct = await makeAccount(H); const { gameId } = await paidGame({ H, call: G.call, key: acct.orgKey, startAtIn, name });
  const r = await G.act(acct.aiKey, "cancel_game", { game_id: gameId }, { headers: { "idempotency-key": idem() } });
  assert.equal(r.json.error.code, "approval_required", "asked while the Hub was On: the request is waiting for a person");
  const state = async () => (await G.call("GET", `${API}/tambola/actions/game_status`, { key: acct.orgKey, query: { game_id: gameId } })).json.state;
  return { G, acct, gameId, r, url: pathOf(r.json.error.details.approval_url), state };
};

for (const [label, planted] of [["the step is switched off", status({ p: { disabled_actions: ["cancel_game"] } })], ["the whole Hub is read-only", status({ hub: "read_only" })], ["the product is Off", status({ p: { status: "Off", mode: "off" } })], ["the whole Hub is off", status({ hub: "off" })], ["the Hub cannot be read", null]]) {
  test(`PLANTED OFF AFTER THE ASK: ${label}: the page shows no Approve button, pressing Approve does nothing, and the game stays as it was`, async () => {
    const hub = hubBox(); const t = await setup("Hub Off After Ask", hub);
    assert.equal(await t.state(), "scheduled");
    hub.st = planted; // the owner switches it off while the request is waiting
    const shown = await t.G.page("GET", t.url);
    assert.equal(shown.status, 200); assert.doesNotMatch(shown.text, /<form|name="key"|value="approve"/, "no way to approve is shown"); assert.match(shown.text, /Hub has switched this off/);
    const pressed = await t.G.page("POST", t.url, { decision: "approve", key: t.acct.orgKey });
    assert.match(pressed.text, /Hub has switched this off/); assert.doesNotMatch(pressed.text, /Approved|has been cancelled/i);
    hub.st = status(); assert.equal(await t.state(), "scheduled", "nothing was cancelled while the Hub said no");
    assert.equal((await t.G.call("GET", t.r.json.error.details.status_path, { key: t.acct.aiKey })).json.approval.status, "pending", "the request was not used up: it can still be declined or approved later");
  });
}
test("CONTROL: with the Hub On the same request is approved by the person and the game is cancelled (so the Off is what stopped the others)", async () => {
  const t = await setup("Hub On Control", hubBox());
  const done = await t.G.page("POST", t.url, { decision: "approve", key: t.acct.orgKey }); assert.equal(done.status, 200);
  assert.equal(await t.state(), "cancelled");
});
test("the Hub is asked AGAIN immediately before the step runs: switched off in the last moment, the step is not run", async () => {
  // On for the page and for the first check, Off from the third question on: only the last check, just before the runner, can stop it.
  const hub = hubBox(); const t = await setup("Hub Off At The Last Moment", hub);
  hub.asked = 0; hub.st = (n) => (n >= 2 ? status({ p: { disabled_actions: ["cancel_game"] } }) : status());
  const done = await t.G.page("POST", t.url, { decision: "approve", key: t.acct.orgKey });
  assert.match(done.text, /Hub has switched this off/); hub.st = status();
  assert.equal(await t.state(), "scheduled", "the last-moment check stopped it");
  assert.ok(hub.asked >= 2, "asked at least twice: when Approve was pressed and right before the step");
});
test("the Hub check is in the code in all three places of the approval page", async () => {
  const { readFileSync } = await import("node:fs");
  const s = readFileSync(new URL("../src/engine.mjs", import.meta.url), "utf8");
  assert.ok((s.match(/hubBlocks\(rec\)/g) ?? []).length >= 3, "the page, the Approve press and the moment before the step all ask the Hub");
});

test("AUDIT r1 #3: a status source that THROWS counts as unreadable: the approval page offers no Approve button and a write is refused (fail closed, no unhandled error)", async () => {
  const hub = hubBox(); const t = await setup("Hub Throws", hub);
  hub.st = () => { throw new Error("the status file source blew up"); };
  const shown = await t.G.page("GET", t.url);
  assert.equal(shown.status, 200); assert.doesNotMatch(shown.text, /<form|name="key"|value="approve"/); 
  const pressed = await t.G.page("POST", t.url, { decision: "approve", key: t.acct.orgKey });
  assert.doesNotMatch(pressed.text, /has been cancelled/i);
  hub.st = status(); assert.equal(await t.state(), "scheduled", "nothing was cancelled while the status could not be read");
  hub.st = () => { throw new Error("again"); };
  const w = await t.G.act(t.acct.orgKey, "announce", { game_id: t.gameId, message: "hello" }, { headers: { "idempotency-key": idem() } });
  assert.equal(w.status, 503); assert.equal(w.json.error.code, "hub_refused");
});
