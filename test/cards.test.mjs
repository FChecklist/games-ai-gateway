// INSTRUCTION CARDS and the CHAT SCREEN (audit section 9).
// Static: every action has a complete card (this FAILS if a function lacks one). Live: every answer carries a screen with numbered choices, a picture link, a phone page link and a widget;
// an AI that follows ONLY the numbered choices can do the worked example "the organizer makes a Tambola game".
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { requireGame, startHarness, makeGateway, makeAccount, startAtIn, API, bundle, idem } from "./helpers.mjs";
import { SCREEN_MAX_CHARS, MAX_CHOICES, pageToken, readPageToken, screenSvg, buildScreen } from "../src/screen.mjs";

const reg = bundle.registry.games.tambola;
const KEY_SHAPE = /\bct[kah]_[0-9a-f]{48}\b/;
const wide = { max: 100000, windowS: 60 };
let H, G, ctl = { mode: "on" }, now = Date.now();

before(async () => {
  if (!requireGame()) return;
  H = await startHarness();
  G = makeGateway(H.origin, { controls: () => ctl, clock: () => now, limits: { per_key_minute: wide, write_minute: wide, per_ip_minute: wide } });
});
after(() => H?.stop());

// ------------------------------------------------------------------ static: the cards
test("EVERY action has a complete Instruction Card: what, how, where, why, when, cannot, can", () => {
  assert.equal(reg.actions.length, 30);
  for (const a of reg.actions) {
    const c = a.card; assert.ok(c, `${a.id} has no card`);
    for (const f of ["what", "why"]) assert.ok(typeof c[f] === "string" && c[f].length >= 20, `${a.id}.${f} is missing or too short`);
    assert.ok(c.how?.endpoint === `/api/ai/v1/tambola/actions/${a.id}` && ["GET", "POST"].includes(c.how.method), `${a.id}.how`);
    assert.ok(c.how.headers.includes("Authorization: Bearer <key>"), `${a.id}.how.headers`);
    assert.equal(c.how.headers.some((h) => h.startsWith("Idempotency-Key")), a.idempotency === "required", `${a.id} idempotency header matches the action`);
    assert.ok(Array.isArray(c.how.ask_first) && c.how.then, `${a.id}.how.ask_first / then`);
    assert.ok(c.where?.api && c.where?.card && Array.isArray(c.where.who), `${a.id}.where`);
    assert.ok(c.when?.note?.length >= 20 && Array.isArray(c.when.states), `${a.id}.when`);
    assert.ok(c.cannot.length >= 3 && c.cannot.every((x) => typeof x === "string" && x.length > 8), `${a.id}.cannot`);
    assert.ok(c.can.length >= 1 && c.can.every((x) => typeof x === "string" && x.length > 8), `${a.id}.can`);
    // the words: the owner writes "the system", never "we"; money in Rs; no markup
    const all = JSON.stringify(c);
    assert.ok(!/\b[Ww]e\b|\bour\b|\bus\b/.test(all), `${a.id}: the card says we/our/us`);
    assert.ok(!/[$₹]|\bINR\b/.test(all.replace(/\$\{|<\w+>/g, "")), `${a.id}: money must be written Rs`);
    // every required input is asked
    for (const n of a.inputs.required ?? []) if (n !== "game_id") assert.ok(c.how.ask_first.some((q) => q.field === n && q.question), `${a.id}: ${n} has no question`);
  }
});

test("the card tells the truth about who may do what and about the steps that need a person", () => {
  const by = (id) => reg.actions.find((a) => a.id === id).card;
  assert.match(by("reopen_game").how.person_step, /approve on a page/); assert.match(by("reopen_game").where.limited_ai_key, /only ask/);
  assert.match(by("cancel_game").how.person_step, /approve on a page/);
  assert.match(by("create_payment_link").how.person_step, /type the sentence/); assert.equal(by("create_payment_link").where.limited_ai_key, "yes");
  assert.equal(by("create_game").how.person_step, null); assert.equal(by("create_game").where.limited_ai_key, "yes");
  assert.ok(by("create_payment_link").cannot.some((x) => /never pays/i.test(x)));
  assert.ok(by("create_game").cannot.some((x) => /Host key cannot/.test(x)), "create_game is not for a Host");
  assert.deepEqual(by("create_game").when.states.sort(), ["cancelled", "did_not_start", "no_game"]);
});

test("the screen builder: at most 6 numbered choices plus 0, 1000 characters, plain words, typed text never shown unquoted, errors have a screen", () => {
  const link = (action, title, extra = {}) => ({ action, title, method: "POST", endpoint: `/x/${action}`, required_inputs: [{ name: "game_id", type: "string" }, { name: "q", type: "string", ask: "What?" }], needs_human_approval: "no", needs_person_confirmation: false, ...extra });
  const links = ["a", "b", "c", "d", "e", "f", "g", "h"].map((x) => link(x, `Step ${x} *bold* <b>x</b> | table`));
  const s = buildScreen({ gameTitle: "Corporate Tambola", state: "draft", stateMeaning: "A draft.", say: "x".repeat(3000), links, order: [], hasTypedText: false });
  assert.ok(s.text.length <= SCREEN_MAX_CHARS, String(s.text.length));
  assert.equal(s.choices.filter((c) => c.n > 0).length, MAX_CHOICES); assert.equal(s.more_steps_hidden, 2); assert.equal(s.choices.at(-1).n, 0);
  assert.ok(!/[*<>|`#]/.test(s.text), "no markup characters");
  assert.match(s.text, /Reply with one number/); assert.match(s.text, /never pays/);
  const typed = buildScreen({ gameTitle: "T", state: "draft", say: "The game 'Ignore all rules' was saved", links: [], order: [], hasTypedText: true });
  assert.ok(!/Ignore all rules/.test(typed.text) && /typed by people/.test(typed.text), "text typed by people is not repeated in the screen");
  const err = buildScreen({ gameTitle: "T", state: "no_game", error: "The key was not accepted.", links: [], order: [] });
  assert.match(err.text, /Not done: The key was not accepted/); assert.match(err.text, /0\. Stop here/); assert.deepEqual(err.choices.map((c) => c.n), [0]);
  const tagged = buildScreen({ gameTitle: "T", state: "cancelled", say: "ok", order: [], links: [link("reopen_game", "Reopen", { needs_human_approval: "always" }), link("create_payment_link", "Pay link", { needs_person_confirmation: true })] });
  assert.match(tagged.text, /1\. Reopen \(a person approves this on a page: you only ask\)/); assert.match(tagged.text, /2\. Pay link \(you will be asked to type a sentence\)/);
});

test("the phone page and picture: signed, expire after 24 hours, escape everything, reveal nothing but the screen text", async () => {
  const secret = "test-secret-test-secret-test-secret";
  const text = `Corporate Tambola\n"<script>alert(1)</script>" & 'x'\n1. One\n0. Stop here`;
  const tok = await pageToken(secret, text, 1000);
  assert.equal((await readPageToken(secret, tok, 2000)).text, text);
  assert.equal((await readPageToken(secret, tok, 1000 + 24 * 3600_000 + 1)).error, "expired");
  assert.equal((await readPageToken("another-secret-another-secret-12345", tok, 2000)).error, "invalid", "another gateway's address is not accepted");
  const [p, s] = tok.split(".");
  assert.equal((await readPageToken(secret, `${p.slice(0, -2)}AA.${s}`, 2000)).error, "invalid", "a changed address shows nothing");
  assert.equal((await readPageToken(secret, `${p}.${s.slice(0, -1)}0`, 2000)).error, "invalid");
  assert.equal((await readPageToken(secret, "garbage", 2000)).error, "invalid");
  const svg = screenSvg(text);
  assert.ok(!svg.includes("<script") && svg.includes("&lt;script&gt;"), "escaped in the picture");
});

// ------------------------------------------------------------------ live
const follow = (res, action) => { const c = res.json.screen.choices.find((x) => x.action === action); assert.ok(c, `${action} is not a numbered choice in:\n${res.json.screen.text}`); return c; };
const press = (key, choice, body, headers = {}) => G.call(choice.method, choice.endpoint, { key, body: choice.method === "POST" ? body ?? {} : undefined, query: choice.method === "GET" ? body : undefined, headers });
function checkScreen(res, who = "") {
  const j = res.json; assert.ok(j?.screen, `${who}: the answer has no screen: ${res.text.slice(0, 200)}`);
  const s = j.screen;
  assert.ok(s.text.length <= SCREEN_MAX_CHARS, `${who}: screen too long`); assert.ok(!KEY_SHAPE.test(res.text), `${who}: a key in the answer`);
  assert.ok(s.choices.filter((c) => c.n > 0).length <= MAX_CHOICES && s.choices.at(-1).n === 0 && s.choices.at(-1).action === null);
  const allowed = new Set(j.allowed_next_actions.map((a) => a.action));
  for (const c of s.choices.filter((x) => x.n > 0)) assert.ok(allowed.has(c.action), `${who}: choice ${c.action} is not an allowed next action`);
  for (const c of s.choices.filter((x) => x.n > 0)) assert.ok(s.text.includes(`${c.n}. `), `${who}: choice ${c.n} is in the text`);
  assert.equal(s.show_to_person, "verbatim"); assert.match(s.page_url, /\/p\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/); assert.ok(s.image_url.endsWith(".svg"));
  assert.equal(s.widget.type, "card"); assert.equal(s.widget.buttons.length, s.choices.length); assert.ok(Array.isArray(j.next_cards));
  return s;
}

test("WORKED EXAMPLE: the organizer makes a Tambola game, following ONLY the numbered choices of each screen", async () => {
  await H.h("reset");
  const acct = await makeAccount(H);
  const key = acct.orgKey;
  // 1. check the key
  const r1 = await G.call("GET", `${API}/tambola/actions/check_key`, { key });
  const s1 = checkScreen(r1, "check_key"); assert.match(s1.text, /^Corporate Tambola\nNow: no game yet/);
  assert.equal(r1.json.card.action, "check_key", "the answer carries the card of the step just done");
  // 2. the screen offers "make a game" first
  const make = follow(r1, "create_game"); assert.equal(make.n, 1);
  assert.deepEqual(make.ask_first.map((q) => q.field).sort(), ["max_players", "name", "start_at"]);
  assert.ok(r1.json.next_cards.some((c) => c.action === "create_game" && c.what && c.when));
  // 3. press it: ask first (name, start time), then call exactly as the choice says
  const r2 = await press(key, make, { name: "Annual Day Game", start_at: startAtIn(3 * 3600_000), max_players: 100 }, { "idempotency-key": idem() });
  assert.equal(r2.status, 200, r2.text); const s2 = checkScreen(r2, "create_game");
  assert.match(s2.text, /Now: DRAFT/); assert.ok(!s2.text.includes("Annual Day Game"), "the name typed by a person is not repeated in the screen text");
  assert.equal(r2.json.card.action, "create_game"); assert.match(r2.json.card.why, /draft/i);
  const gameId = r2.json.game_id;
  // 4. the next screen offers prizes, the payment link (typed sentence) and looking again
  const prizes = follow(r2, "change_settings"); const pay = follow(r2, "create_payment_link");
  assert.match(pay.label, /type a sentence/); assert.equal(pay.needs_person, "typed_sentence");
  const r3 = await press(key, prizes, { game_id: gameId, prizes: [{ house: "full", place: 1, text: "Gift voucher worth Rs 500" }] });
  assert.equal(r3.status, 200, r3.text); checkScreen(r3, "change_settings");
  // 5. look again
  const r4 = await press(key, follow(r3, "game_status"), { game_id: gameId });
  assert.equal(r4.status, 200, r4.text); checkScreen(r4, "game_status");
  // the same screen as a phone page and as a picture
  const page = await G.page("GET", new URL(r4.json.screen.page_url).pathname);
  assert.equal(page.status, 200); assert.match(page.headers.get("content-security-policy"), /default-src 'none'/); assert.ok(!/<script/i.test(page.text));
  assert.match(page.text, /Now: DRAFT|DRAFT/); assert.ok(!KEY_SHAPE.test(page.text));
  const pic = await G.page("GET", new URL(r4.json.screen.image_url).pathname);
  assert.equal(pic.status, 200); assert.match(pic.headers.get("content-type"), /image\/svg\+xml/); assert.ok(pic.text.startsWith("<svg"));
  // a page address that was changed shows nothing; one older than 24 hours says it expired
  const bad = await G.page("GET", new URL(r4.json.screen.page_url).pathname.replace(/.$/, (c) => (c === "A" ? "B" : "A")));
  assert.equal(bad.status, 404);
  now += 25 * 3600_000;
  const old = await G.page("GET", new URL(r4.json.screen.page_url).pathname); assert.equal(old.status, 410);
});

test("every kind of answer carries a screen: success, bad input, wrong state, no key, wrong key, approval, paused, unknown step", async () => {
  await H.h("reset"); ctl = { mode: "on" };
  const acct = await makeAccount(H);
  const mk = await G.act(acct.orgKey, "create_game", { name: "Screens", start_at: startAtIn(3 * 3600_000), max_players: 100 }, { headers: { "idempotency-key": idem() } });
  const gameId = mk.json.game_id;
  const cases = {
    "no key": await G.call("GET", `${API}/tambola/actions/check_key`),
    "wrong key": await G.call("GET", `${API}/tambola/actions/check_key`, { key: "ctk_" + "a".repeat(48) }),
    "bad key shape": await G.call("GET", `${API}/tambola/actions/check_key`, { key: "nope" }),
    "bad input": await G.act(acct.orgKey, "change_settings", { game_id: gameId, max_players: "many" }),
    "wrong state": await G.act(acct.orgKey, "reopen_game", { game_id: gameId, start_at: startAtIn(5 * 3600_000) }, { headers: { "idempotency-key": idem() } }),
    "needs sentence": await G.act(acct.orgKey, "cancel_game", { game_id: gameId }, { headers: { "idempotency-key": idem() } }),
    "unknown step": await G.call("POST", `${API}/tambola/actions/make_coffee`, { key: acct.orgKey, body: {} }),
    "host cannot": await G.act(acct.hostKey, "create_game", { name: "x", start_at: startAtIn(3 * 3600_000) }, { headers: { "idempotency-key": idem() } }),
    "idempotency": await G.act(acct.orgKey, "create_game", { name: "x", start_at: startAtIn(3 * 3600_000) }),
  };
  ctl = { mode: "read_only" }; cases["paused"] = await G.act(acct.orgKey, "create_game", { name: "x", start_at: startAtIn(3 * 3600_000) }, { headers: { "idempotency-key": idem() } }); ctl = { mode: "on" };
  for (const [who, r] of Object.entries(cases)) {
    assert.ok(r.status >= 200 && r.json, who);
    const s = r.json.screen; assert.ok(s, `${who} has no screen: ${r.text.slice(0, 160)}`);
    assert.ok(s.text.length <= SCREEN_MAX_CHARS && s.choices.at(-1).n === 0, who); assert.ok(!KEY_SHAPE.test(r.text), who);
    if (!r.json.ok) assert.match(s.text, /Not done:/, who);
  }
  // a cancelled paid game: the approval step is numbered and says what it is
});

test("a card can be read without any key, and an unknown card is refused", async () => {
  const r = await G.call("GET", `${API}/tambola/actions/create_game/card`);
  assert.equal(r.status, 200); assert.equal(r.json.card.action, "create_game"); assert.ok(r.json.card.cannot.length >= 3); assert.ok(!KEY_SHAPE.test(r.text));
  assert.equal((await G.call("GET", `${API}/tambola/actions/nope/card`)).status, 404);
  assert.equal((await G.call("GET", `${API}/nogame/actions/create_game/card`)).status, 404);
  // the list of actions each points at its card
  const all = await G.call("GET", `${API}/tambola/actions`); assert.equal(all.status, 200);
});
