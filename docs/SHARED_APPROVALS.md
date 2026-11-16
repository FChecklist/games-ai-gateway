# The shared approval store (built and tested, NOT ACTIVE, not deployed)

Audit 2026-11-14, section 7 ("shared storage"), items 4 and 1 of the build order. This note says what was built, how it is tested, what turning it on needs, and what it does not do.

## What it fixes

The two money steps (`reopen_game`, `cancel_game` of a paid game) are asked for by the AI and approved by a person on a gateway page (audit F02). The pending request used to live in the memory of one Worker instance. On Cloudflare a Worker runs as several instances:

- the AI asks on instance A; the person's browser lands on instance B; B has never heard of the request and shows "Request not found";
- two instances could each run the same approved step once (single use was only true inside one instance).

With no shared store the Worker passes no store at all, and both steps answer `approval_unavailable` ("nothing was done, do it in your console"). That safe state is unchanged; this work is what would let them work.

## What was built (all in `src/`, plain JavaScript, no new package)

| Piece | File | Job |
|---|---|---|
| `ApprovalLedger` | `shared-approvals.mjs` | the rules and the SQL (one table `approvals`). Takes anything shaped like a Durable Object's `ctx.storage.sql`. |
| `GatewayApprovals` | `shared-approvals.mjs` | the Durable Object class (SQLite). Accepts only `POST { op, args }` for seven known ops. It has no public address; only the Worker that holds the binding can call it. |
| `SharedApprovalStore` | `shared-approvals.mjs` | what the engine holds. Same contract as `MemoryApprovalStore`; every call is awaited. |
| the contract | `approvals.mjs` | `open`, `get`, `status`, and four one-step changes: `decline`, `claim`, `release`, `wrongTry`, `finish`. The engine no longer edits a record itself; the store decides in one step. |

The one-step changes are the point. `claim` is a single `UPDATE ... WHERE status='pending' AND expires_at>=now RETURNING id`: of any number of callers at the same moment, exactly one gets the request back, so the step runs once even if two people (or two instances) press Approve together. `wrongTry` counts the wrong key and locks at five in the same statement.

## Fail closed

If the object cannot be reached or answers an error, the store raises `ApprovalStoreError` and the engine answers "nothing was done": a 503 `approval_unavailable` when the AI asks, a 503 "Try again in a minute" page when a person opens or presses, never a step run on a guess. A failure only while writing the outcome (after the step ran) still shows the person what happened and is written to the audit line.

## What is stored, and for how long

Stored: approval id, the asker's 12-character key hash, step name, game id, hash of the input, the input itself (ids, times and options that already passed the schema, at most 4,000 characters), the assistant's self-declared name, status, wrong-try count, three times, a short outcome sentence (at most 500 characters).
Never stored: the AI's key, the approver's organizer key (the engine keeps only a keyed hash, as before), guest names, numbers or e-mails.
Retention: a request lives 10 minutes; a finished or expired row is dropped one hour after it expired (the AI's status call can read it until then); the table is capped at 2,000 rows (finished rows go first).

## How it is tested (`node --test`)

- `test/shared-approvals.test.mjs` (no game): the same contract checks run against the memory store and the shared store (real SQL through `node:sqlite`, a Durable Object test double in `test/fake-do.mjs`): ids, same-ask-same-request, five per asker, expiry, hostile ids, single-use claim under 8 simultaneous callers, decline/lock/release/finish rules, a store that is down, two instances on one namespace, the object refusing unknown ops, retention and capacity, and a static check that the Worker passes the store only when the binding exists.
- `test/shared-approvals-engine.test.mjs` (needs the local game harness like `approval.test.mjs`): two gateway instances sharing one store. The AI asks on one, the person approves on the other, the game is cancelled once; two simultaneous Approve presses on two instances cancel once; a store that is down, or that fails on `claim`, cancels nothing; a failure on `finish` still shows the outcome; the storage holds no key.
- The old tests (`approval.test.mjs`, `hub-approval.test.mjs`) pass unchanged against the memory store.

## To turn it on (NOT done; each is an owner decision, costs nothing on the free plan)

1. Add to the gateway Worker's `wrangler.toml` (this file is NOT in the repo yet; shown here so the step is not guessed):

```toml
[[durable_objects.bindings]]
name = "GATEWAY_APPROVALS"
class_name = "GatewayApprovals"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["GatewayApprovals"]
```

2. Deploy the Worker (owner go, rollback id recorded first). With the binding present, `src/worker.mjs` builds `new SharedApprovalStore({ namespace: env.GATEWAY_APPROVALS })`; without it nothing changes.
3. Stage it on a `*.workers.dev` address first and run one real approval end to end (ask, open the page on a phone, press Approve) before any custom route.

Rollback: remove the binding (the two steps answer `approval_unavailable` again). The table holds only short-lived requests, so there is nothing to migrate back.

## What this does not do

- It does not move rate limits, idempotency replays or the activity log onto shared storage (audit section 7.2 items 1 to 3, 5 to 7). Those stay in memory, per instance, as documented (D10, D28).
- It does not change who may approve. The honest limit in the audit (F02) stands: against an AI that can open web pages, only a second channel the AI cannot see is real proof.
- The Cloudflare facts in the audit (free plan, SQLite-backed Durable Objects) were read on 2026-11-14 and were not re-checked here; check the pricing page before the owner decides.
- Not tested against real Cloudflare: the SQL runs on `node:sqlite`, not on the Durable Object runtime. The first staged run is where a difference, if any, would show.
