// MONEY SAFETY (audit F02, owner order 2026-11-14): the steps that move money or credit can be ASKED for by an AI, but only a PERSON can approve them,
// on a gateway page, with their own organizer key. These tests prove the AI cannot complete them alone, and they fail if the protection is removed.
//   reopen_game (always) and cancel_game (when the game was paid)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { requireGame, startHarness, makeGateway, makeAccount, startAtIn, API, bundle, idem } from "./helpers.mjs";
import { paidGame } from "./agent.mjs";
import { MemoryApprovalStore } from "../src/approvals.mjs";

const HOUR = 3600_000;
const KEY_SHAPE = /\bct[kah]_[0-9a-f]{48}\b/;
const wide = { max: 100000, windowS: 60 };
let H, G;
let now = Date.now();

before(async () => {
  if (!requireGame()) return;
  H = await startHarness();
  G = makeGateway(H.origin, { limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
});
after(() => H?.stop());

const status = async (gw, key, gameId) => (await gw.call("GET", `${API}/tambola/actions/game_status`, { key, query: { game_id: gameId } })).json;
const ask = (gw, key, id, input) => gw.act(key, id, input, { headers: { "idempotency-key": idem() } });
const pathOf = (url) => new URL(url).pathname;
const approve = (gw, rec, key, decision = "approve") => gw.page("POST", pathOf(rec.json.error.details.approval_url), { decision, ...(key ? { key } : {}) });
const approvalOf = (gw, key, rec) => gw.call("GET", rec.json.error.details.status_path, { key });

test("the AI asks to cancel a PAID game: it is refused with an approval request that holds nothing the AI can use, and nothing happens", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  const { gameId } = await paidGame({ H, call: G.call, key: acct.orgKey, startAtIn, name: "Paid Cancel" });
  for (const [who, key] of [["organizer key", acct.orgKey], ["limited AI key", acct.aiKey]]) {
    const r = await ask(G, key, "cancel_game", { game_id: gameId });
    assert.equal(r.status, 409, who); assert.equal(r.json.error.code, "approval_required", `${who}: ${r.text}`);
    const d = r.json.error.details;
    assert.equal(d.can_the_ai_approve, false);
    assert.match(d.approval_id, /^ap_[A-Za-z0-9_-]{22}$/); assert.match(d.approval_url, /\/approve\/ap_/);
    // the answer carries NOTHING that completes the step: no sentence, no token, no confirm instructions, no key
    assert.ok(!("confirm_phrase" in d) && !("confirmation_token" in d) && !("how_to_confirm" in d), "no typed-confirmation material in the answer");
    assert.ok(!/confirmation_token|confirm_phrase|how_to_confirm/.test(r.text), "no typed-confirmation words anywhere in the answer");
    assert.ok(!KEY_SHAPE.test(r.text), "no key in the answer");
    assert.equal(r.json.allowed_next_actions.some((a) => a.action === "cancel_game" && a.needs_human_approval === "no"), false);
  }
  assert.equal((await status(G, acct.orgKey, gameId)).state, "scheduled", "nothing was cancelled");
});

test("the AI cannot complete it by any trick: a made-up confirm, a replayed id, the same key on the approval page, a wrong or foreign key", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  const { gameId } = await paidGame({ H, call: G.call, key: acct.orgKey, startAtIn, name: "No Self Confirm" });
  const first = await ask(G, acct.orgKey, "cancel_game", { game_id: gameId });
  assert.equal(first.json.error.code, "approval_required");
  // 1. the old way: the sentence and any token, in every shape
  const phrase = `CANCEL GAME ${gameId}`;
  for (const confirm of [{ phrase }, { phrase, token: "x" }, { phrase, token: first.json.error.details.approval_id }, { phrase: phrase.toLowerCase(), token: first.json.error.details.approval_id }, { approval_id: first.json.error.details.approval_id }, "yes", true]) {
    const r = await G.act(acct.orgKey, "cancel_game", { game_id: gameId, confirm }, { headers: { "idempotency-key": idem() } });
    assert.equal(r.status, 409, JSON.stringify(confirm)); assert.equal(r.json.error.code, "approval_required", JSON.stringify(confirm));
  }
  // 2. the approval page with the SAME key that asked (the AI holds it): refused, however often
  const mine = await G.page("POST", pathOf(first.json.error.details.approval_url), { decision: "approve", key: acct.orgKey });
  assert.equal(mine.status, 200); assert.match(mine.text, /cannot approve its own request/i);
  assert.ok(!mine.text.includes(acct.orgKey), "the page never repeats a key");
  // 3. keys of the wrong kind, a Host's key, a made-up key
  for (const key of [acct.aiKey, acct.hostKey, "ctk_" + "a".repeat(48), "ctk_short", "", "hunter2-not-a-key"]) {
    const r = await G.page("POST", pathOf(first.json.error.details.approval_url), { decision: "approve", key });
    assert.ok(!r.text.includes(key) || key === "", "the page never repeats what was typed");
    assert.match(r.text, /Approve|Too many wrong tries/);
  }
  assert.equal((await status(G, acct.orgKey, gameId)).state, "scheduled", "still not cancelled");
  // the asking key itself cannot read anything that approves
  const st = await approvalOf(G, acct.orgKey, first);
  assert.equal(st.json.approval.status, "locked", "five wrong tries lock the request: " + st.text);
  assert.ok(!KEY_SHAPE.test(st.text));
  // 4. after the lock a RIGHT key does nothing either: the request is dead and the AI must ask again
  const alien = await makeAccount(H);
  const late = await G.page("POST", pathOf(first.json.error.details.approval_url), { decision: "approve", key: alien.orgKey });
  assert.match(late.text, /Too many wrong tries/);
  assert.equal((await status(G, acct.orgKey, gameId)).state, "scheduled");
});

