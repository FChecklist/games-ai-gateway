// CLOUDFLARE WORKER entry (a SEPARATE worker from the marketing site: see docs/HOSTING_PLAN.md). Not deployed by this project.
// Secrets/vars: GATEWAY_SECRET (required, random 32+ characters), GAME_ORIGIN_TAMBOLA (for example https://corporatetambola.com).
// Hub off-switch (optional): HUB_STATUS_URL replaces the default https://veridian-api-hub.pages.dev/status.json. The gateway asks it before every step and refuses changes when it says Off or read-only, or cannot be read.
// Off-switch vars (optional): GATEWAY_MODE = on | read_only | off ; DISABLED_ACTIONS = reopen_game,cancel_game ; BLOCKED_KEY_IDS = <12-character key ids shown as key_id in the log>.
// No approval store is passed here yet (needs the shared store of docs/AUDIT-2026-11-14.md section 7), so the two money steps answer approval_unavailable.
import bundle from "../generated/bundle.generated.mjs";
import { createGateway } from "./engine.mjs";
import { games } from "./games.mjs";
import { controlsFromEnv } from "./controls.mjs";
import { hubFromEnvLive } from "./hub.mjs";

let gw = null;
let currentEnv = {}; // the off-switch variables are read on every request, so a changed variable takes effect at once
export default {
  async fetch(request, env) {
    if (!env.GATEWAY_SECRET || String(env.GATEWAY_SECRET).length < 32) return new Response("Gateway is not configured (GATEWAY_SECRET).", { status: 503 });
    currentEnv = env;
    if (!/^https:\/\/[^/\s]+\/?$/.test(String(env.GAME_ORIGIN_TAMBOLA ?? ""))) return new Response("Gateway is not configured (GAME_ORIGIN_TAMBOLA must be an https address).", { status: 503 }); // a key must never travel in clear text (audit F14)
    gw ??= createGateway({
      controls: () => controlsFromEnv(currentEnv),
      hub: hubFromEnvLive(() => currentEnv), // read on every request; the Hub's off-switch: HUB_STATUS_URL (default https://veridian-api-hub.pages.dev/status.json); fails closed
      bundle, games, secret: env.GATEWAY_SECRET,
      origins: { tambola: env.GAME_ORIGIN_TAMBOLA },
      audit: (e) => console.log(JSON.stringify(e)), // one line per call: no keys, no inputs, no personal data
    });
    return gw.handle(request);
  },
};
