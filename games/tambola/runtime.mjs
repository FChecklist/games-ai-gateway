// How each Corporate Tambola action is carried out: which game calls, in which order, with which fields.
// It may only use the game calls the action declares in adapter.mjs (`calls`); the engine refuses any other call.
// No Node-only APIs: this file also runs inside a Cloudflare Worker.
import adapter from "./adapter.mjs";

const STATUS_MAP = adapter.statusMap;

/** Game status text + clock -> gateway state. */
export function deriveState(summary, life, nowMs) {
  if (!summary || typeof summary.status !== "string") return "no_game";
  const hit = STATUS_MAP.find(([prefix]) => summary.status.startsWith(prefix));
  if (!hit) return "unknown";
  if (hit[1] !== "paid") return hit[1];
  if (typeof summary.startMs === "number" && nowMs < summary.startMs) return "scheduled";
  if (life && typeof life.endMs === "number" && nowMs >= life.endMs) return "ended";
  return life?.started === false && nowMs < (summary.startMs ?? 0) + 120_000 ? "scheduled" : "running";
}

const hex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
const tokenOf = (url) => String(url).match(/[?&]t=([0-9a-f]{48})$/)?.[1];
const rewardsOf = (prizes) => prizes.map((p) => (p.house === "full2" ? { pattern: "full", scope: "two_ticket", ordinal: p.place, text: p.text } : { pattern: p.house, scope: "ticket", ordinal: p.place, text: p.text }));

async function startRound(io, startAt) {
  const r = await io.must("schedule", { query: { at: startAt } });
  if (!r.json?.ok) throw io.refuse("start_time_not_allowed", r.json?.error ?? "That start time is not allowed.", { status: 409, recovery: ["Choose a start time in the future and at most 30 days ahead for a game that is not paid yet."] });
  return r.json;
}

