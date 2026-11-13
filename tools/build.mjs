// BUILD THE REGISTRY. Pure function: (adapter + content + the game's source facts + the game's constants + the access probe) -> registry.
// Everything it writes is derived from the game's own code or from the adapter. It FAILS (throws) when the adapter and the game disagree,
// for example: a route the adapter uses is gone, an action is allowed for a role the game refuses, an enum no longer matches the game.
import { fingerprintRoute, extractGlobals, extractBlock, statusStrings, normalize, extractRouteInventory, canonicalPattern } from "../games/tambola/extract.mjs";
import { limits, doNotGlobal, errorCatalog, envelopeFields } from "./global-content.mjs";

const clone = (x) => JSON.parse(JSON.stringify(x));
/** The owner writes "the system", never "we": the game's own sentences are carried over word for word except for that. */
export const plain = (t) => String(t).replace(/\bWe\b/g, "The system").replace(/\bwe\b/g, "the system").replace(/\bOur\b/g, "The system's").replace(/\bour\b/g, "the system's").replace(/\bus\b/g, "the system");
const inr = (n) => `Rs ${Number(n).toLocaleString("en-IN")}`;
export const GENERATOR_VERSION = 1;

/** Replace {{name}} inside text; a string that is exactly one {{name}} may become a list or a number. */
export function resolve(value, vars, where = "") {
  if (typeof value === "string") {
    const whole = value.match(/^\{\{([a-z_]+)\}\}$/);
    if (whole && !value.includes(":")) { if (!(whole[1] in vars)) throw new Error(`Unknown placeholder {{${whole[1]}}} in ${where}`); return vars[whole[1]]; }
    return value.replace(/\{\{([a-z_]+(?::[a-zA-Z0-9_.]+)?)\}\}/g, (m, k) => { if (!(k in vars)) throw new Error(`Unknown placeholder ${m} in ${where}`); return String(vars[k]); });
  }
  if (Array.isArray(value)) return value.map((v, i) => resolve(v, vars, `${where}[${i}]`));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v, vars, `${where}.${k}`)]));
  return value;
}

