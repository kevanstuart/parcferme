# parcferme

A typed TypeScript client for F1's unofficial live timing feed (SignalR Core at
`wss://livetiming.formula1.com/signalrcore`), published on npm as `parcferme`. It's for people
building live things in JS/TS: dashboards, bots, overlays and small displays. It is not a port of
FastF1's analysis features; FastF1 (`fastf1/livetiming/client.py`) is only a reference for feed
behaviour. The original project brief is in `docs/brief.md`.

## Workflow

1. **Plan first.** Research, present the plan and wait for approval before editing code. A ticket
   the owner asks you to implement is an approved plan.
2. **Branch** from an up-to-date `main` before the first edit, one branch per change:
   `feature/<name>`, `bugfix/<name>`, `docs/<name>` or `chore/<name>`.
3. **Hand back a commit message** when the work is ready. The owner commits, pushes, opens the pull
   request and merges. Lowercase, past-tense Conventional Commits summary, then one sentence per
   change:

   ```
   feat(core): added the merge

   - Added mergeUpdate with keyframe and _deleted handling.
   - Added unit tests with synthetic feed data.
   ```

## Code style

- **Minimalist and easy to understand.** Prefer the simplest design that works: few
  abstractions, small modules, obvious control flow, no speculative options or generality.
  Challenge extra layers, options and dependencies.
- TypeScript strict, ESM only, **no `any`**. Feed data starts as `unknown` and is narrowed.
- Biome for formatting and linting (never ESLint or Prettier). Vitest for tests. pnpm.
- Source imports use `.ts` extensions; `tsc` rewrites them to `.js` on build.
- Tests live in `test/`, one `<module>.test.ts` per `src/<module>.ts`, importing from `../src/`.
- Short doc comments that explain why, and the feed facts behind the code.

## Non-negotiable rules

- **No runtime dependencies.** Ask the owner before adding any (this includes
  `@microsoft/signalr` and schema libraries such as zod or valibot, which were decided against).
- **Credentials:** never ask for, handle or store an F1 email or password, and never run a login
  flow. A token is only ever passed in by the caller, used only as `Authorization: Bearer` to
  `https://livetiming.formula1.com/static/`, never put in a URL, never followed through redirects,
  never logged (at most `auth: on, expires <date>`) and never written to disk. Check `exp` locally
  and refuse expired tokens. Telemetry topics (`CarData.z`, `Position.z`) are out of scope for v1.
- **No real F1 data** in the repo, tests, docs or examples: F1's terms don't allow rehosting it.
  Tests use small hand-written (synthetic) data inline in the test files, modelled on the real
  shapes. `*.jsonStream`, `recordings/` and `.cache/` are gitignored. Never copy from Pitboard's
  `fixtures/` or `.cache/`.
- **Tests never touch the network.** Network code takes its connection or `fetch` as a parameter so
  tests can pass a fake.
- **Unofficial:** the README says so; no F1 trademarks in the name or logo.
- **Be polite to F1's servers:** no polling loops and no automatic retries on the archive.

## Commands

- `pnpm check` runs everything CI runs: lint, typecheck, tests, build, publint.
- `pnpm test`, `pnpm typecheck`, `pnpm lint` (`pnpm biome check --write` to fix), `pnpm build`.
- `pnpm drift <folder>` checks local `.jsonStream` recordings against the topic shapes and prints
  type changes, new fields and fields never seen. Paths and types only, never values; it writes
  nothing. Never commit its input. Run it before each release (2026-12-24: 8 sessions, 0 type
  changes, 0 new fields).