test("a person approves with their own key: it happens once, with the person's key, and the AI reads the outcome", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  const { gameId } = await paidGame({ H, call: G.call, key: acct.orgKey, startAtIn, name: "Person Approves" });
  const r = await ask(G, acct.aiKey, "cancel_game", { game_id: gameId });
  assert.equal(r.json.error.code, "approval_required");
  const page = await G.page("GET", pathOf(r.json.error.details.approval_url));
  assert.equal(page.status, 200); assert.match(page.text, /not refunded|NOT refunded/); assert.match(page.text, new RegExp(gameId));
  assert.ok(!/<script/i.test(page.text), "the page has no script");
  assert.match(page.headers.get("content-security-policy"), /default-src 'none'/); assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal((await approvalOf(G, acct.aiKey, r)).json.approval.status, "pending");
  assert.equal((await status(G, acct.orgKey, gameId)).state, "scheduled", "asking changed nothing");
  const done = await approve(G, r, acct.orgKey);
  assert.equal(done.status, 200); assert.ok(!done.text.includes(acct.orgKey));
  assert.match(done.text, /cancel/i);
  assert.equal((await status(G, acct.orgKey, gameId)).state, "cancelled");
  const st = await approvalOf(G, acct.aiKey, r);
  assert.equal(st.json.approval.status, "done"); assert.ok(!KEY_SHAPE.test(st.text));
  // single use: pressing again changes nothing and shows the end result
  const again = await approve(G, r, acct.orgKey); assert.equal(again.status, 200);
  assert.equal((await approvalOf(G, acct.aiKey, r)).json.approval.status, "done");
  // the AI asks again for the same thing: the game is no longer in a state where it is possible
  const re = await ask(G, acct.aiKey, "cancel_game", { game_id: gameId });
  assert.equal(re.json.error.code, "wrong_state");
});

