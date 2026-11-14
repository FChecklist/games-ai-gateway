// THE HUB'S OFF-SWITCH, as seen from this gateway.
// The API Hub publishes one small file, status.json (default https://veridian-api-hub.pages.dev/status.json). Before a step is carried out the gateway asks it:
//   - is the whole Hub switched off, or read-only?   - is this product (here: the game, for example "tambola") switched off?   - is this one step switched off?
// FAIL CLOSED: a file that cannot be fetched or read refuses every step that changes something (looking still works); a mode or status nobody can read counts as off.
// The rules below are the same as the Hub's own src/status.mjs (decideAction); a test in this gateway proves they behave the same way.

export const DEFAULT_HUB_STATUS_URL = "https://veridian-api-hub.pages.dev/status.json";
const MODES = ["on", "read_only", "off"];
const STATUSES = ["Live", "Testing", "Off"];

/** The Hub's decision for one step. `status` is the parsed status.json, or null when it could not be read. kind is "read" or anything else (= a change). */
export function decideAction(status, { product, action, kind }) {
  try { return decide(status, { product, action, kind }); } catch { return decide(null, { product, action, kind }); }
}

function decide(status, { product, action, kind }) {
  const refuse = (code, message) => ({ allowed: false, code, message });
  const isWrite = kind !== "read";
  if (!status || status.schema_version !== 1 || !status.hub || !status.products) return isWrite ? refuse("hub_status_unreadable", "The Hub's status file could not be read, so every change is refused until it can. Nothing was done.") : { allowed: true, code: null, message: "Reading is allowed, but the Hub's status file could not be read." };
  if (!MODES.includes(status.hub.mode)) return refuse("hub_off", "The Hub's status says a mode nobody can read, so it counts as switched off. Nothing was done.");
  if (status.hub.mode === "off") return refuse("hub_off", "The Hub is switched off. Nothing was done.");
  const p = status.products[product];
  if (!p) return refuse("product_not_registered", `The product '${product}' is not registered in the Hub. Nothing was done.`);
  if (!STATUSES.includes(p.status) || !MODES.includes(p.mode) || !Array.isArray(p.disabled_actions)) return refuse("product_off", `The Hub's status for '${product}' cannot be read, so it counts as switched off. Nothing was done.`);
  if (p.status === "Off" || p.mode === "off") return refuse("product_off", `${p.name ?? product} is switched off in the Hub. Nothing was done.`);
  if (p.disabled_actions.includes(action)) return refuse("action_off", `The step '${action}' of ${p.name ?? product} is switched off in the Hub. Nothing was done.`);
  if (isWrite && (status.hub.mode === "read_only" || p.mode === "read_only" || p.writes_allowed === false)) return refuse("hub_read_only", "The Hub is read-only: looking works, every change is refused. Nothing was done.");
  return { allowed: true, code: null, message: "Allowed." };
}

/** Fetches the status file. Returns null when it cannot be read (then decideAction refuses every change). */
export async function loadStatus(url, fetchImpl = fetch, timeoutMs = 3000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  try { const r = await fetchImpl(url, { signal: ac.signal, headers: { accept: "application/json" } }); if (!r.ok) return null; return await r.json(); } catch { return null; } finally { clearTimeout(t); }
}

/**
 * A reader with a short memory. A good answer is kept for ttlMs (default 30 s) so a switch takes effect within half a minute; a failed fetch is kept for failTtlMs (default 5 s) so a Hub
 * that is down is not hammered. Nothing older than that is ever used: an unreachable Hub means "unreadable", which refuses changes.
 */
export function createHubReader({ url = DEFAULT_HUB_STATUS_URL, fetchImpl = fetch, clock = () => Date.now(), ttlMs = 30_000, failTtlMs = 5_000, timeoutMs = 3000 } = {}) {
  let cached = null; let until = 0; let inflight = null;
  return {
    url,
    async get() {
      const now = clock();
      if (now < until) return cached;
      inflight ??= loadStatus(url, fetchImpl, timeoutMs).then((s) => { cached = s; until = clock() + (s ? ttlMs : failTtlMs); return s; }).finally(() => { inflight = null; });
      return inflight;
    },
  };
}

/** The settings of a gateway from Cloudflare Worker variables or process.env. HUB_STATUS_URL replaces the default address. */
export const hubFromEnv = (env, fetchImpl = fetch) => createHubReader({ url: String(env?.HUB_STATUS_URL ?? "").trim() || DEFAULT_HUB_STATUS_URL, fetchImpl });