- `pnpm connection-test` makes three short connections to the live feed (negotiate + WebSocket,
  WebSocket only, WebSocket with a web page's `Origin`) and prints which work. Topic names and
  errors only. It contacts F1's servers: run it only when checking connection behaviour.
- `pnpm browser-check` serves a check page on `http://localhost:8000` (this machine only) that
  connects to the live feed from a real browser and shows OK or FAILED. Ctrl+C to stop.
- **Releasing:** a `chore/release-<version>` branch bumps `version` in `package.json` and adds the
  version's entry to `CHANGELOG.md`; after it merges, the owner tags `main` with `v<version>`
  and pushes the tag. `.github/workflows/publish.yml` checks
  the tag matches, runs `pnpm check` and publishes through npm trusted publishing (provenance
  included, no npm token). The trusted publisher has neither the `publish` nor the `dist-tag`
  permission, so the run only **stages** the version with `npm stage publish` (a plain
  `npm publish` fails with "OIDC permission denied"): the owner then approves it on npmjs.com or
  with `npm stage approve <stage-id>` (with their own login and 2FA) before it goes live. Never grant those permissions to skip
  the approval.

## Design (decided)

- **Layers:** core (no network, Node and browsers) → live client → recorder and replay → archive
  client → helpers. Each usable alone.
- **Entry points:** `parcferme` works everywhere; `parcferme/node` holds only file-system code
  (writing recordings, reading a recording folder, saving archive sessions with
  `downloadSession`).
- **Targets:** Node ≥22.4 (stable global `WebSocket`) and modern browsers (ES2022). Built with plain
  `tsc`, no bundler.
- **Shapes:** each topic is described with a tiny hand-written shape description (`str`, `num`,
  `bool`, `obj`, `record`, `list`), and the TypeScript types are inferred from it. Every field is
  optional in the types, because any field can be missing. List items can be `null` (a skipped
  index, or an item with the wrong type in a real array, which keeps the other indexes). The
  merge takes the topic's shape, so a list that first arrives index-keyed still becomes an
  array. `applyUpdate` checks, then merges. `Patch<T>` (partial at any depth,
  arrays as index-keyed objects, `_deleted`, `_kf`) is derived from the state type.
- **Drift:** updates are checked when they arrive. A known field with the wrong type is dropped and
  reported; an unknown field is kept and reported once. Nothing throws. Reports name paths and
  types, never values.
- **Raw values:** the state keeps strings exactly as the feed sent them. Helpers parse on request
  and return `undefined` instead of throwing.
- **Merge:** immutable with structural sharing (untouched branches keep their identity, so UIs can
  compare references). Unsafe keys are skipped and array indexes capped.
- **SignalR:** a small hand-written SignalR Core JSON client over the built-in `WebSocket` only
  (no negotiate, no `fetch`, no cookies), behind a small connection interface so tests (and
  users) can swap it.
- **Topics:** start with `SessionInfo`, `TimingData`, `TimingAppData`, `TimingStats`, `DriverList`,
  `TrackStatus`, `ExtrapolatedClock`, `LapCount`, `RaceControlMessages`, `Heartbeat`. Adding a
  topic or an optional field must never be a breaking change; unknown topics pass through as JSON.
- **Calendar:** not in the package; the README points to the Jolpica F1 API.

## Milestones

0. `chore/setup`: repo, tooling, CI, README stub; the owner publishes the `0.0.0` placeholder.
1. 0.1.0 core: shapes and types, merge, `.jsonStream` parse and format, drift checks, helpers, and a
   local-only drift script (`pnpm drift <folder>`, prints to the terminal, writes nothing).
2. 0.2.0 live client (done 2026-12-22): a direct WebSocket works in Node and browsers, negotiate
   not needed.
3. 0.3.0 recorder and replay (done 2026-12-22). The recorder saves the raw feed (not the
   checked state), so `pnpm drift` on recordings can still find type changes.
4. 0.4.0 archive client (done 2026-12-23, checked against the real archive). The token lives
   only inside `createArchiveClient`'s closure, never on an object, so it can't be logged or
   serialised.
5. 1.0 after a few race weekends with Pitboard running on it.

## The F1 feed: facts and gotchas

Undocumented and changed without notice: treat these as "believed correct, verify against real
data". Most were verified in Pitboard against 2026 sessions. Update this section when you find a
discrepancy.

### Live connection

- ASP.NET Core SignalR at `https://livetiming.formula1.com/signalrcore`, hub `Streaming`. The legacy
  `/signalr` endpoint is deprecated.
- Call `Subscribe` with an array of topic names. The reply is an object keyed by topic with each
  topic's full state. After that, updates arrive as `feed` invocations with arguments
  `(topic, data, timestamp)`.
- No login is needed for the topics above. FastF1's extra OPTIONS request for an `AWSALBCORS`
  cookie is not needed.
- **Negotiate is not needed** (`pnpm connection-test`, 2026-12-22): a plain WebSocket to
  `wss://livetiming.formula1.com/signalrcore`, with no connection id and no cookie, does the
  handshake (`{"protocol":"json","version":1}` + `\u001e`) and `Subscribe` fine. The live client
  uses only this. Negotiate (`POST /signalrcore/negotiate?negotiateVersion=1`) also works and
  offers WebSockets, ServerSentEvents and LongPolling, and sets a cookie.
- Between sessions the `Subscribe` reply is the last session's final state, and no `feed` messages
  arrive. Connecting before a session can give the previous session's timing under the new
  `SessionInfo`; seconds later F1 sends a keyframe (`_kf: true`) per timing topic with the new
  session's cars.
- **After every (re)connect, the `Subscribe` reply replaces the whole state,** so a new session
  never inherits stale topics (e.g. `LapCount` kept the race's value all through the next
  practice). Queue feed updates that arrive before the reply and apply them after it.
- Reconnect with backoff (Pitboard: 1s doubling to 60s, reset after a good connection).
- **Browsers can use the live feed directly** (verified in Chrome from `http://localhost:8000`,
  2026-12-22, with `pnpm browser-check`): the direct WebSocket needs no CORS. Negotiate returns
  no CORS header, so a page can't use it, which doesn't matter since it isn't needed.

### Static archive

- Season index: `https://livetiming.formula1.com/static/{year}/Index.json`, listing meetings and
  sessions with each session's relative `Path`. Per session: `{Topic}.jsonStream` (updates) and
  `{Topic}.json` (final state).
- `.jsonStream`: one update per line, `HH:MM:SS.mmm{json}`. The time is an offset from the start of
  the **recording** (which began ~15 minutes before the session), not the session start. Files can
  start with a UTF-8 BOM and use CRLF. Use `Utc` fields for real times.
- **Since ~15 Oct 2026 everything under `/static/{year}/` needs an F1 TV token**
  (`Authorization: Bearer <subscriptionToken>`), otherwise a bare CloudFront 401. Only the root
  `static/SessionInfo.json` stays open. Source: FastF1 issue #978.
- **Where the token comes from (checked 2026-12-23):** the `auth-session` cookie on
  `f1tv.formula1.com` holds the F1 TV login token, a JWT (claims include `email`), whose
  `subscriptionToken` claim is the token the archive wants. The login token itself gets a 401;
  `createArchiveClient` refuses it locally with a message. This replaced the older
  `login-session` cookie (`data.subscriptionToken` in URL-encoded JSON), which FastF1 and
  Pitboard's docs still describe.
- With a token, a missing file returns **403, not 404**. Treat 403 and 404 as missing; only 401
  means the token was refused. Not every session has every topic (practice has no `LapCount`).

### Payload quirks

- **Arrays arrive as objects keyed by index** (`{"0": {...}, "3": {...}}`) and merge into the
  existing entries.
- Updates contain only changed fields: missing means unchanged, not null.
- `_kf: true` at the top of a topic's update means it's the topic's full state: **replace, don't
  merge** (otherwise a car missing from the keyframe keeps its old line). Drop the marker.
- `_deleted` is an array of keys to remove at the same level, e.g.
  `{"PersonalBestLapTime":{"Value":"","_deleted":["Position"]}}` (seen in `TimingStats`).
  Only ever seen on objects. On a list its meaning (null the index, or shift the rest?) is
  unknown, so the shape check drops it and reports drift (`expected: "list index"`, `got:
  "_deleted"`) instead of guessing. Decide the merge from a real sighting.
- `.z` topics are base64-encoded raw deflate (out of scope for v1).
- Drivers are keyed by racing number as a **string** (`"1"`, `"44"`). `Position` is a string too.
- The feed can report duplicate positions or stale `InPit` flags; consumers should sort
  defensively.

### Fields worth knowing

- `SessionInfo.Type` is `Practice` | `Qualifying` | `Race`; `Name` tells sprint sessions apart;
  practice has `Number`. `SessionInfo.Path` is the session's archive path.
- `TimingData.Lines[n]`: `Position`, `GapToLeader`, `IntervalToPositionAhead.Value`, `InPit`,
  `PitOut`, `Retired`, `Stopped`, `BestLapTime` (`Value`, `Lap`), `Sectors[0..2]` (`Value`,
  `PreviousValue`, `OverallFastest`, `PersonalFastest`, `Segments[].Status`).
- Gap and interval strings seen: `""`, `"LAP 23"` (leader), `"+0.892"`, `"1L"`.
- Practice and qualifying: `Lines[n].TimeDiffToFastest` and `TimeDiffToPositionAhead` (`"+0.412"`, `""`
  for the fastest car). The per-part `Lines[n].Stats[]` spells it `TimeDifftoPositionAhead`.
- Qualifying: `TimingData.SessionPart` (1/2/3), `NoEntries` (cars per part, never hard-code),
  `Lines[n].KnockedOut`, `Lines[n].BestLapTimes` (a real array, one per part). `Lines[n].Cutoff`
  was always false: don't rely on it. `CutOffTime` is the 107% time and `CutOffPercentage` its rule (`"107"`).
- Segment status `2064` is the pit lane; `0` is not yet reached. A new sector 1 time clears
  sectors 2 and 3.
- `TimingAppData.Lines[n].Stints[]`: `Compound`, `TotalLaps` (the latest entry is the current tyre).
- `TimingStats.Lines[n]`: `PersonalBestLapTime` (`Value`, `Lap`, `Position`), `BestSectors[i]`,
  `BestSpeeds`.
- `DriverList[n]`: `Tla`, `TeamColour` (hex **without** `#`), `RacingNumber`.
- `TrackStatus.Status`: `"1"` green, `"2"` yellow, `"4"` SC, `"5"` red, `"6"` VSC, `"7"` VSC
  ending.
- `LapCount`: `CurrentLap`, `TotalLaps`.
- **The clock must be extrapolated.** `ExtrapolatedClock` (`Utc`, `Remaining`, `Extrapolating`)
  only updates when the clock starts or stops. While `Extrapolating` is true, count `Remaining`
  down from `Utc`. An update can omit `Extrapolating` (unchanged).
- **`ExtrapolatedClock.Utc` is not "now"**; it's when `Remaining` was set. The feed's "now" is
  `Heartbeat.Utc` (every ~15s, up to 7 fractional digits). Map offsets to UTC by keeping the latest
  `Utc − offset` estimate (delays only make a heartbeat look early).
