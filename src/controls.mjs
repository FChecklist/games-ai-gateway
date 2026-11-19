// THE OFF-SWITCH (audit section 8). Three levers, all read on EVERY request, so a change takes effect at once and nothing needs a restart in the engine:
//   GATEWAY_MODE        on (normal) | read_only (every step that changes something refuses; looking still works) | off (every step refuses; only the status page and the docs answer)
//   DISABLED_ACTIONS    comma-separated action ids that refuse, for example "reopen_game,cancel_game"
//   TRUST_FORWARDED     1 only where a proxy YOU run sets X-Forwarded-For; otherwise the caller's address is the Cloudflare header only (X-Forwarded-For is client-controlled)
//   ACCEPT_ORGANIZER_KEY  1 lets an AI work with the organizer key (ctk_). Default (unset, or anything else): the gateway REFUSES ctk_ from AIs, so an AI holds only the limited AI key (cta_) or a Host key; the organizer's own key is then only ever used by the PERSON, on the approval page (owner decision Q2, 2026-11-20)
//   BLOCKED_KEY_IDS     comma-separated key ids (the 12-character short names the gateway logs, never the key itself) whose calls refuse
// An unknown or misspelled GATEWAY_MODE counts as "off": a switch that cannot be read must fail SAFE, not open.

export const MODES = ["on", "read_only", "off"];
const yes = (v) => ["1", "true", "yes"].includes(String(v ?? "").trim().toLowerCase());
const list = (v) => [...new Set(String(v ?? "").split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];

/** raw: { mode?, disabled_actions?, blocked_key_ids? } where lists may be arrays or comma-separated text. Always returns a safe object. */
export function normalizeControls(raw) {
  const r = raw ?? {};
  const asked = String(r.mode ?? "on").trim().toLowerCase().replace("-", "_");
  const mode = MODES.includes(asked) ? asked : "off";
  const arr = (v) => (Array.isArray(v) ? v.flatMap((x) => list(x)) : list(v));
  return { mode, mode_was_unreadable: !MODES.includes(asked), disabled_actions: new Set(arr(r.disabled_actions)), blocked_key_ids: new Set(arr(r.blocked_key_ids)), trust_forwarded: yes(r.trust_forwarded), accept_master_key: yes(r.accept_master_key) };
}

/** Cloudflare Worker variables or process.env. */
export const controlsFromEnv = (env) => ({ mode: env?.GATEWAY_MODE, disabled_actions: env?.DISABLED_ACTIONS, blocked_key_ids: env?.BLOCKED_KEY_IDS, trust_forwarded: env?.TRUST_FORWARDED, accept_master_key: env?.ACCEPT_ORGANIZER_KEY });

export const PAUSE_TEXT = {
  off: "The gateway has been switched off by its owner. Nothing can be read or changed through it right now, and nothing was done. Tell the organizer to use their console. Do not retry.",
  read_only: "The gateway is in read-only mode: looking at things still works, but every step that changes something is switched off for now. Nothing was done. Tell the organizer to use their console for the change. Do not retry.",
};