export const runners = {
  async check_key(input, io) { return { result: { role: io.role } }; },

  async list_games(input, io) { return { result: (await io.must("history")).json }; },

  async team_overview(input, io) { return { result: (await io.must("team")).json }; },

  async plan_start_time(input, io) {
    const r = await io.call("schedule", { query: { at: input.start_at } });
    if (r.status >= 400) throw io.refuse("invalid_input", r.json?.error ?? "That start time cannot be used.", { status: 400 });
    return { result: r.json };
  },

  async create_game(input, io) {
    const sr = await startRound(io, input.start_at);
    // the id never contains text typed by a person (the name could be an attempt at prompt injection): CG-AI-<8 random hex>
    const game_id = input.game_id ?? `CG-AI-${hex(4)}`;
    const body = { id: game_id, startRound: sr.startRound, callSeconds: input.calling_speed_seconds ?? 9, cap: input.max_players, name: input.name, tickets: input.tickets ?? 1, rounds: input.rounds ?? 1 };
    const r = await io.must("create", { body });
    if (r.json?.existed) throw io.refuse("game_id_taken", "That game id is already used. Choose another id, or leave it empty so the system makes one.", { status: 409 });
    return { game_id, result: (await io.must("summary", { params: { game_id } })).json, say_key: "created" };
  },

  async game_status(input, io) { return { game_id: input.game_id, result: (await io.must("summary", { params: { game_id: input.game_id } })).json }; },

  async change_settings(input, io) {
    const body = {};
    if (input.name !== undefined) body.name = input.name;
    if (input.start_at !== undefined) body.startRound = (await startRound(io, input.start_at)).startRound;
    if (input.max_players !== undefined) body.cap = input.max_players;
    if (input.calling_speed_seconds !== undefined) body.callSeconds = input.calling_speed_seconds;
    if (input.tickets !== undefined) body.tickets = input.tickets;
    if (input.rounds !== undefined) body.rounds = input.rounds;
    if (input.tie_rule !== undefined) body.ties = input.tie_rule;
    if (input.prizes !== undefined) body.rewards = rewardsOf(input.prizes);
    await io.must("settings", { params: { game_id: input.game_id }, body });
    return { game_id: input.game_id, result: (await io.must("summary", { params: { game_id: input.game_id } })).json, say_key: "changed" };
  },

  async set_guest_invites(input, io) {
    if (input.on && (input.per_guest === undefined || input.categories === undefined)) throw io.refuse("invalid_input", "To switch invitations on, say how many people each guest may invite (per_guest) and which kinds of guests (categories).", { status: 400, recovery: ["Ask the organizer: how many people may each guest invite, and which kinds of guests?"] });
    const invites = input.on ? { on: true, per: input.per_guest, cats: input.categories } : { on: false, per: input.per_guest ?? 1, cats: input.categories ?? [] };
    await io.must("settings", { params: { game_id: input.game_id }, body: { invites } });
    return { game_id: input.game_id, result: (await io.must("summary", { params: { game_id: input.game_id } })).json, say_key: "changed" };
  },

  async create_payment_link(input, io) {
    const s = (await io.must("summary", { params: { game_id: input.game_id } })).json;
    const r = await io.must("paylink_create", { params: { game_id: input.game_id }, body: {} });
    return { game_id: input.game_id, result: { payment_link_url: r.json.url, expires_in_days: Math.round(((r.json.expiresMs - io.now()) / 86_400_000) * 10) / 10, price_inr: s.priceInr ?? null, pack_people: s.pack ?? null }, say_key: "paylink" };
  },

  async share_payment_link(input, io) {
    const s = (await io.must("summary", { params: { game_id: input.game_id } })).json;
    const price = s.priceInr != null ? `Rs ${Number(s.priceInr).toLocaleString("en-IN")}` : "the price shown on the payment page";
    const lines = [
      "Corporate Tambola: payment request",
      `Game: ${s.name || s.id}${s.startsAtIST ? ` (starts ${s.startsAtIST})` : ""}`,
      `Amount: ${price}${s.pack ? ` for up to ${s.pack} people` : ""}`,
      `Pay here: ${input.payment_link_url}`,
      "The link opens a payment page. The payment is made there by a person; the system and the AI assistant never pay. A newer link replaces this one.",
    ];
    return { game_id: input.game_id, result: { message_to_copy: lines.join("\n"), delivery: "Copy this message and send it yourself (e-mail, chat or WhatsApp). The system and the AI assistant send nothing." }, say_key: "share" };
  },

  async payment_status(input, io) {
    const s = (await io.must("summary", { params: { game_id: input.game_id } })).json;
    const out = { paid: !!s.paid, payment: s.payment, price_inr: s.priceInr ?? null };
    if (input.payment_link_url) {
      const t = tokenOf(input.payment_link_url);
      const r = await io.call("paylink_read", { params: { token: t } });
      out.link_status = r.status === 200 ? r.json.status : "unknown_link";
    }
    return { game_id: input.game_id, result: out };
  },

  async cancel_game_preview(input, io) { return { game_id: input.game_id, result: (await io.must("cancel_preview", { params: { game_id: input.game_id } })).json }; },

  async cancel_game(input, io) {
    const r = await io.must("cancel", { params: { game_id: input.game_id }, body: { confirmations: 3 } });
    return { game_id: input.game_id, result: r.json, say_key: "cancelled" };
  },

  async list_guests(input, io) {
    const r = await io.must("participants", { params: { game_id: input.game_id }, query: { limit: input.limit ?? 50, offset: input.offset ?? 0 } });
    return { game_id: input.game_id, result: r.json };
  },

  async game_results(input, io) { return { game_id: input.game_id, result: (await io.must("results", { params: { game_id: input.game_id } })).json }; },
  async list_prizes(input, io) { return { game_id: input.game_id, result: (await io.must("prizes", { params: { game_id: input.game_id } })).json }; },

  async mark_prize_given(input, io) {
    const r = await io.must("prizegiven", { params: { game_id: input.game_id }, body: { round: input.round, pattern: input.house === "full2" ? "full" : input.house, ordinal: input.place, seat: input.ticket, given: input.given } });
    return { game_id: input.game_id, result: r.json };
  },

  async announce(input, io) {
    const r = await io.must("announce", { params: { game_id: input.game_id }, body: { text: input.text } });
    return { game_id: input.game_id, result: r.json, say_key: "announced" };
  },

  async request_game_control(input, io) {
    const r = await io.must("control_request", { params: { game_id: input.game_id }, body: { action: input.action, ...(input.note ? { note: input.note } : {}) } });
    return { game_id: input.game_id, result: r.json, say_key: `control_${input.action}` };
  },

  async list_game_control_requests(input, io) { return { game_id: input.game_id, result: (await io.must("control_requests", { params: { game_id: input.game_id } })).json }; },
  async game_timeline(input, io) { return { game_id: input.game_id, result: (await io.must("life", { params: { game_id: input.game_id } })).json }; },
  async report_link_status(input, io) { return { game_id: input.game_id, result: (await io.must("reportlink", { params: { game_id: input.game_id } })).json }; },

  async erase_guest_data(input, io) {
    await io.must("summary", { params: { game_id: input.game_id } }); // proves the game exists and is this organizer's before anything is erased
    const r = await io.must("erase", { params: { game_id: input.game_id }, body: {} });
    return { game_id: input.game_id, result: r.json, say_key: "erased" };
  },

  async clone_game(input, io) {
    await io.must("summary", { params: { game_id: input.game_id } }); // proves the game exists and is this organizer's before anything is copied
    const body = {};
    if (input.start_at !== undefined) body.startRound = (await startRound(io, input.start_at)).startRound;
    const r = await io.must("clone", { params: { game_id: input.game_id }, body }); // never withPeople: the guest list is personal data
    const newId = r.json.id;
    const s = (await io.must("summary", { params: { game_id: newId } })).json;
    return { game_id: newId, result: { ...s, cloned_from: input.game_id, needs_start_time: !!r.json.needsStart, copied: Array.isArray(r.json.copied) ? r.json.copied.length : 0 }, say_key: r.json.needsStart ? "cloned_pending" : "cloned" };
  },

  async retire_team_member(input, io) {
    const r = await io.must("team_retire", { body: { id: input.team_ref } });
    return { result: r.json, say_key: "retired" };
  },
};

