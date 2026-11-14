// The cheap, safe fixes from docs/AUDIT-2026-11-14.md (F06, F08, F09, F10, F13, F14, F16, F19), each with a test that fails if the fix is taken away.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { requireGame, startHarness, makeGateway, makeAccount, startAtIn, API, bundle, idem, readGenerated } from "./helpers.mjs";
import { validate } from "../src/schema.mjs";
import { personalDataProblem, RateLimiter } from "../src/security.mjs";
import worker from "../src/worker.mjs";

const wide = { max: 100000, windowS: 60 };
let H, G; const gameCalls = [];
before(async () => {
  if (!requireGame()) return;
  H = await startHarness();
  const fetchImpl = async (input, init) => { const u = new URL(typeof input === "string" ? input : input.url); gameCalls.push(`${(init?.method ?? "GET").toUpperCase()} ${u.pathname}`); return fetch(input, init); };
  G = makeGateway(H.origin, { fetchImpl, limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
});
after(() => H?.stop());

test("F09 names from the object prototype are unknown fields, and the personal-data scan cannot be skipped by them", () => {
  const schema = bundle.registry.games.tambola.actions.find((a) => a.id === "announce").inputs;
  for (const k of ["constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "__proto__"]) {
    const body = JSON.parse(`{"game_id":"ABCD1234","text":"Hello","${k}":"call 9876543210 or mail a@b.co"}`);
    assert.ok(validate({ ...schema, type: "object" }, body).some((p) => p.field === k && /unknown field/.test(p.problem)), `${k} is refused as unknown`);
  }
  const problems = validate({ type: "object", properties: { a: { type: "string" } }, required: ["constructor"] }, {});
  assert.ok(problems.some((p) => p.field === "constructor" && p.problem === "required"), "a required prototype name is not 'present' just because objects have one");
});

test("F10 the personal-data filter: 10 or more digits in a row refused, ordinary names pass, 'secret key' refused but 'Secret Santa' passes", () => {
  for (const ok of ["Annual Day 2026 2026", "Q3 2025 2026 Bash", "Team Alpha 12345678", "Secret Santa", "Round 3 of 12"]) assert.equal(personalDataProblem(ok), null, ok);
  for (const bad of ["call 9876543210", "+91 98765 43210", "98765-43210", "(022) 2345 6789 0", "a@b.co", "my password is x", "the secret key is x", "otp 1234"]) assert.ok(personalDataProblem(bad), bad);
  assert.match(personalDataProblem("9876543210"), /Reword/);
});

test("F06 a flood of new callers cannot reset a caller who is already blocked (the table is never cleared)", () => {
  let t = 1_000_000; const lim = new RateLimiter({ key_minute: { max: 3, windowS: 60 } }, () => t, 200);
  for (let i = 0; i < 3; i++) assert.equal(lim.take("victim", "read"), null);
  assert.ok(lim.take("victim", "read"), "the victim is blocked");
  for (let i = 0; i < 1000; i++) lim.take(`attacker-${i}`, "read"); // five times more callers than the table holds
  assert.ok(lim.hits.size <= 200, `the table stays small: ${lim.hits.size}`);
  assert.ok(lim.take("victim", "read"), "the victim is STILL blocked after the flood");
  t += 61_000; assert.equal(lim.take("victim", "read"), null, "and free again once the minute is over");
  for (let i = 0; i < 1000; i++) lim.take(`late-${i}`, "read"); assert.ok(lim.hits.size <= 200);
});

test("F08 a game that belongs to someone else answers exactly like a game that does not exist", async () => {
  await H.h("reset");
  const a = await makeAccount(H); const b = await makeAccount(H);
  const mk = await G.act(b.orgKey, "create_game", { name: "Theirs", start_at: startAtIn(3 * 3600_000), max_players: 100 }, { headers: { "idempotency-key": idem() } });
  const theirs = mk.json.game_id, none = "CG-AI-00000000";
  const strip = (r) => JSON.stringify({ s: r.status, c: r.json.error?.code, m: r.json.error?.message, say: r.json.say_to_organizer, state: r.json.state, text: r.json.screen?.text });
  for (const id of ["game_status", "payment_status", "list_guests", "game_timeline", "cancel_game_preview"]) {
    const x = await G.call("GET", `${API}/tambola/actions/${id}`, { key: a.orgKey, query: { game_id: theirs } });
    const y = await G.call("GET", `${API}/tambola/actions/${id}`, { key: a.orgKey, query: { game_id: none } });
    assert.equal(strip(x), strip(y), `${id}: foreign and missing games look different`);
  }
  for (const id of ["announce", "change_settings"]) {
    const body = id === "announce" ? { text: "hello" } : { name: "Hijack" };
    const x = await G.act(a.orgKey, id, { game_id: theirs, ...body }); const y = await G.act(a.orgKey, id, { game_id: none, ...body });
    assert.equal(strip(x), strip(y), `${id}: foreign and missing games look different`);
  }
  assert.equal((await G.call("GET", `${API}/tambola/actions/game_status`, { key: b.orgKey, query: { game_id: theirs } })).json.state, "draft", "the owner still sees it");
});

test("F13 an oversize request is refused from its declared length, before any key check or game call", async () => {
  const before = gameCalls.length;
  const r = await G.call("POST", `${API}/tambola/actions/announce`, { key: "ctk_" + "a".repeat(48), body: { game_id: "ABCD1234", text: "x" }, headers: { "content-length": "99999999" } });
  assert.equal(r.status, 413); assert.equal(r.json.error.code, "body_too_large");
  assert.equal(gameCalls.length, before, "nothing went to the game");
});

test("F14 the Worker refuses to run unless the game's address is https; F19 preflight answers are cacheable; F16 only Corporate Tambola is named", async () => {
  const secret = "s".repeat(40);
  for (const origin of [undefined, "", "http://corporatetambola.com", "ftp://x", "corporatetambola.com"]) {
    const r = await worker.fetch(new Request("https://gw.test/healthz"), { GATEWAY_SECRET: secret, GAME_ORIGIN_TAMBOLA: origin });
    assert.equal(r.status, 503, String(origin)); assert.match(await r.text(), /https/);
  }
  const pre = await G.call("OPTIONS", `${API}/tambola/actions/check_key`);
  assert.equal(pre.status, 204); assert.equal(pre.headers.get("access-control-max-age"), "600");
  for (const f of ["ai.md", "llms.txt"]) assert.ok(!/Bingo|Snakes/.test(readGenerated(f)), `${f} names a game that has no adapter`);
});
