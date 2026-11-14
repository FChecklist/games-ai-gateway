// THE OFF-SWITCH (audit section 8): one lever makes every write refuse with a clear structured answer; reading and the status page still work; single steps and single keys can be switched off.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { requireGame, startHarness, makeGateway, makeAccount, startAtIn, API, bundle, idem } from "./helpers.mjs";
import { paidGame } from "./agent.mjs";
import { normalizeControls, controlsFromEnv } from "../src/controls.mjs";

const wide = { max: 100000, windowS: 60 };
const reg = bundle.registry.games.tambola;
let H, G, ctl = { mode: "on" };
const gameCalls = [];

before(async () => {
  if (!requireGame()) return;
  H = await startHarness();
  const fetchImpl = async (input, init) => { const u = new URL(typeof input === "string" ? input : input.url); gameCalls.push(`${(init?.method ?? "GET").toUpperCase()} ${u.pathname}`); return fetch(input, init); };
  G = makeGateway(H.origin, { fetchImpl, controls: () => ctl, limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
});
after(() => H?.stop());

const draft = (key, name = "Switch Game") => G.act(key, "create_game", { name, start_at: startAtIn(3 * 3600_000), max_players: 100 }, { headers: { "idempotency-key": idem() } });
const read = (key, id, query = {}) => G.call("GET", `${API}/tambola/actions/${id}`, { key, query });

test("read_only: every step that changes something refuses with a clear answer and nothing reaches the game; reads and the status page still work", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  ctl = { mode: "on" };
  const ok = await draft(acct.orgKey); assert.equal(ok.status, 200, ok.text);
  ctl = { mode: "read_only" };
  const before = gameCalls.length;
  for (const a of reg.actions.filter((x) => x.kind !== "read")) {
    for (const key of [acct.orgKey, acct.aiKey, acct.hostKey]) {
      const r = await G.act(key, a.id, { game_id: ok.json.game_id, start_at: startAtIn(5 * 3600_000), team_ref: "0123456789" }, { headers: { "idempotency-key": idem() } });
      assert.equal(r.status, 503, `${a.id}: ${r.text.slice(0, 200)}`); assert.equal(r.json.error.code, "gateway_read_only", a.id);
      assert.equal(r.json.error.retryable, false); assert.match(r.json.say_to_organizer, /read-only/i); assert.equal(r.json.ok, false);
      assert.deepEqual(r.json.error.details, { mode: "read_only" });
    }
  }
  assert.equal(gameCalls.length, before, "not one call went to the game");
  const st = await read(acct.orgKey, "game_status", { game_id: ok.json.game_id });
  assert.equal(st.status, 200, st.text); assert.equal(st.json.state, "draft");
  assert.equal((await read(acct.orgKey, "list_games")).status, 200);
  assert.equal((await read(acct.orgKey, "check_key")).status, 200);
  const s = await G.call("GET", `${API}/status`);
  assert.equal(s.status, 200); assert.equal(s.json.gateway.mode, "read_only"); assert.equal(s.json.gateway.writes_allowed, false); assert.equal(s.json.gateway.reads_allowed, true);
  assert.match(s.json.say_to_organizer, /read-only/i);
  assert.equal((await G.call("GET", "/healthz")).json.mode, "read_only");
  ctl = { mode: "on" };
  assert.equal((await draft(acct.orgKey, "Back On")).status, 200);
  assert.equal((await G.call("GET", `${API}/status`)).json.gateway.writes_allowed, true);
});

test("off: every action refuses, reads too; the status page, health and the docs still answer", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  ctl = { mode: "off" };
  const before = gameCalls.length;
  for (const a of reg.actions) {
    const r = a.kind === "read" ? await read(acct.orgKey, a.id, { game_id: "ABCD1234" }) : await G.act(acct.orgKey, a.id, { game_id: "ABCD1234" }, { headers: { "idempotency-key": idem() } });
    assert.equal(r.status, 503, a.id); assert.equal(r.json.error.code, "gateway_paused", a.id); assert.match(r.json.say_to_organizer, /switched off/i);
    assert.ok(Array.isArray(r.json.do_not) && r.json.do_not.length, "the answer still carries the do-not rules");
  }
  assert.equal(gameCalls.length, before, "not one call went to the game");
  assert.equal((await G.call("GET", `${API}/status`)).json.gateway.mode, "off");
  assert.equal((await G.call("GET", "/healthz")).status, 200);
  assert.equal((await G.call("GET", "/ai")).status, 200);
  assert.equal((await G.call("GET", `${API}`)).json.mode, "off");
  ctl = { mode: "on" };
  assert.equal((await read(acct.orgKey, "check_key")).status, 200);
});

