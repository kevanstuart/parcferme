# New project: parcferme, a typed TypeScript client for F1's live timing feed

I want to build and publish `parcferme` on npm: a type-safe TypeScript client for Formula 1's unofficial
live timing feed (SignalR Core at `wss://livetiming.formula1.com/signalrcore`). It's for people building live things in JS/TS — dashboards, bots, overlays, small displays. It is NOT a port of FastF1's analysis features (pandas-style tables, plotting); FastF1 is only a reference for feed behaviour.

This folder is empty and will become a new GitHub repository. Plan first: research, then present a plan
and wait for my approval before writing any code.

## Where the knowledge comes from

I already built a working feed client inside my hobby project Pitboard, at `~/Projects/pitboard`. Read
these first; they are the best source of verified feed behaviour:

- `~/Projects/pitboard/CLAUDE.md`, section "The F1 feed: facts and gotchas" (connection, keyframes,
  index-keyed arrays, `_deleted`/`_kf`, clock extrapolation, archive auth, field findings per session
  type, all verified against 2026 data).
- `server/src/feed/` (SignalR connection, live session with reconnect/resubscribe, `.jsonStream` parser,
  recorder, feed clock), `server/src/state/` (merge with `_kf` replace, safe readers),
  `server/scripts/` (archive fetcher with the token rules).

Port ideas and code from there freely (it's my code), but **never copy anything from
`~/Projects/pitboard/fixtures/` or `.cache/`**: those are real F1 data that F1's terms don't allow
rehosting, and this repo will be public. Tests here must use small hand-written (synthetic) feed data
modelled on the real shapes.

## Prior art to compare against first

`@exhumer/f1-live-timing` (https://github.com/eXhumer/f1-live-timing, MIT, v2.4.0 on 2026-11-06, one
author, ~65 downloads/week) already does live + archive + recording + replay timeline + telemetry, with
typed state per topic. Gaps I noticed: no runtime validation, no patch/update types, Node 22.19+ only,
own SignalR client and `undici` as dependencies, token passed to the live client for telemetry. Before
planning, review it properly and tell me honestly whether contributing to it beats building a new package.
FastF1 (`fastf1/livetiming/client.py`, issue #978) is the Python reference.

## What I'm picturing (challenge any of it)

Layers, each usable alone:

1. **Core** (no network, runs in Node and browsers): topic name → type map; full-state types and derived
   update/patch types (partial at any depth, arrays arriving as index-keyed objects, `_deleted`, `_kf`);
   the merge; the `.jsonStream` parser (BOM, `HH:MM:SS.mmm{json}`); runtime validation at the boundary
   that is lenient (unknown fields pass, missing fields are fine) and reports drift instead of throwing.
2. **Live client**: connect, subscribe, typed snapshot + change events, reconnect with backoff,
   `Subscribe` reply replaces state, updates queued until the reply arrives. No login.
3. **Recorder + replay**: record the live feed in the archive's format; replay recordings (and archive
   sessions) at any speed with the same typed API. Lets people build without any token.
4. **Archive client** (optional): bring-your-own F1 TV token, passed in per call or per client.
5. **Helpers** (optional): parse lap times / gaps / intervals (`"1:31.285"`, `"+0.412"`, `"1L"`,
   `"LAP 23"`), an extrapolated session clock, maybe the Jolpica calendar.

Start with the topics Pitboard uses (`SessionInfo`, `TimingData`, `TimingAppData`, `TimingStats`,
`DriverList`, `TrackStatus`, `ExtrapolatedClock`, `LapCount`, `RaceControlMessages`, `Heartbeat`) and
design so more can be added without breaking changes.

## Non-negotiable rules

- **Credentials:** the package never asks for, handles or stores an F1 email/password and never runs a
  login flow. A token is only ever passed in by the caller, used only as `Authorization: Bearer` to
  `https://livetiming.formula1.com/static/`, never followed through redirects, never logged (at most
  "auth: on, expires <date>"), never written to disk. Check `exp` locally and refuse expired tokens.
  Telemetry topics (`CarData.z`, `Position.z`) that need a login are out of scope for v1.
- **Data:** no real F1 data in the repo, tests, docs or examples. Tests never touch the network.
- **Unofficial:** README states it's unofficial and not affiliated with Formula 1; avoid F1 trademarks in
  the package name and logo. Be polite to F1's servers: no polling loops on the archive.
- **Stack:** TypeScript strict, ESM, no `any` (feed data starts as `unknown`/JSON and is narrowed),
  Vitest, Biome (never ESLint/Prettier), pnpm. Keep runtime dependencies minimal and ask me before adding
  any (including `@microsoft/signalr` and any schema library).

## Decisions I want you to bring to me in the plan

- Build new vs contribute to `@exhumer/f1-live-timing`, with reasons.
- License (I lean MIT). The name is decided: `parcferme` (npm and the GitHub repo).
- Plan an early `0.0.0`
  placeholder publish to claim it, and use the parc fermé idea (held, checked, untouched data) in the README.
- Runtime validation approach: a schema library (zod / valibot / other — size matters for browsers) with
  types inferred from schemas, or hand-written guards; and how drift gets reported.
- SignalR transport: `@microsoft/signalr` vs a small hand-written SignalR Core client over `WebSocket`
  (the browser story and dependency count both depend on this; note browsers hit CORS on F1's negotiate
  endpoint, so document what browser use really means).
- Node/browser targets, minimum Node version, and build/publish setup (types, ESM, `exports`, provenance).
- How raw strings (times, intervals, positions, colours without `#`) are exposed: raw, parsed, or both.
- A schema-drift tool: a script I can run against my own local recordings to report new, missing or
  changed fields (run locally only; outputs never committed).
- A milestone plan, smallest useful release first, and how Pitboard could switch to the package later.

Set up the repo's own `CLAUDE.md` early (my global workflow applies: plan first, a branch per change,
hand back a commit message; I commit, push and merge).