test("a person can say no; a stranger's key cannot approve someone else's game; a request runs out after 10 minutes", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  const stranger = await makeAccount(H);
  const { gameId } = await paidGame({ H, call: G.call, key: acct.orgKey, startAtIn, name: "Decline" });
  const r1 = await ask(G, acct.aiKey, "cancel_game", { game_id: gameId });
  const same = await ask(G, acct.aiKey, "cancel_game", { game_id: gameId });
  assert.equal(same.json.error.details.approval_id, r1.json.error.details.approval_id, "asking again for the same thing gives the same request");
  // a stranger's organizer key: the game does not know this game for them, so nothing changes, the request stays open for the right person, and the try is counted
  const strangerTry = await approve(G, r1, stranger.orgKey);
  assert.match(strangerTry.text, /does not belong to the organizer of this game/i);
  assert.equal((await approvalOf(G, acct.aiKey, r1)).json.approval.status, "pending");
  assert.equal((await status(G, acct.orgKey, gameId)).state, "scheduled");
  await approve(G, r1, null, "decline"); // the person closes the first request
  // no
  const r2 = await ask(G, acct.aiKey, "cancel_game", { game_id: gameId });
  assert.notEqual(r2.json.error.details.approval_id, r1.json.error.details.approval_id);
  const no = await approve(G, r2, null, "decline");
  assert.match(no.text, /did not approve/i);
  assert.equal((await approvalOf(G, acct.aiKey, r2)).json.approval.status, "declined");
  const afterNo = await approve(G, r2, acct.orgKey); assert.match(afterNo.text, /did not approve|Nothing was done/i);
  assert.equal((await status(G, acct.orgKey, gameId)).state, "scheduled", "declined stays declined");
  // another key cannot read someone else's request
  assert.equal((await approvalOf(G, stranger.orgKey, r2)).status, 404);
  assert.equal((await approvalOf(G, acct.aiKey, { json: { error: { details: { status_path: `${API}/tambola/approvals/ap_${"A".repeat(22)}` } } } })).status, 404);
  // time
  const G2 = makeGateway(H.origin, { clock: () => now, limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
  const r3 = await ask(G2, acct.aiKey, "cancel_game", { game_id: gameId });
  now += 11 * 60_000;
  const late = await approve(G2, r3, acct.orgKey);
  assert.match(late.text, /ran out of time/i);
  assert.equal((await approvalOf(G2, acct.aiKey, r3)).json.approval.status, "expired");
  assert.equal((await status(G2, acct.orgKey, gameId)).state, "scheduled", "an expired request does nothing");
  // (the limit of open requests per asker is unit-tested in the last test)
});

test("reopen_game: the AI can ask but never complete it; a person approves; the game then runs at the new time and nothing is paid", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  const { gameId } = await paidGame({ H, call: G.call, key: acct.orgKey, startAtIn, name: "Reopen Gate" });
  const c = await ask(G, acct.aiKey, "cancel_game", { game_id: gameId });
  await approve(G, c, acct.orgKey);
  assert.equal((await status(G, acct.orgKey, gameId)).state, "cancelled");
  const t = startAtIn(6 * HOUR);
  const ro = await ask(G, acct.orgKey, "reopen_game", { game_id: gameId, start_at: t });
  assert.equal(ro.json.error.code, "approval_required"); assert.ok(!/confirmation_token|confirm_phrase/.test(ro.text));
  const forged = await G.act(acct.orgKey, "reopen_game", { game_id: gameId, start_at: t, confirm: { phrase: `REOPEN GAME ${gameId}`, token: "0.AAAA" } }, { headers: { "idempotency-key": idem() } });
  assert.equal(forged.json.error.code, "approval_required");
  assert.equal((await status(G, acct.orgKey, gameId)).state, "cancelled", "still cancelled");
  // the page tells the person what will happen, in plain words, including the new time
  const page = await G.page("GET", pathOf(ro.json.error.details.approval_url));
  assert.match(page.text, /already paid/i); assert.match(page.text, /Nothing new is charged/i); assert.ok(page.text.includes(t.slice(0, 10)));
  // the person approves with a key that is not the asker's: the asker here is the organizer key itself, so the person needs ANOTHER organizer key: refused
  const same = await approve(G, ro, acct.orgKey);
  assert.match(same.text, /cannot approve its own request/i);
  assert.equal((await status(G, acct.orgKey, gameId)).state, "cancelled");
  // the same step asked by the limited AI key is approved by the organizer's own key
  const ra = await ask(G, acct.aiKey, "reopen_game", { game_id: gameId, start_at: t });
  assert.equal(ra.json.error.code, "approval_required");
  await approve(G, ra, acct.orgKey);
  const st = await status(G, acct.orgKey, gameId);
  assert.equal(st.state, "scheduled"); assert.equal(st.result.paid, true);
  assert.match((await approvalOf(G, acct.aiKey, ra)).json.say_to_organizer, /nothing more is due/i);
});

