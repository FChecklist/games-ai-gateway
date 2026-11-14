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
  // Only the ids this gateway itself uses are printed, cleaned and cut short. NOTHING that the status file says about itself (such as a product name) is ever printed: it reaches the AI.
  const shown = (id) => String(id ?? "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 60);
  const isWrite = kind !== "read";
  if (!status || status.schema_version !== 1 || !status.hub || !status.products) return isWrite ? refuse("hub_status_unreadable", "The Hub's status file could not be read, so every change is refused until it can. Nothing was done.") : { allowed: true, code: null, message: "Reading is allowed, but the Hub's status file could not be read." };
  if (!MODES.includes(status.hub.mode)) return refuse("hub_off", "The Hub's status says a mode nobody can read, so it counts as switched off. Nothing was done.");
  if (status.hub.mode === "off") return refuse("hub_off", "The Hub is switched off. Nothing was done.");
  const p = status.products[product];
  if (!p) return refuse("product_not_registered", `The product '${shown(product)}' is not registered in the Hub. Nothing was done.`);
  if (!STATUSES.includes(p.status) || !MODES.includes(p.mode) || !Array.isArray(p.disabled_actions)) return refuse("product_off", `The Hub's status for '${shown(product)}' cannot be read, so it counts as switched off. Nothing was done.`);
  if (p.status === "Off" || p.mode === "off") return refuse("product_off", `${shown(product)} is switched off in the Hub. Nothing was done.`);
  if (p.disabled_actions.includes(action)) return refuse("action_off", `The step '${shown(action)}' of ${shown(product)} is switched off in the Hub. Nothing was done.`);
  if (isWrite && (status.hub.mode === "read_only" || p.mode === "read_only" || p.writes_allowed === false)) return refuse("hub_read_only", "The Hub is read-only: looking works, every change is refused. Nothing was done.");
  return { allowed: true, code: null, message: "Allowed." };
}

export const MAX_STATUS_BYTES = 64 * 1024;
/** Only an https address is used: a status file read over plain http could be changed on the way. Anything else counts as "unreadable". */
export const isHttpsUrl = (u) => { try { return new URL(String(u)).protocol === "https:"; } catch { return false; } };

/** Fetches the status file. Returns null when it cannot be read (then decideAction refuses every change): not https, a redirect, an error answer, more than 64 KB, or not JSON. */
export async function loadStatus(url, fetchImpl = fetch, timeoutMs = 3000) {
  if (!isHttpsUrl(url)) return null;
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetchImpl(url, { signal: ac.signal, redirect: "error", headers: { accept: "application/json" } });
    if (!r.ok) return null;
    const len = Number(r.headers?.get?.("content-length")); if (Number.isFinite(len) && len > MAX_STATUS_BYTES) return null;
    const text = await r.text(); if (typeof text !== "string" || text.length > MAX_STATUS_BYTES) return null;
    return JSON.parse(text);
  } catch { return null; } finally { clearTimeout(t); }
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
const urlFrom = (env) => String(env?.HUB_STATUS_URL ?? "").trim() || DEFAULT_HUB_STATUS_URL;
export const hubFromEnv = (env, fetchImpl = fetch) => createHubReader({ url: urlFrom(env), fetchImpl });
/** For a worker: the address is read from the variables on EVERY call, so a changed HUB_STATUS_URL takes effect at once. One reader (one short memory) per address. */
export function hubFromEnvLive(getEnv, fetchImpl = fetch) {
  const readers = new Map();
  return {
    get url() { return urlFrom(getEnv()); },
    get() { const url = urlFrom(getEnv()); let r = readers.get(url); if (!r) { if (readers.size >= 4) readers.clear(); r = createHubReader({ url, fetchImpl }); readers.set(url, r); } return r.get(); },
  };
}
