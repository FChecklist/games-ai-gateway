// OWNER DECISIONS Q1 + Q2 (2026-11-20), tested together:
//  Q2  the gateway refuses the organizer key (ctk_) from an AI by default; an AI works with the limited key (cta_) or a Host key (cth_). Switchable.
//  Q1  the three irreversible steps (erase guest data, retire a team member, a fresh AI key) are only ASKED for by the AI; a person approves on the
//      gateway page with their own organizer key. The typed sentence is not accepted for them any more.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { requireGame, startHarness, makeGateway, makeAccount, startAtIn, idem, personApproves } from "./helpers.mjs";
import { normalizeControls, controlsFromEnv } from "../src/controls.mjs";

let H, A, strict, loose, calls = [];
const fetchImpl = async (input, init) => { const u = new URL(typeof input === "string" ? input : input.url); calls.push(`${(init?.method ?? input.method ?? "GET").toUpperCase()} ${u.pathname}`); return fetch(input, init); };
const wide = { max: 100000, windowS: 60 };
const limits = { per_key_minute: wide, write_minute: wide, per_ip_minute: wide };

before(async () => {
  if (!requireGame()) return;
  H = await startHarness(); A = await makeAccount(H);
  strict = makeGateway(H.origin, { acceptMaster: false, fetchImpl, limits }); // the default of the real gateway
  loose = makeGateway(H.origin, { limits });                                  // ACCEPT_ORGANIZER_KEY=1
});
after(() => H?.stop());

test("Q2 setting: refused unless ACCEPT_ORGANIZER_KEY is exactly 1/true/yes; an unreadable value counts as refuse", () => {
  assert.equal(normalizeControls({}).accept_master_key, false, "default: refuse");
  assert.equal(normalizeControls(controlsFromEnv({})).accept_master_key, false);
  for (const v of ["1", "true", "YES", " yes "]) assert.equal(normalizeControls(controlsFromEnv({ ACCEPT_ORGANIZER_KEY: v })).accept_master_key, true, v);
  for (const v of ["0", "no", "maybe", "", "on"]) assert.equal(normalizeControls(controlsFromEnv({ ACCEPT_ORGANIZER_KEY: v })).accept_master_key, false, v);
});

test("Q2: with the default, the organizer key is refused for every action, and nothing reaches the game except the who-is-this check", async (t) => {
  if (!H) return t.skip("game source not available");
  calls = [];
  for (const [id, body] of [["check_key", {}], ["list_games", {}], ["team_overview", {}], ["create_game", { name: "X Game", start_at: startAtIn(3 * 3600_000), max_players: 100, calling_speed_seconds: 12, tickets: 1, rounds: 1 }]]) {
    const r = await strict.act(A.orgKey, id, body, { get: ["check_key", "list_games", "team_overview"].includes(id), headers: { "idempotency-key": idem() } });
    assert.equal(r.status, 403, `${id}: ${r.text.slice(0, 200)}`); assert.equal(r.json.error.code, "organizer_key_not_accepted", id);
    assert.ok(!r.text.includes(A.orgKey), "the key is never echoed");
    assert.match(r.json.error.message, /limited AI key \(cta_\)/);
  }
  assert.deepEqual([...new Set(calls)], ["GET /api/whoami"], "only the who-is-this check was sent to the game: " + [...new Set(calls)]);
});

test("Q2: the limited AI key and the Host key still work; the switch ON accepts the organizer key again", async (t) => {
  if (!H) return t.skip("game source not available");
  assert.equal((await strict.act(A.aiKey, "check_key", {}, { get: true })).status, 200);
  assert.equal((await strict.act(A.hostKey, "check_key", {}, { get: true })).status, 200);
  assert.equal((await loose.act(A.orgKey, "check_key", {}, { get: true })).status, 200, "ACCEPT_ORGANIZER_KEY=1 is the old behaviour");
});

test("Q2: the kill switch still comes first, and a refused organizer key does not change what the limited key may do", async (t) => {
  if (!H) return t.skip("game source not available");
  const off = makeGateway(H.origin, { acceptMaster: false, controls: { mode: "off" }, limits });
  const r = await off.act(A.orgKey, "check_key", {}, { get: true });
  assert.equal(r.status, 503); assert.equal(r.json.error.code, "gateway_paused");
  const none = await strict.act(A.aiKey, "clone_game", { game_id: "CG-AI-00000000" }, { headers: { "idempotency-key": idem() } });
  assert.equal(none.status, 403); assert.equal(none.json.error.code, "role_not_allowed", "the limited key still cannot copy a game");
});