export function buildRegistry({ adapter, content, sources, facts, probe }) {
  const gid = adapter.id;
  const globals = extractGlobals(sources);
  const problems = [];
  const fail = (m) => problems.push(m);

  // ---------------------------------------------------------------- routes: fingerprints of the game's own source blocks
  const routes = {};
  for (const [name, r] of Object.entries(adapter.routes)) {
    const src = sources[r.file];
    let fp;
    try { fp = fingerprintRoute(src, { start: r.start, back: r.back }); } catch (e) { fail(`route ${name}: ${e.message}`); continue; }
    routes[name] = { method: r.method, path: r.path, source: { file: r.file, start: r.start, ...(r.back ? { back: r.back } : {}) }, ...fp, observed_access: probe[name] ?? null };
    if (!probe[name]) fail(`route ${name}: no probe result (run the access probe)`);
  }
  if (problems.length) throw Object.assign(new Error("GENERATION FAILED: " + problems.join(" | ")), { problems }); // a missing route block: stop here, the checks below need every route
  const summaryBlock = extractBlock(sources.worker, adapter.routes.summary.start).text;
  const statuses = statusStrings(summaryBlock);

  // ---------------------------------------------------------------- game-wide checks
  if (adapter.actions.some((a) => JSON.stringify(a).includes('"^[A-Za-z0-9_-]{4,40}$"')) && globals.game_id_regex.replace(/^\/|\/$/g, "") !== "^[A-Za-z0-9_-]{4,40}$") fail(`game id rule changed in the game: ${globals.game_id_regex}`);
  for (const s of statuses) if (!adapter.statusMap.some(([p]) => s.startsWith(p))) fail(`the game has a status text with no state mapping: "${s}"`);
  for (const [p] of adapter.statusMap) if (!statuses.some((s) => s.startsWith(p))) fail(`state mapping "${p}" matches no status text of the game any more`);

  // ---------------------------------------------------------------- every route of the game is either used or consciously excluded
  const inventory = extractRouteInventory(sources);
  const usedPaths = new Set(Object.values(adapter.routes).map((r) => r.path.replace("{game_id}", "{id}")));
  const usedExact = new Set(Object.values(adapter.routes).map((r) => r.method + " " + r.path));
  const ex = adapter.policy;
  const classify = (path) => (usedPaths.has(path) ? "used" : ex.excluded_prefixes.find(([p]) => path.startsWith(p))?.[1] ?? null);
  const classified = { exact: {}, patterns: {}, engagement_actions: {} };
  for (const r of inventory.exact) { const [m, path] = r.split(" "); const c = usedExact.has(r) ? "used" : classify(path); if (!c) fail(`NEW GAME ROUTE not classified: ${r}. Decide: use it in an action or add it to policy.excluded_prefixes with a reason.`); classified.exact[r] = c ?? "UNCLASSIFIED"; void m; }
  for (const p of inventory.patterns) { const cp = canonicalPattern(p); const c = cp === "/api/z/{id}/{x}" ? "engagement actions (classified one by one below)" : classify(cp); if (!c) fail(`NEW GAME ROUTE PATTERN not classified: ${p} (as ${cp})`); classified.patterns[p] = c ?? "UNCLASSIFIED"; }
  for (const name of globals.action_list) {
    const used = Object.values(adapter.routes).some((r) => r.path === `/api/z/{game_id}/${name}`);
    const c = used ? "used" : ex.excluded_actions[name] ?? null;
    if (!c) fail(`NEW GAME ACTION not classified: /api/z/{id}/${name}. Decide: use it in an action or add it to policy.excluded_actions with a reason.`);
    classified.engagement_actions[name] = c ?? "UNCLASSIFIED";
  }
  for (const name of Object.keys(ex.excluded_actions)) if (!globals.action_list.includes(name)) fail(`policy.excluded_actions lists "${name}" which the game no longer has: remove it.`);

  // ---------------------------------------------------------------- placeholders from the game's constants
  const packs = facts.packs;
  const maxPack = Math.max(...packs.map((p) => p.people));
  const houses = facts.prize_houses.map((h) => h.id).filter((id) => id !== "full2");
  const vars = {
    houses, invite_categories: facts.invite_categories, max_invites_per_person: facts.max_invites_per_person, max_pack_people: maxPack,
    max_hosts: globals.max_hosts, max_rounds: facts.max_rounds, max_drafts: facts.max_drafts, draft_days: facts.draft_days, max_ahead_days: facts.max_ahead_days,
    paylink_ttl_days: facts.paylink_ttl_days, demo_cap: facts.demo_cap,
    call_gaps: globals.call_gaps_seconds.join(", ").replace(/, (\d+)$/, " or $1"),
  };
  const speedEnum = adapter.actions.find((a) => a.id === "create_game").inputs.properties.calling_speed_seconds.enum;
  if (JSON.stringify(speedEnum) !== JSON.stringify(globals.call_gaps_seconds)) fail(`call speeds in the adapter ${JSON.stringify(speedEnum)} differ from the game ${JSON.stringify(globals.call_gaps_seconds)}`);

  // ---------------------------------------------------------------- actions
  const actions = adapter.actions.map((a0) => {
    const a = clone(a0);
    a.inputs = { type: "object", ...resolve(a.inputs, vars, `action ${a.id}.inputs`) }; // top level is always a strict object: unknown fields are refused
    a.example = resolve(a.example ?? {}, { ...vars, game_id: "{{game_id}}", start_at: "{{start_at}}", payment_link_url: "{{payment_link_url}}" }, `action ${a.id}.example`);
    a.example = JSON.parse(JSON.stringify(a.example)); // placeholders for the game_id etc. stay as {{...}} until used
    if (a.confirm) a.confirm = resolve(a.confirm, vars, `action ${a.id}.confirm`);
    a.idempotency = a.idempotency ?? "none";
    a.do_not = a.do_not ?? [];
    a.game_calls = a.calls.map((c) => ({ call: c, method: routes[c]?.method, path: routes[c]?.path }));
    for (const c of a.calls) if (!routes[c]) fail(`action ${a.id} uses undeclared route ${c}`);
    return a;
  });
  const byId = Object.fromEntries(actions.map((a) => [a.id, a]));

  // ---------------------------------------------------------------- the safety cross-checks against the game's real behaviour
  const credOf = { organizer: "organizer", host: "host_link" };
  const notFoundOk = new Set(["prizegiven"]); // a 404 "no such reward" still means the key was accepted
  const hostSet = new Set(globals.host_actions);
  const forbiddenRe = new RegExp(globals.ai_forbidden_regex.slice(1, globals.ai_forbidden_regex.lastIndexOf("/")));
  const usedRoutes = new Set();
  for (const a of actions) {
    for (const role of a.roles) {
      for (const c of a.calls) {
        const obs = routes[c]?.observed_access?.[credOf[role]];
        if (obs === undefined) continue;
        const denied = obs === 401 || obs === 403 || (obs === 404 && !notFoundOk.has(c) && !["summary", "participants", "prizes", "life", "reportlink", "results", "control_request", "control_requests", "announce", "paylink_create", "settings", "cancel", "cancel_preview", "erase"].includes(c));
        if (obs === 401 || obs === 403 || (obs === 404 && !notFoundOk.has(c))) fail(`action ${a.id}: the game answers ${obs} for a ${role} key on ${c}. The adapter must not offer it to ${role}.`);
        void denied;
      }
    }
    for (const c of a.calls) usedRoutes.add(c);
    if (a.kind === "write" && !a.roles.includes("host")) {
      for (const c of a.calls.filter((x) => routes[x].method !== "GET")) {
        const obs = routes[c]?.observed_access?.host_link;
        if (obs !== 401 && obs !== 403) fail(`action ${a.id} is organizer-only but the game lets a host (link) call ${c} (answered ${obs}). Review before offering it.`);
      }
    }
    if (a.roles.includes("host")) {
      for (const c of a.calls) {
        const m = routes[c].path.match(/^\/api\/z\/\{game_id\}\/([a-z-]+)(?:\/|$)/);
        if (m && m[1] !== "control" && !hostSet.has(m[1])) fail(`action ${a.id} (host) uses /${m[1]}, which the game does not allow a Host through an AI link (HOST_ACTIONS = ${globals.host_actions.join(", ")}).`);
      }
    }
    // payment and other "AI may never" areas of the game must be named exceptions
    for (const c of a.calls) {
      const p = routes[c].path.replace("{game_id}", "X").replace("{token}", "0".repeat(48));
      if (forbiddenRe.test(p) && !a.ai_forbidden_exception && !["paylink_read"].includes(c)) fail(`action ${a.id}: ${p} is in the game's list of things an AI may not do, and the adapter gives no exception with a reason.`);
      if (/^\/api\/(checkout|payments|credit|org\/(close|keys|ai))|pay-with-credit|\/publish$|\/checkout$|\/forget$|\/settle$/.test(p)) fail(`action ${a.id}: ${p} is a payment, account or publishing route. The gateway must never call it.`);
    }
    for (const s of a.enforce_states ?? []) if (!(s in adapter.states)) fail(`action ${a.id}: unknown state ${s}`);
  }
  for (const name of Object.keys(routes)) if (!usedRoutes.has(name) && name !== "whoami") fail(`route ${name} is declared but no action uses it`);

  // ---------------------------------------------------------------- states and hypermedia table
  for (const [st, perRole] of Object.entries(adapter.stateActions)) {
    if (!(st in adapter.states)) fail(`stateActions has unknown state ${st}`);
    for (const [role, ids] of Object.entries(perRole)) for (const id of ids) {
      if (!byId[id]) fail(`state ${st}/${role}: unknown action ${id}`);
      else if (!byId[id].roles.includes(role)) fail(`state ${st}: action ${id} is listed for ${role} but the action is not for that role`);
    }
  }
  for (const a of actions) if (a.id !== "check_key" && !Object.values(adapter.stateActions).some((per) => Object.values(per).some((ids) => ids.includes(a.id)))) fail(`action ${a.id} can never be reached from any state`);
  for (const a of actions) for (const s of a.enforce_states ?? []) { /* paid-only steps are listed under scheduled etc. */ void s; }

  // ---------------------------------------------------------------- facts text, conflicts, lists
  const fact = (n) => plain(facts.facts.find((f) => f.n === n)?.say ?? (fail(`game fact ${n} missing`), ""));
  const titles = (role) => actions.filter((a) => a.roles.includes(role) && a.id !== "check_key").map((a) => a.title.charAt(0).toLowerCase() + a.title.slice(1));
  const detected = [];
  const f8 = fact(8);
  const phraseMap = [["make a pay link", "create_payment_link"], ["cancel a game", "cancel_game"], ["erase data", "erase_guest_data"], ["pause or stop the game", "request_game_control"]];
  for (const [phrase, actionId] of phraseMap) if (f8.includes(phrase) && byId[actionId]) detected.push({ fact: 8, phrase, action: actionId });
  const known = content.knownFactConflicts.map(({ fact: f, phrase, action }) => ({ fact: f, phrase, action }));
  const key = (c) => `${c.fact}|${c.phrase}|${c.action}`;
  for (const c of detected) if (!known.some((k) => key(k) === key(c))) fail(`NEW CONFLICT between the game's public fact ${c.fact} ("${c.phrase}") and the gateway action ${c.action}. Record the owner's decision in content.mjs (knownFactConflicts) or remove the action.`);
  for (const k of known) if (!detected.some((c) => key(c) === key(k))) fail(`The conflict "${k.phrase}" is recorded as known but no longer exists: update content.mjs.`);
  const conflictText = detected.length === 0 ? "Yes. The game's public facts and this gateway agree." :
    `Not completely. The game's public fact 8 says the AI assistant cannot ${detected.map((c) => c.phrase).join(", ")}. That sentence describes the game's own AI link. Through this gateway, with the organizer's own key, the AI can make the payment link, can cancel a game that has not started, can erase guest data when the game is over and can file a request to pause or stop, but only after the organizer has agreed and typed the confirmation sentence the system shows (the AI never pays, never publishes, and never chooses winners). The owner has to decide whether to change the public fact or to remove these steps (see the owner decisions).`;

  const notes = adapter.commonNotes;
  const cannotList = [
    "pay for anything (the AI can create the payment link, but a person pays on the payment page)",
    "publish a game (it needs the organizer's own e-mail, mobile number and tick-boxes)",
    "choose, change or predict winners, numbers or tickets (the software decides)",
    "see or send guests' names, mobile numbers or e-mails",
    "load guest lists or add hosts or co-hosts (they need personal data, so the organizer does it in the console)",
    "pause or stop a running game by itself (it can only file a request that the organizer approves in the console)",
    "call numbers or claim prizes for anyone (the software and the guests' phones do that)",
    "close the organizer's account or handle their keys",
  ].join("; ");
  Object.assign(vars, {
    price_table: `Up to ${packs.map((p) => `${p.people} people: ${inr(p.price_inr)}`).join("; ")}.`,
    gst_note: facts.gst_on ? "GST is added on top of these prices." : "No GST is charged.",
    houses_table: facts.prize_houses.map((h) => `${h.id} (${h.label}): ${h.how} Up to ${h.max} winner${h.max === 1 ? "" : "s"}.`).join(" "),
    can_organizer: titles("organizer").join(", "), can_host: titles("host").join(", "),
    cannot_list: `The AI cannot ${cannotList}.`, fact_conflicts: conflictText,
    start_end: `${notes.start_game.note} ${notes.end_game.note}`,
    not_supported: Object.entries(notes).filter(([, v]) => v.support !== "automatic" && v.support !== "request").map(([, v]) => v.note.replace("{{max_hosts}}", String(globals.max_hosts))).join(" "),
    error_table: errorCatalog.map((e) => `${e.code}: ${e.todo}`).join(" "),
  });
  for (let n = 1; n <= facts.facts.length; n++) vars[`fact:${n}`] = fact(n);
  for (const a of actions) for (const [f, p] of Object.entries(a.inputs.properties ?? {})) if (p.ask) vars[`ask:${a.id}.${f}`] = p.ask;

  // ---------------------------------------------------------------- playbooks (every step must name a real action the role may use)
  const playbooks = content.playbooks.map((pb) => {
    const steps = pb.steps.map((s) => {
      if (s.action) {
        const a = byId[s.action];
        if (!a) fail(`playbook ${pb.id} step ${s.n}: unknown action ${s.action}`);
        else if (!a.roles.includes(pb.who) && !(pb.who === "host" && s.action === "check_key")) fail(`playbook ${pb.id} step ${s.n}: ${s.action} is not allowed for ${pb.who}`);
      }
      return resolve(s, vars, `playbook ${pb.id} step ${s.n}`);
    });
    pb.steps.forEach((s, i) => { if (s.n !== i + 1) fail(`playbook ${pb.id}: step numbers must run 1,2,3 (found ${s.n} at position ${i + 1})`); });
    return { id: pb.id, title: pb.title, who: pb.who, goal: pb.goal, steps };
  });
  const catalogCodes = new Set(errorCatalog.map((e) => e.code));
  for (const pb of playbooks) for (const s of pb.steps) for (const e of s.on_error) if (!catalogCodes.has(e.code)) fail(`playbook ${pb.id} step ${s.n}: error code ${e.code} is not in the error catalog`);

  const faq = content.faq.map((f) => ({ q: f.q, a: resolve(f.a, vars, `faq "${f.q}"`), from: f.from }));

  if (problems.length) throw Object.assign(new Error("GENERATION FAILED:\n - " + problems.join("\n - ")), { problems });

  // ---------------------------------------------------------------- common (cross-game) action list
  const common = {};
  for (const a of actions) { (common[a.common] ??= { common: a.common, support: "api", actions: [] }).actions.push(a.id); }
  for (const [k, v] of Object.entries(notes)) common[k] = { common: k, support: v.support, note: resolve(v.note, vars, `commonNotes.${k}`) , actions: [] };

  const game = {
    id: gid, title: adapter.title, readiness: adapter.readiness,
    credentials: adapter.credentials, states: adapter.states, status_map: adapter.statusMap, state_actions: adapter.stateActions,
    routes, actions, common_actions: Object.values(common).sort((a, b) => a.common.localeCompare(b.common)),
    do_not: [...content.doNot], do_not_by_state: content.doNotByState,
    game_rules: { ...globals, inventory: classified, status_strings: statuses, constants: { max_invites_per_person: facts.max_invites_per_person, max_rounds: facts.max_rounds, demo_cap: facts.demo_cap, max_drafts: facts.max_drafts, draft_days: facts.draft_days, max_ahead_days: facts.max_ahead_days, paylink_ttl_days: facts.paylink_ttl_days, free_cap: facts.free_cap, grace_rounds: facts.grace_rounds, cohost_limit_default: facts.cohost_limit_default, gst_on: facts.gst_on, payer_roles: facts.payer_roles }, packs, prize_houses: facts.prize_houses, invite_categories: facts.invite_categories },
    facts: facts.facts.map((f) => ({ ...f, say: plain(f.say) })), fact_rules: facts.fact_rules, fact_conflicts: detected.map((c) => ({ ...c, decision: content.knownFactConflicts.find((k) => key(k) === key(c)).decision })),
    playbooks, faq,
  };
  return { schema_version: 1, generator_version: GENERATOR_VERSION, api_base: "/api/ai/v1", limits, do_not_global: doNotGlobal, error_catalog: errorCatalog, envelope_fields: envelopeFields, games: { [gid]: game } };
}

export { inr, normalize };
