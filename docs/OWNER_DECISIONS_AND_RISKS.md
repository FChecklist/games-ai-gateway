# Decisions the owner needs to make, risks, and what was not verified

Plain English. "The gateway" is this project. Nothing here is deployed.

## Decisions

| Id | Decision | What the gateway does today | Recommendation |
|---|---|---|---|
| **D9** | **Which Corporate Tambola commit does the gateway follow?** | Built from `C:\ct\tambola` master (commit 2968f4c, 23 Oct 2026). The working line is 478 commits ahead (commit c6897f2, 13 Nov). Run against it, the drift guard fails with 15 items (see `HOW_A_GAME_CHANGE_FLOWS.md`). | Say which commit is live or about to be. Then the gateway is regenerated against exactly that commit (a small, known piece of work). This is the most important open item. |
| D1 | Publishing stays a human step | No publish action. It needs the organizer's own e-mail, mobile number and tick-boxes, which the AI must not handle. | Yes, keep. |
| D2 | The AI may create the payment link, but the game's own public fact 8 says "the AI assistant cannot make a pay link" | The gateway offers `create_payment_link` to the organizer key only, after the person types a sentence. The FAQ tells the AI openly that the game's page says otherwise. | Keep, and when the game is next changed, update its fact 8 wording (the engine itself is untouched). Until then the conflict is recorded and any new conflict fails the build. |
| D3 | The AI may cancel a game and erase guest data, after a typed confirmation | As described; same fact 8 conflict. | Keep, or take both away and leave them to the console. |
| D4 | The AI may ask for a pause or a stop (it only files a request; the organizer approves) | Offered to the organizer and the host; stop needs the typed sentence. In the newer game commit a host can no longer file the request. | Keep for the organizer; decide after D9. |
| D5 | Home already has its own `/llms.txt` | The gateway serves its index at `/ai` and `/ai/llms.txt`, and does not touch `/llms.txt`. | Add one line to home's `/llms.txt` that points to `/ai` (needs home's tests re-run), instead of replacing it. |
| D6 | **Master-key calls are not shown in the organizer's own "AI activity" view** in the game | The gateway sends the label `AI: <assistant>` on every call and keeps its own log line per call (no key, no input). In the game, calls with a master key are recorded under the organizer; the declared label is inside the game's sealed audit details (not opened in this work). | Accept for version 1. A fuller fix is a game change (not allowed under the hard rule) or an AI-key connector later. |
| D7 | **Giving an AI a master key is powerful.** A master key can also create hosts, close the account and spend credit. The gateway limits only what is done through it; a key in the AI's hands can still be sent straight to the game. | Only an organizer key (`ctk_`) or a host key (`cth_`) is accepted; the gateway offers no payment, publish, host or account action and has no generic proxy. | Hand a key out only for the event, retire it afterwards, prefer a host key where the job allows. The longer-term answer is the OAuth connector (like PROJEXA's) that never gives the AI the key. |
| D8 | Players join by ID only | Tambola (this commit) joins with a mobile number; the gateway says so. The newer commit has ID-based join settings (`idKind`, who can join) but loading the list of IDs is a human step because it carries names. | Decide with D9; then add a "join by ID" setting to the action list. |
| D10 | Where the gateway's rate limits and idempotency are kept | In the memory of one Worker instance (free, simple). Several instances can each allow the full limit. | Fine for a first version. The strict version needs a Durable Object or KV, an extra or paid step: ask first. |
| D11 | Should the game repos call the gateway's drift check when they change? | The check exists and the CI template is in `.github/workflows/ci.yml`, but no game calls it. | Yes: one `repository_dispatch` line in each game's CI. Until then the daily run is the safety net. |
| D12 | Start of the OAuth connector and WebMCP | Not built. Key-based API first, as agreed. | After D9 and the first live test. |

## Risks

1. **The key problem (D7).** The biggest one. Nothing in this project can stop an AI that holds a key from using it directly against the game.
2. **Stale documents.** The pages the AI reads describe the game commit they were generated from (`generated/SOURCE.json`). If the live game is a different commit, the AI is told the wrong things. Mitigation: deploy checklist step 3, the daily drift run, D9.
3. **The typed confirmation is a protocol, not proof.** The gateway can require the exact sentence and a signed token, and refuses anything else, but it cannot know that a human typed it rather than the AI. The AI is told not to, and the sentence is shown to the person in `say_to_organizer`.
4. **Text typed by people reaches the AI** (game name, prize text, announcements). It is cleaned, listed as untrusted and never used to build instructions; a model can still be influenced by it. The AI is told to treat it as data.
5. **Hand-over of the key.** The plan starts with a person giving the AI a key. The boss survey found no "copy my key" step in the consoles; this is not part of this project.
6. **Worker route versus Pages custom domain** has not been tried (see `HOSTING_PLAN.md`). Fallback: a Pages Function in home.
7. **Game errors pass through.** When the game refuses something, its own sentence is shown (cleaned). Some game sentences use "we" or "us"; the gateway's own texts never do.
8. **Cloudflare bot rules** might block server-to-server calls from the Worker to the game hosts. Not tried.

## Found by this project's tests (and fixed before the commit)

The first run of the negative tests found three real defects in the gateway itself, which the simulated agent had not noticed:
- the top level of every action's inputs was not being checked (unknown fields and personal data in text were let through) — now strict, and a test fails if that is ever loosened;
- read calls were counted against the (smaller) write limit — fixed;
- a generated game id contained letters of the game's name, which is text typed by a person — now random.