test("one step off, or one key blocked, while the rest works; an approval cannot be carried out while paused", async () => {
  await H.h("reset");
  const acct = await makeAccount(H); const other = await makeAccount(H);
  ctl = { mode: "on", disabled_actions: "change_settings, announce" };
  const mk = await draft(acct.orgKey); assert.equal(mk.status, 200);
  const r = await G.act(acct.orgKey, "change_settings", { game_id: mk.json.game_id, name: "Renamed" }, { headers: { "idempotency-key": idem() } });
  assert.equal(r.status, 503); assert.equal(r.json.error.code, "action_disabled"); assert.deepEqual(r.json.error.details, { action: "change_settings" });
  assert.equal((await G.call("GET", `${API}/status`)).json.gateway.disabled_actions.join(), "announce,change_settings");
  assert.equal((await read(acct.orgKey, "game_status", { game_id: mk.json.game_id })).status, 200, "other steps still work");
  ctl = { mode: "on" };
  const ids = []; const logG = makeGateway(H.origin, { audit: (e) => e.key_id && ids.push(e.key_id), controls: () => ctl, limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
  await logG.call("GET", `${API}/tambola/actions/check_key`, { key: acct.orgKey });
  const keyId = ids.at(-1); assert.match(keyId, /^[A-Za-z0-9_-]{12}$/);
  ctl = { mode: "on", blocked_key_ids: [keyId] };
  const blocked = await logG.call("GET", `${API}/tambola/actions/check_key`, { key: acct.orgKey });
  assert.equal(blocked.status, 403); assert.equal(blocked.json.error.code, "key_blocked");
  assert.equal((await logG.call("GET", `${API}/tambola/actions/check_key`, { key: other.orgKey })).status, 200, "another key is not affected");
  ctl = { mode: "on" };
  const { gameId } = await paidGame({ H, call: G.call, key: acct.orgKey, startAtIn, name: "Paused Approval" });
  const ask = await G.act(acct.aiKey, "cancel_game", { game_id: gameId }, { headers: { "idempotency-key": idem() } });
  assert.equal(ask.json.error.code, "approval_required");
  ctl = { mode: "read_only" };
  const p = await G.page("POST", new URL(ask.json.error.details.approval_url).pathname, { decision: "approve", key: acct.orgKey });
  assert.match(p.text, /paused|switched off/i);
  ctl = { mode: "on" };
  assert.equal((await read(acct.orgKey, "game_status", { game_id: gameId })).json.state, "scheduled", "nothing was cancelled while paused");
});

test("the switch fails SAFE: an unreadable mode counts as off; env variables are read as text lists", () => {
  assert.equal(normalizeControls({ mode: "ON" }).mode, "on");
  assert.equal(normalizeControls({ mode: "read-only" }).mode, "read_only");
  assert.equal(normalizeControls({}).mode, "on", "nothing set means on");
  assert.equal(normalizeControls(undefined).mode, "on");
  for (const bad of ["of", "pause", "false", "0", "disabled", "  "]) { const c = normalizeControls({ mode: bad }); assert.equal(c.mode, "off", bad); assert.equal(c.mode_was_unreadable, true); }
  const c = normalizeControls(controlsFromEnv({ GATEWAY_MODE: "read_only", DISABLED_ACTIONS: "a, b;c  d", BLOCKED_KEY_IDS: "k1,k2" }));
  assert.deepEqual([...c.disabled_actions], ["a", "b", "c", "d"]); assert.deepEqual([...c.blocked_key_ids], ["k1", "k2"]);
});

test("every action's kind matches what it does to the game (reads only GET, writes at least one change), so read_only really stops all changes", () => {
  for (const a of reg.actions) {
    const methods = a.calls.map((c) => reg.routes[c].method);
    if (a.kind === "read") assert.ok(methods.every((m) => m === "GET"), `${a.id} is a read but changes something: ${methods}`);
    else assert.ok(methods.some((m) => m !== "GET"), `${a.id} is a write but only reads`);
  }
});