test("a game that was never paid: cancelling stays the old typed sentence for the organizer key and stays closed to the limited AI key; a Host cannot ask for anything", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  const mk = await G.act(acct.orgKey, "create_game", { name: "Unpaid", start_at: startAtIn(3 * HOUR), max_players: 100 }, { headers: { "idempotency-key": idem() } });
  const gameId = mk.json.game_id;
  const viaAi = await ask(G, acct.aiKey, "cancel_game", { game_id: gameId });
  assert.equal(viaAi.status, 403); assert.equal(viaAi.json.error.code, "role_not_allowed");
  const viaHost = await ask(G, acct.hostKey, "cancel_game", { game_id: gameId });
  assert.equal(viaHost.status, 403); assert.equal(viaHost.json.error.code, "role_not_allowed");
  const org = await ask(G, acct.orgKey, "cancel_game", { game_id: gameId });
  assert.equal(org.json.error.code, "confirmation_required", "an unpaid game moves no money: the typed sentence still applies");
  assert.equal((await status(G, acct.orgKey, gameId)).state, "draft");
});

test("no shared store, no approval: a gateway that cannot keep an approval request refuses these steps and does nothing (fail closed)", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  const G0 = makeGateway(H.origin, { approvals: null, limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
  const { gameId } = await paidGame({ H, call: G0.call, key: acct.orgKey, startAtIn, name: "No Store" });
  const r = await ask(G0, acct.orgKey, "cancel_game", { game_id: gameId });
  assert.equal(r.status, 503); assert.equal(r.json.error.code, "approval_unavailable");
  const page = await G0.page("GET", `/approve/ap_${"A".repeat(22)}`); assert.equal(page.status, 404);
  assert.equal((await status(G0, acct.orgKey, gameId)).state, "scheduled");
});

test("THE PROTECTION IS REAL: take the human_approval flag away and the AI can cancel a paid game alone with the typed sentence (this is the hole that was closed)", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  const stripped = JSON.parse(JSON.stringify(bundle)); // (the bundle is plain data)
  for (const a of stripped.registry.games.tambola.actions) delete a.human_approval;
  const { createGateway } = await import("../src/engine.mjs"); const { games } = await import("../src/games.mjs");
  const gw = createGateway({ bundle: stripped, games, origins: { tambola: H.origin }, secret: "test-secret-test-secret-test-secret", approvals: new MemoryApprovalStore(), controls: { accept_master_key: "1" } });
  const call = async (key, id, body, headers = {}) => { const r = await gw.handle(new Request(`http://gateway.test${API}/tambola/actions/${id}`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...headers }, body: JSON.stringify(body) })); return { status: r.status, json: await r.json() }; };
  const G1 = makeGateway(H.origin, { limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
  const { gameId } = await paidGame({ H, call: G1.call, key: acct.orgKey, startAtIn, name: "Hole" });
  const h = { "idempotency-key": idem() };
  const first = await call(acct.orgKey, "cancel_game", { game_id: gameId }, h);
  assert.equal(first.json.error.code, "confirmation_required", "without the flag the old protocol answers: the AI is handed the sentence AND the token");
  const d = first.json.error.details;
  const second = await call(acct.orgKey, "cancel_game", { game_id: gameId, confirm: { phrase: d.confirm_phrase, token: d.confirmation_token } }, h);
  assert.equal(second.status, 200, "the AI alone completed it: this is exactly what the flag prevents");
  assert.equal((await status(G1, acct.orgKey, gameId)).state, "cancelled");
});