test("Q1+Q2: the AI (limited key) asks to erase; a typed sentence does nothing; the person's own organizer key approves on the page even while the AI's organizer key is refused", async (t) => {
  if (!H) return t.skip("game source not available");
  const created = await loose.act(A.orgKey, "create_game", { name: "Q Game", start_at: startAtIn(3 * 3600_000), max_players: 100, calling_speed_seconds: 12, tickets: 1, rounds: 1 }, { headers: { "idempotency-key": idem() } });
  assert.equal(created.status, 200, created.text.slice(0, 300));
  const gameId = created.json.game_id;
  const cancel = await loose.act(A.orgKey, "cancel_game", { game_id: gameId }, { headers: { "idempotency-key": "cancel-q-0001-abcdefgh" } });
  const d = cancel.json.error.details;
  const cancelled = await loose.act(A.orgKey, "cancel_game", { game_id: gameId, confirm: { phrase: d.confirm_phrase, token: d.confirmation_token } }, { headers: { "idempotency-key": "cancel-q-0001-abcdefgh" } });
  assert.equal(cancelled.json.state, "cancelled", cancelled.text.slice(0, 300));
  // the AI asks, with the limited key, on the STRICT gateway
  const asked = await strict.act(A.aiKey, "erase_guest_data", { game_id: gameId }, { headers: { "idempotency-key": idem() } });
  assert.equal(asked.status, 409, asked.text.slice(0, 300)); assert.equal(asked.json.error.code, "approval_required");
  assert.ok(!/confirm_phrase|confirmation_token/.test(asked.text), "no typed sentence is offered");
  // a typed sentence (even a correct-looking one) is not accepted
  const forged = await strict.act(A.aiKey, "erase_guest_data", { game_id: gameId, confirm: { phrase: `ERASE GUEST DATA ${gameId}`, token: "0".repeat(40) } }, { headers: { "idempotency-key": idem() } });
  assert.equal(forged.json.error.code, "approval_required");
  // the AI cannot approve: its own key is not an organizer key, and the organizer key is not something it holds
  const byAi = await personApproves(strict, asked, A.aiKey);
  assert.doesNotMatch(byAi.text, /are erased/i);
  // the person, with their own organizer key, approves
  const page = await strict.page("GET", new URL(asked.json.error.details.approval_url).pathname);
  assert.match(page.text, /Permanently erase/);
  const ok = await personApproves(strict, asked, A.orgKey);
  assert.match(ok.text, /erased/i, ok.text.replace(/<style>.*<\/style>/s, "").slice(0, 400));
});

test("Payment link (owner ruling 2026-11-20, game commit 4a646c8): the limited key asks, the organizer types the sentence, the link is made; nothing pays; the organizer key still cannot", async (t) => {
  if (!H) return t.skip("game source not available");
  calls = [];
  const created = await strict.act(A.aiKey, "create_game", { name: "Pay Game", start_at: startAtIn(3 * 3600_000), max_players: 100, calling_speed_seconds: 12, tickets: 1, rounds: 1 }, { headers: { "idempotency-key": idem() } });
  assert.equal(created.status, 200, created.text.slice(0, 300));
  const gameId = created.json.game_id;
  const key = "paylink-q-0001-abcdefgh";
  const asked = await strict.act(A.aiKey, "create_payment_link", { game_id: gameId }, { headers: { "idempotency-key": key } });
  assert.equal(asked.status, 409, asked.text.slice(0, 300)); assert.equal(asked.json.error.code, "confirmation_required");
  const d = asked.json.error.details;
  const made = await strict.act(A.aiKey, "create_payment_link", { game_id: gameId, confirm: { phrase: d.confirm_phrase, token: d.confirmation_token } }, { headers: { "idempotency-key": key } });
  assert.equal(made.status, 200, made.text.slice(0, 300));
  assert.match(made.json.result.payment_link_url, /\/paylink\.html\?t=[0-9a-f]{48}$/);
  const msg = await strict.act(A.aiKey, "share_payment_link", { game_id: gameId, payment_link_url: made.json.result.payment_link_url }, { get: false });
  assert.equal(msg.status, 200, msg.text.slice(0, 300));
  // the organizer key is still refused by default, for this step too
  const byMaster = await strict.act(A.orgKey, "create_payment_link", { game_id: gameId }, { headers: { "idempotency-key": idem() } });
  assert.equal(byMaster.status, 403); assert.equal(byMaster.json.error.code, "organizer_key_not_accepted");
  // nothing paid, checked out or published
  assert.ok(!calls.some((c) => /\/api\/(checkout|payments|proforma|credit)|\/publish/.test(c)), [...new Set(calls)].join(", "));
});