/** One plain sentence for the organizer, built only from fixed words and numbers (never from text typed by people). */
export function say(actionId, state, ctx = {}) {
  const k = ctx.say_key;
  const T = {
    created: "The draft game is saved. Nobody can see it and nothing is paid. Next: check the details with the organizer, set the prizes, then make the payment link.",
    changed: "The change is saved. Read the summary back to the organizer to be sure it is what they want.",
    paylink: "The payment link is ready. Give it to the person who will pay (for example the finance team). The AI never pays. The game starts by itself at its start time once the payment is confirmed.",
    share: "Here is a message the organizer can copy and send themself. The system sends nothing.",
    cancelled: "The game is cancelled. If it had been paid, the payment stays as credit for the next game (no refunds).",
    announced: "The message is now shown on every guest's phone.",
    control_pause: "The request to pause is filed. The organizer must approve it in their own console: only their browser can do it.",
    control_resume: "The request to resume is filed. The organizer must approve it in their own console.",
    control_stop: "The request to stop is filed. The organizer must approve it in their own console. Until then the game keeps running.",
    cloned: "A new draft game was made with the same settings and prizes. It has a new game id. Nothing is paid and guests cannot see it. Next: check it with the organizer, then the payment link.",
    cloned_pending: "A new draft game was made with the same settings and prizes, under a new game id. It has no start time yet, so it cannot be paid. Ask the organizer for the date and time and set it with change_settings.",
    retired: "The team member is retired: their key stopped working at once. If they should come back, the organizer adds them again in the console.",
    erased: "All guest names, numbers and technical records for this game are erased. Winner records stay.",
  };
  if (k && T[k]) return T[k];
  const S = {
    no_game: "No game is chosen yet. Ask the organizer for the date, time and size of the game, or pick one of their games.",
    draft: "The game is a free draft. Nothing is paid. Next: prizes, then the payment link.",
    awaiting_payment: "The game is waiting for payment. It will not start until a person pays on the payment page.",
    scheduled: "The game is paid and will start by itself at its start time.",
    running: "The game is being played. Numbers and winners are decided by the software.",
    ended: "The game is over. Guest data is erased by the system within 24 hours of the end.",
    cancelled: "The game was cancelled by the organizer.",
    did_not_start: "The game did not start because nobody paid in time. Guest data was erased. A new game can be made.",
    unknown: "The game is in a state this gateway does not know. Do not guess: ask the organizer to open the console.",
  };
  return S[state] ?? S.unknown;
}
