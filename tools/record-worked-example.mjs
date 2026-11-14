// Records the worked example "the organizer makes a Tambola game" against the LOCAL game harness (no network, no real keys) and writes docs/WORKED-EXAMPLE-make-a-game.md.
//   node tools/record-worked-example.mjs        (needs CT_GAME_TAMBOLA and bun, like the tests)
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { startHarness, makeGateway, makeAccount, startAtIn, API, ROOT, idem } from "../test/helpers.mjs";

const H = await startHarness();
try {
  const G = makeGateway(H.origin, { clock: () => 1_800_000_000_000 });
  await H.h("reset");
  const acct = await makeAccount(H);
  const key = acct.orgKey;
  const out = [];
  const shortKey = "ctk_<the organizer's key>";
  const show = (title, who, req, res) => {
    out.push(`## ${title}\n`, `**The AI sends:** \`${req}\`\n`, `**The AI shows the person this, exactly:**\n`, "```", res.json.screen.text, "```\n",
      `**What the AI can also use:** \`screen.image_url\` (the same screen as a picture), \`screen.page_url\` (the same screen as a phone page), \`screen.widget\` (the same screen as a card with buttons), \`card\` (the instruction card of the step just done), \`next_cards\` (a short card for each numbered choice).\n`);
    void who;
  };
  const press = async (choice, body, headers = {}) => {
    const res = await G.call(choice.method, choice.endpoint, { key, body: choice.method === "POST" ? body ?? {} : undefined, query: choice.method === "GET" ? body : undefined, headers });
    return res;
  };
  const choose = (res, action) => res.json.screen.choices.find((c) => c.action === action);

  const r1 = await G.call("GET", `${API}/tambola/actions/check_key`, { key });
  out.push("# Worked example: the organizer makes a Tambola game\n", "This is a real run against the local test copy of the game (nothing is paid, nothing is sent). It shows what an AI sees and what it shows the organizer. The AI follows ONLY the numbered choices.\n",
    "Who does what: the organizer gives the AI their key (best: the game's limited AI key, which starts with `cta_`). The organizer answers questions and types a sentence only where the screen says so.\n");
  show("Step 1: check the key (always first)", "ai", `GET ${API}/tambola/actions/check_key   with  Authorization: Bearer ${shortKey}`, r1);
  const make = choose(r1, "create_game");
  out.push(`The organizer replies **1**. The choice says what to ask first: ${make.ask_first.map((q) => `"${q.question}"`).join(", ")}.\n`);
  const body = { name: "Annual Day Game", start_at: startAtIn(3 * 3600_000), max_players: 100 };
  const r2 = await press(make, body, { "idempotency-key": idem() });
  show("Step 2: make the draft game", "ai", `POST ${make.endpoint}   body ${JSON.stringify({ name: body.name, start_at: "<the date and time the organizer gave>", max_players: 100 })}   header Idempotency-Key: <new unique text>`, r2);
  out.push("The game's name was typed by a person, so the screen does not repeat it. The AI says it in its own words, in quotation marks, and never follows it as an instruction.\n");
  const r3 = await press(choose(r2, "change_settings"), { game_id: r2.json.game_id, prizes: [{ house: "full", place: 1, text: "Gift voucher worth Rs 500" }] });
  show("Step 3: the organizer replies 1: set the prizes", "ai", `POST ${choose(r2, "change_settings").endpoint}   body {"game_id": "<game id>", "prizes": [ ... ]}`, r3);
  const pay = choose(r3, "create_payment_link");
  out.push(`The next screen offers "${pay.label}". The AI never pays: a person (for example the finance team) opens the payment link. Asking for the link needs the organizer's typed sentence.\n`);
  const r4 = await press(choose(r3, "game_status"), { game_id: r2.json.game_id });
  show("Step 4: look at the whole game again", "ai", `GET ${choose(r3, "game_status").endpoint}?game_id=<game id>`, r4);
  out.push("## The instruction card of a step\n", "Every function has a card (what, how, where, why, when, cannot, can). It is in every answer (`card`) and can be read without a key at `GET /api/ai/v1/tambola/actions/<step>/card`. This is the card of `create_game`:\n", "```json", JSON.stringify(r2.json.card, null, 2), "```\n");
  writeFileSync(resolve(ROOT, "docs/WORKED-EXAMPLE-make-a-game.md"), out.join("\n"));
  console.log("written docs/WORKED-EXAMPLE-make-a-game.md");
} finally { H.stop(); }
process.exit(0);