test("the registry marks exactly the two money steps and the three irreversible steps, and the typed-sentence route cannot be brought back for them", () => {
  const acts = bundle.registry.games.tambola.actions;
  const marked = acts.filter((a) => a.human_approval).map((a) => a.id).sort();
  assert.deepEqual(marked, ["cancel_game", "erase_guest_data", "reopen_game", "request_fresh_ai_key", "retire_team_member"]);
  for (const id of ["erase_guest_data", "retire_team_member", "request_fresh_ai_key"]) { const a = acts.find((x) => x.id === id); assert.equal(a.human_approval.always, true, id); assert.equal(a.human_approval.kind, "irreversible", id); }
  for (const a of acts.filter((x) => x.human_approval)) {
    assert.ok(a.confirm && a.idempotency === "required" && (a.enforce_states || !a.inputs.properties.game_id), `${a.id} keeps its safety checks`);
    assert.ok(a.human_approval.always || a.human_approval.when_paid, `${a.id} says when approval applies`);
    assert.ok(a.human_approval.words.length > 30, `${a.id} says in plain words what the person approves`);
  }
  assert.equal(acts.find((a) => a.id === "reopen_game").human_approval.always, true);
  assert.equal(acts.find((a) => a.id === "cancel_game").human_approval.when_paid, true);
  // nothing else moves money: no action may call a payment or credit route (the build already refuses it); the key list stays read-only
  for (const a of acts) assert.ok(!a.calls.some((c) => /^(checkout|payments|credit|settle|forget)/.test(c)), a.id);
});

test("the approval store: ids are random, requests expire, an asker has at most 5 open, the same ask returns the same request", () => {
  let t = 1000; const s = new MemoryApprovalStore({ clock: () => t });
  const a = s.open({ keyId: "k1", action: "cancel_game", game: "tambola", gameId: "G1", inputHash: "h1", input: {} });
  assert.match(a.id, /^ap_[A-Za-z0-9_-]{22}$/);
  assert.equal(s.open({ keyId: "k1", action: "cancel_game", game: "tambola", gameId: "G1", inputHash: "h1", input: {} }).id, a.id);
  const ids = new Set([a.id]);
  for (let i = 2; i <= 5; i++) ids.add(s.open({ keyId: "k1", action: "cancel_game", game: "tambola", gameId: `G${i}`, inputHash: `h${i}`, input: {} }).id);
  assert.equal(ids.size, 5, "ids are all different");
  assert.equal(s.open({ keyId: "k1", action: "cancel_game", game: "tambola", gameId: "G6", inputHash: "h6", input: {} }), null, "the sixth open request is refused");
  assert.ok(s.open({ keyId: "k2", action: "cancel_game", game: "tambola", gameId: "G6", inputHash: "h6", input: {} }), "another asker is not affected");
  assert.equal(s.status(a), "pending"); t += 10 * 60_000 + 1; assert.equal(s.status(a), "expired");
  assert.ok(s.open({ keyId: "k1", action: "cancel_game", game: "tambola", gameId: "G6", inputHash: "h6", input: {} }), "expired requests no longer count");
  assert.equal(s.get("ap_nope"), null); assert.equal(s.get("../../etc"), null);
});

test("a short outage of the game while a person presses Approve does not burn the request: nothing is done and it can be pressed again (audit r5 #3)", async (t) => {
  if (!H) return t.skip("game source not available");
  await H.h("reset");
  const acct = await makeAccount(H);
  let down = false;
  const fetchImpl = async (input, init) => { const u = new URL(typeof input === "string" ? input : input.url); if (down && u.pathname === "/api/whoami" && /^ctk_/.test(new Headers(init?.headers).get("x-organizer") ?? "")) throw new Error("network down"); return fetch(input, init); };
  const S = makeGateway(H.origin, { fetchImpl, limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
  const { gameId } = await paidGame({ H, call: S.call, key: acct.orgKey, startAtIn, name: "Outage" });
  const r = await ask(S, acct.aiKey, "cancel_game", { game_id: gameId });
  assert.equal(r.json.error.code, "approval_required");
  down = true;
  const first = await approve(S, r, acct.orgKey);
  assert.match(first.text, /could not be reached/i);
  assert.equal((await approvalOf(S, acct.aiKey, r)).json.approval.status, "pending", "still open");
  assert.equal((await status(S, acct.orgKey, gameId)).state, "scheduled", "nothing was done");
  down = false;
  await approve(S, r, acct.orgKey);
  assert.equal((await approvalOf(S, acct.aiKey, r)).json.approval.status, "done");
});
