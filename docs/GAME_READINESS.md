# Game readiness: can the gateway let an AI organize or host this game?

How to read this. READY means: the gateway has an adapter for the game, the generated documents come from its code, and the contract tests, the simulated organizer and host, and the negative tests all pass against a local copy of it. Only Corporate Tambola is READY. PARTLY means the game has the routes the shared action list needs but the adapter, harness and tests do not exist yet, or a known difference stops one of the shared actions. NOT READY means a needed route is missing.

Evidence used, so nobody has to guess where a statement comes from:
- **[tested]** run by this project against the real Corporate Tambola code (60 tests).
- **[code]** measured by this project: every route the Tambola adapter uses was looked up in each other game's source (`apps/edge/src/worker.ts` and the files beside it) and fingerprinted. All 21 routes exist in all six games. Where the fingerprints are equal the code is identical.
- **[boss]** taken from the boss session's survey (`AI shared action list.md`, 2026-11-13) and **not re-checked** here. The survey read code too, and made no live calls.
- **Nothing was run against a live site and no other game was started.**

## Summary

| Game | Verdict | One-line reason |
|---|---|---|
| Corporate Tambola | **READY** (phase 1, as far as the game allows) | adapter, harness, 60 tests pass; start is automatic, calls and claims are done by the software and the phones |
| Bingo | **PARTLY** | all 21 routes exist; create, settings, summary, control, results and prizes differ from Tambola; call speed 12 only [boss]; ID-only join depends on a live flag [boss] |
| Snakes and Ladders | **PARTLY** (weakest) | routes exist; call speed must be exactly 10 and the size cap is 2000, while its own AI guide says otherwise [boss]; older consent flow in places [boss] |
| Tic Tac Toe | **PARTLY** | has real pause, resume, end and settle routes, but only for a master key or a direct host, and the classic start needs the organizer's browser [boss] |
| Luck by Chance | **PARTLY, closest** | the only family member with a real start and end route (`luck/start`, `luck/end`) [boss]; the gateway has no start or end action yet because Tambola has none |
| Lucky Draw | **PARTLY** | draw time is the start; a manual "draw now" exists only in manual mode [boss]; draw depends on an external 5-minute tick [boss] |

## Route comparison [code]

For each route the Tambola adapter uses: "same" means the handler's normalised source is identical in every game that has it; otherwise the number of different versions across the six games is shown. Different means that game needs its own adapter pass and its own probe, not that it is broken.

| Route (what the action uses) | Result |
|---|---|
| team (hosts), paylink_read, cancel_preview, cancel, prizegiven, reportlink | same in all six games |
| whoami, history, life | same in five games; Lucky Draw differs |
| participants | same except Snakes |
| results | Tambola differs from the other five (which are equal) |
| schedule | 3 versions (Tambola; Snakes = Tic Tac Toe = Luck; Bingo = Lucky Draw) |
| paylink_create | 3 versions (Tambola = Bingo = Snakes; Tic Tac Toe = Luck; Lucky Draw) |
| create, settings | a different version in each game |
| summary | 5 versions |
| control_request | 5 versions |
| control_requests | Tambola differs from the other five (which are equal) |
| prizes | 3 versions |
| announce | 3 versions (Tambola = Bingo = Snakes = Lucky Draw; Tic Tac Toe; Luck) |
| erase | same except Lucky Draw |

Meaning: the shared part (team, pay link read, cancel, prize given, report link) can be reused almost as is. Create, settings, summary and control are where each game needs its own adapter, because their fields and limits differ.

## Per game

### Corporate Tambola — READY [tested]
Every action in `docs/` and `generated/ai.md` works for the roles listed against the real game code. Known limits, stated openly to the AI:
- No start action: a paid game starts at its start time. No end action: the organizer approves a stop request in the console; before the start, cancel.
- No call or claim action: numbers come from a public random source and winners from the guests' phones; nobody, including the AI, can choose or change them.
- Publish, adding a host and loading guest lists need personal data, so they stay human.
- ID-only join is not supported by the game today (guests join with a mobile number).

### Bingo — PARTLY
- Needed before READY: adapter, harness, probe and the full test set.
- Known differences [boss]: call speed must be 12; host signing key disabled; ID-only join needs the live flag `ID_ONLY` and an organizer-loaded list; some AI-guide text left over from Tambola.
- Same as Tambola [boss]: no start, no call, no claim approval.

### Snakes and Ladders — PARTLY (weakest)
- Known differences [boss]: call speed exactly 10 (its AI guide says 6/9/12/15, its guided create defaults to 9 and would be refused); size cap 1 to 2000; extra create fields (mode, board, teams); `checkin` and `presence` in the route pattern have no handler; host `override` allowed through the AI link.
- The gateway's generator would catch the speed and cap rules by itself, because it reads them from the game's code and compares them with the adapter: that is the reason to use it here.

### Tic Tac Toe — PARTLY
- Has `ttt/pause`, `ttt/resume`, `ttt/end`, `ttt/settle` [boss], but these need a master key or a direct host key (an AI link is refused), so the gateway can offer them to the organizer role only.
- Start: the classic start needs the organizer's browser to post the plan; the server-only stage flow works only where that flow is switched on [boss]. Until that is decided, the AI cannot start it.
- Data is erased 20 hours after the game, while the text says 23 [boss]: a wording conflict the generator's fact check would flag.

### Luck by Chance — PARTLY, closest to READY
- The host job is two plain calls: `luck/start` (at least 2 players, game published and paid, returns "pending", starts about 2 minutes later) and optionally `luck/end` (ends after the round in play) [boss]. Both need a master key or a direct host key.
- To add: a start and an end action to the shared list (they are already in the brief's common list). Tambola does not use them, so they will be written with this game.
- Differences [boss]: no opening, closing or breaks; prize text with money or betting words is refused; size cap 2000; no pause.

### Lucky Draw — PARTLY
- An AI key can create, change settings, set winners and prizes, announce and read results; publish, pay, people lists, "draw now" and erase need a person or a master key [boss]. The pay link lasts exactly 7 days.
- "Draw now" exists only in manual mode, and an automatic draw can run up to 5 minutes late because of an external tick [boss].
- Its `whoami`, `history`, `life` and `erase` handlers differ from the family's: it needs its own probe.

## What READY will need for each of them (same checklist every time)
1. Adapter and harness written; `npm run generate` passes (the generator rejects every disagreement with the game).
2. Probe matrix reviewed by a person: it says exactly which call each key kind may make.
3. Contract tests, the simulated organizer and host, and the negative tests pass.
4. The game's own public facts agree with the gateway, or each conflict is recorded and decided by the owner.
5. A decision on any step that today needs a browser or a human consent (start in Tic Tac Toe, ID lists, publish).