The lifecycle tests (whole game, whole organizer life, whole Host life, walked against the real game code) found one more:
- **A retired Host key kept working for up to 5 minutes**, because the gateway remembered a key's role for 5 minutes. After `retire_team_member` the game refused the key at once, but the gateway still answered `check_key` "valid". Fixed: `check_key` always asks the game again, and any refusal from the game drops the remembered role. A test retires a key and proves the very next call is refused.
- A refused call used to report the state `no_game` even for a game that existed; it now reports the real state, so the AI is not sent back to the start.

The lifecycle work also added two actions on routes the game already has (the engine is untouched): `clone_game` (a new draft with the same settings and prizes; never the payment, the date, the guests or the hosts) and `retire_team_member` (typed confirmation first). Decisions D13 to D30 below say which lifecycle gaps remain, who can close each (the gateway alone, or a game change that only the owner can order), and what the owner is asked.

## Not verified

- Nothing was run against a live site. No payment was made, nothing was published, nothing was deployed.
- ChatGPT, Gemini, Claude and Grok were not tried against the OpenAPI file or `/ai`. Only a scripted agent (no paid model) was used.
- The prize hand-over with a **real winner** (winners come from the guests' phones) was not exercised; `mark_prize_given` and `list_prizes` were only called on a game with no winner yet.
- Whether the game's sealed audit log really holds the AI label for master-key calls.
- Whether the live game is at the commit the gateway was generated from (D9).
- The other five games: only their route code was compared (see `GAME_READINESS.md`); none was started.
- The test machine had 0.4 to 1.2 GB of free memory during this work, below the 1.2 GB guard. Only one small game process ran at a time and the tests are set to run one file at a time; no heavy run was made.
- "Rs" is used for money as the owner wrote it; no rupee symbol anywhere (a test checks this).

<!-- GENERATED:LIFECYCLE-DECISIONS:START (written by npm run generate; do not edit by hand) -->
## Lifecycle decisions (generated from the coverage matrix)

Kinds: **done** = made inside the gateway on a route the game already has (the owner may veto); **gateway_only** = the game already has the route, only the gateway changes (owner decision); **game_change** = needs a change in the game's code (owner decision, the engine is frozen); **existing** = decided or recorded earlier in this document.

| Id | Kind | Decision | Question for the owner | Matrix rows |
|---|---|---|---|---|
| D1 | existing | Publishing stays a human step | Keep publishing human-only? | G12, G19 |
| D4 | existing | Pause and stop are requests the organizer approves | Keep it as it is? | G29, H13 |
| D6 | existing | Calls made with the organizer key are not labelled 'AI: <name>' in the game's own audit trail | Should the game label master-key calls from the gateway? | G52 |
| D7 | existing | A master key given to an AI is powerful | Accept it, or move to the safer key (D16)? | O02, O19 |
| D8 | existing | Players join by ID only | The game joins with a mobile number today. Change the game, or accept? | G13 |
| D13 | done | The organizer's AI may retire a Host or Co-host, after the person's typed confirmation | Keep it, or make retiring a console-only step? | O09 |
| D14 | done | The organizer's AI may make a new draft like an earlier game (never with the guest list) | Keep it? | G48 |
| D15 | gateway_only | Settings the game already accepts but the gateway does not offer yet: who can join (anyone with the link or only a list), breaks, opening and closing moments, brand strip, host-calling mode, Co-host limit | Which of these should the AI be allowed to set? (Host-calling mode needs a person at the Host's browser for every number.) | G08 |
| D16 | gateway_only | A safer key for an AI: the game's own AI work link (a limited key, with a 24-hour fresh link) | Accept the game's own AI key kind in the gateway, so the master key is not given to an AI? This changes the rule 'organizer = master key'. | O04 |
| D17 | gateway_only | Reopen a cancelled game | The game has the route but it moves a paid game and its credit. Should the AI be allowed to, after a typed confirmation? | G50 |
| D18 | gateway_only | A read-only list of the organizer's own sign-in keys (ids and dates, never the keys) | Allow the AI to read it? | O20 |
| D19 | game_change | Receipts, invoices and payment history for the organizer through a key | The game sends them by e-mail only. Add a key-based read route in the game? | G18, O18 |
| D20 | game_change | A language setting for the game | The game has no language setting. Add one? | G07 |
| D21 | game_change | Certificates for winners or participants | The game has none. Add one? | G40 |
| D22 | game_change | Export of the organizer's own game data | The report link goes by e-mail only. Add a key-based export without personal data? | G41, O23 |
| D23 | game_change | Hosts: creating a Host and a Host key without a person typing personal data and a person confirming | The game needs the Host's e-mail or mobile and a human confirmation. Allow a label-only Host created by the organizer's key? | O07, O08, H01 |
| D24 | game_change | A master key that expires or has limited rights | Today a master key is all or nothing. Add expiring or scoped keys? | O05 |
| D25 | game_change | Review of a claim or a dispute by a Host or the organizer | Winners come from the guests' phones and there is no review route. Add one, or accept? | H15 |
| D26 | game_change | A Host key: leave a game, hand it over, retire itself | A Host has no route for these. Add them, or leave it to the organizer? | H18, H25 |
| D27 | game_change | A Host presses the next number (host-calling mode) with the Host key | Today it needs the Host's own browser signature. Add a key-based route, or keep it human? | G32, H11 |
| D28 | gateway_only | An activity log of the AI's calls that the organizer can read in the gateway | The gateway keeps one log line per call but no store. Provide a small store for the organizer's own log (a cost question)? | G53 |
| D29 | game_change | A support ticket raised by key | The game has none. Add one, or point to the Trust page and the console? | O27 |
| D30 | gateway_only | A Host lists the organizer's games | The game's history route answers a Host. Should a Host see all the organizer's games, or only the one the organizer names? | H05 |
<!-- GENERATED:LIFECYCLE-DECISIONS:END -->
