// AUDIT r2 #8: the per-address limit must not be bypassable by a made-up X-Forwarded-For header. Only the Cloudflare header counts, unless the owner sets TRUST_FORWARDED.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeGateway, API } from "./helpers.mjs";
import { normalizeControls, controlsFromEnv } from "../src/controls.mjs";

const KEY = "ctk_" + "0123456789abcdef".repeat(3); // right shape, unknown to any game: the limiter runs before the game is asked
const hit = (gw, xff, cf) => gw.call("GET", `${API}/tambola/actions/check_key`, { key: KEY, headers: { ...(xff ? { "x-forwarded-for": xff } : {}), ...(cf ? { "cf-connecting-ip": cf } : {}) } });
const tight = { per_ip_minute: { max: 3, windowS: 60 }, per_key_minute: { max: 100000, windowS: 60 }, write_minute: { max: 100000, windowS: 60 } };
const noGame = () => Promise.resolve(new Response("{}", { status: 401 })); // the game is never needed here

test("by default a changing X-Forwarded-For does not give a caller a fresh allowance; the Cloudflare address does count", async () => {
  const G = makeGateway("http://127.0.0.1:1", { limits: tight, fetchImpl: noGame });
  const codes = []; for (let i = 0; i < 6; i++) codes.push((await hit(G, `10.0.0.${i}`)).status);
  assert.ok(codes.includes(429), "the made-up addresses shared one bucket and were limited: " + codes.join(","));
  const other = await hit(G, "10.9.9.9", "203.0.113.7");
  assert.notEqual(other.status, 429, "a different Cloudflare address has its own allowance");
});

test("TRUST_FORWARDED=1 (a proxy the owner runs sets the header) makes the forwarded address count; the setting is read from the environment, default off", async () => {
  assert.equal(normalizeControls({}).trust_forwarded, false);
  assert.equal(normalizeControls(controlsFromEnv({ TRUST_FORWARDED: "1" })).trust_forwarded, true);
  assert.equal(normalizeControls(controlsFromEnv({ TRUST_FORWARDED: "maybe" })).trust_forwarded, false);
  const G = makeGateway("http://127.0.0.1:1", { limits: tight, fetchImpl: noGame, controls: { trust_forwarded: true } });
  const codes = []; for (let i = 0; i < 6; i++) codes.push((await hit(G, `10.0.1.${i}`)).status);
  assert.ok(!codes.includes(429), "each forwarded address has its own allowance when trusted: " + codes.join(","));
});
