# parcferme

A typed TypeScript client for the unofficial F1 live timing feed, for people building live
things in JavaScript and TypeScript: dashboards, bots, overlays and small displays.

> **Unofficial.** This project is not associated in any way with the Formula 1 companies.
> F1, FORMULA ONE, FORMULA 1, FIA FORMULA ONE WORLD CHAMPIONSHIP, GRAND PRIX and related marks
> are trade marks of Formula One Licensing B.V. The live timing feed is undocumented and can
> change without notice.

**Status:** the core (typed topics, the merge, shape checks, the archive's `.jsonStream`
format and helpers), the live client, recording and replay, and the archive client. No runtime dependencies. Runs in Node 22.4+ and modern browsers.

```sh
npm install parcferme
```

## Why "parc fermé"?

In racing, parc fermé is where the cars are held after qualifying and the race: checked and
left untouched. This package treats feed data the same way:

- **Held:** it keeps each topic's state, merging every update into it the way the feed intends.
- **Checked:** each update is checked against the expected shape, and anything that has
  drifted is reported instead of crashing your app.
- **Untouched:** values stay exactly as the feed sent them (`"1:31.285"`, `"+0.412"`,
  `"LAP 23"`). Helpers parse them when you ask.

## Live timing

`createLiveClient` connects to the live feed, keeps a typed state and reconnects when the
connection drops. No login is needed, and it works the same in Node 22.4+ and in browsers (it
uses the built-in `WebSocket`).

```ts
import { createLiveClient, parseGap } from "parcferme";

const client = createLiveClient({
	onUpdate(state, topic) {
		const car = state.TimingData?.Lines?.["7"];
		console.log(topic, car?.Position, parseGap(car?.GapToLeader));
	},
	onStatus(status, error) {
		console.log(status, error?.message ?? "");
	},
});

// Later:
client.stop();
```

- **Options:** `topics` (defaults to the known topics below), `onSnapshot(state, raw)`,
  `onUpdate(state, topic, patch)`, `onMessage(topic, data)`, `onDrift(drift)` and
  `onStatus(status, error?, retryMs?)`, where status is `connecting`, `live`, `reconnecting` or
  `stopped`; `reconnecting` comes with the reason, if known, and `retryMs`, the wait before the
  next attempt.
  `raw` and `onMessage` give you the feed exactly as F1 sent it, before any checks.
- **Fresh state:** after every (re)connect the feed sends each topic's full state, which
  replaces the whole state (`onSnapshot`), so nothing stale survives into a new session.
- **Reconnects** wait 1s, doubling up to 60s, and reset once connected. Between sessions the
  feed is quiet; that's normal.
- **Drift** (see below) is reported once per field.
- **Your own connection:** pass `connect` to use something other than `connectSignalR`, e.g. a
  fake in tests or a relay.

## Recording and replay

In Node, `parcferme/node` records the live feed as F1 sent it, in the archive's `.jsonStream`
format, one folder per session (`recordings/<year>/<meeting>/<session>_live/`):

```ts
import { createLiveClient } from "parcferme";
import { createRecorder } from "parcferme/node";

const recorder = createRecorder({
	dir: "recordings",
	onRecording: (dir) => console.log(`recording to ${dir}`), // optional
});
createLiveClient({
	onSnapshot: (_state, raw) => recorder.snapshot(raw),
	onMessage: recorder.update,
});
```

`createReplay` plays a recording back with the same callbacks as the live client, so your app
doesn't need to know which one it's getting. `readRecording` reads a session folder line by line
into one time-ordered timeline:

```ts
import { createReplay } from "parcferme";
import { readRecording } from "parcferme/node";

const replay = createReplay(
	readRecording("recordings/2026/<meeting>/<session>_live"),
	{
		speed: 10, // ten times faster
		fromMs: 15 * 60_000, // skip the first 15 minutes, applied at once
		onUpdate(state, topic, patch, offsetMs) {},
	},
);
await replay.done;
```

- **Options:** `speed` (default 1), `fromMs` (default 0; `"first"` starts at the first entry,
  so a file that begins at 01:38:45 doesn't sit idle until then), `onSnapshot(state)`,
  `onUpdate(state, topic, patch, offsetMs)`, `onDrift(drift)`, and `clock`.
- **`clock`:** `{ now(): number; sleep(ms): Promise<void> }`, for tests that shouldn't wait.
  Each wait is timed from the start of playback, so time spent handling updates doesn't add up,
  and `stop()` ends a wait at once whatever the clock.
- **Recorder options:** `dir`, `onError(error)` (defaults to `console.error`), and
  `onRecording(dir)`, called each time a session folder opens.
- **In the browser:** build the timeline yourself, e.g. `parseJsonStream(text)` for each topic
  file, then `mergeTimelines` to put the topics in time order.
- **The feed's "now":** `FeedClock` turns offsets into UTC from `Heartbeat`, so a replay's clock
  shows the session's time, not yours. Pass it each update with `clock.observe(topic, offsetMs,
  patch)`, then call `clock.nowAt(offsetMs)`.
- **Your recordings stay yours:** F1's terms don't allow sharing feed data, so don't publish
  them.

## The archive

F1 keeps past sessions in a static archive. Since October 2026 it needs an F1 TV token,
which you pass in (see [Credentials](#credentials)). `downloadSession` saves a session's topics
in the same format as recordings, so `readRecording` and `createReplay` play them back:

```ts
import { createArchiveClient } from "parcferme";
import { downloadSession, readRecording } from "parcferme/node";

const archive = createArchiveClient({ token: process.env.F1TV_TOKEN });
console.log(archive.auth); // "auth: on, expires 2027-01-05T10:00:00.000Z"

const sessions = await archive.sessions(2026); // [{ meeting, name, path, startDate }]
const { downloaded, cached, missing } = await downloadSession(
	archive,
	sessions[0].path,
	{
		dir: "archive",
	},
);
```

- **`archive.topic(path, topic)`** returns one topic's `.jsonStream` text, or `undefined` if the
  session doesn't have it (practice has no `LapCount`, for example). It works anywhere `fetch`
  can reach the archive; it's made for Node, and the archive may not allow requests from web
  pages.
- **Polite:** one request at a time, at least 250ms apart, no retries. `downloadSession` never
  downloads a file it already has.
- **Errors:** `ArchiveAuthError` means the token is unusable or the archive refused it (401).

## Working with the state

The feed sends each topic's full state once, then updates with only the fields that changed.
Arrays arrive as objects keyed by index, `_kf: true` marks a full replacement and `_deleted`
removes keys. `applyUpdate` handles all of that and returns a new, typed state:

```ts
import { applyUpdate, parseGap, type TimingState } from "parcferme";

let state: TimingState = {};

// Example data in the feed's format.
const result = applyUpdate(state, "TimingData", {
	Lines: { "7": { Position: "2", GapToLeader: "+0.412" } },
});
state = result.state;

state.TimingData?.Lines?.["7"]?.Position; // "2" (typed string | undefined)
parseGap(state.TimingData?.Lines?.["7"]?.GapToLeader); // { kind: "time", ms: 412 }
```

- **Typed:** known topics have full types; every field is optional, because the feed can leave
  any field out. Other topics are accepted as plain JSON.
- **Immutable:** the state is never changed in place, and parts an update didn't touch keep
  their identity, so UI frameworks can compare references.
- **Checked:** `result.drift` lists fields that don't match the expected shape. A value with the
  wrong type is left out (so the types stay true); an unknown field is kept. Nothing throws.

```ts
for (const drift of result.drift) {
	// e.g. { topic: "TimingData", path: "Lines.*.Position", kind: "type", expected: "string", got: "number" }
	console.warn("feed drift", drift);
}
```

### Known topics

`SessionInfo`, `DriverList`, `TimingData`, `TimingAppData`, `TimingStats`, `TrackStatus`,
`ExtrapolatedClock`, `LapCount`, `RaceControlMessages`, `Heartbeat`. Use `TopicState<"TimingData">`
for a topic's type and `TopicPatch<"TimingData">` for its updates.

### Archive format

Recordings and the archive store each topic as a `.jsonStream` file: one update per line,
`HH:MM:SS.mmm{json}`, timed from the start of the recording.

```ts
import { applyUpdate, parseJsonStream, type TimingState } from "parcferme";

const { entries, errors } = parseJsonStream(text); // bad lines are reported, not thrown
let state: TimingState = {};
for (const { offsetMs, data } of entries) {
	state = applyUpdate(state, "TimingData", data).state;
}
```

`formatJsonStreamLine(offsetMs, data)` writes a line.

### Helpers

Each returns `undefined` for anything it can't parse, including `""`.

| Helper          | Example                                                                                                                    |
| --------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `parseLapTime`  | `"1:31.285"` → `91285` (ms)                                                                                                |
| `parseGap`      | `"+0.412"` → `{ kind: "time", ms: 412 }`, `"1L"` → `{ kind: "laps", laps: 1 }`, `"LAP 23"` → `{ kind: "leader", lap: 23 }` |
| `parsePosition` | `"3"` → `3`                                                                                                                |
| `parseDuration` | `"00:15:00"` → `900000` (ms)                                                                                               |
| `parseUtc`      | `"2026-01-01T12:00:00.1234567Z"` → epoch ms                                                                                |
| `teamColour`    | `"3671C6"` → `"#3671C6"`                                                                                                   |
| `remainingMs`   | session time left from `ExtrapolatedClock`, counted down while the clock runs                                              |

```ts
import { remainingMs } from "parcferme";

remainingMs(state.ExtrapolatedClock, Date.now()); // e.g. 1754000
```

## Credentials

Only the archive needs a token; the live feed doesn't. The package never asks for your F1
email or password, never runs a login flow and never stores the token. You pass in your own F1
TV subscription token (a JWT), and the client:

- checks its expiry locally and refuses it if it has expired or expires within 5 minutes,
  before every request;
- sends it only as an `Authorization` header to `https://livetiming.formula1.com/static/`, and
  refuses redirects, so it can't be passed on to another host;
- keeps it out of every message, property and log (`archive.auth` shows only the expiry).

Keep the token out of your code and your repository, e.g. in an environment variable.

To get your token (you need an F1 TV subscription that includes live timing):

1. Sign in at f1tv.formula1.com. In your browser's developer tools, open **Application**
   (Chrome) or **Storage** (Firefox, Safari), then **Cookies**, and copy the value of
   `auth-session`.
2. That cookie holds your F1 TV login token, and the token you need is one of its claims. In the
   developer tools console, run:

   ```js
   const value = decodeURIComponent("<paste the auth-session value>");
   const jwt = value.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)[0];
   JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).subscriptionToken;
   ```

3. Use the printed value (it starts with `eyJ`) as the token. Tokens last a few days; repeat
   these steps when the client says yours has expired. Passing the login token itself is
   refused with a message saying so.

Never share the cookie or the token: either one gives access to your F1 TV account.

## The season calendar

The feed doesn't offer a calendar without a login. For the season's race weekends and session
times, the free [Jolpica F1 API](https://github.com/jolpica/jolpica-f1) (the successor to
Ergast) works well, e.g. `https://api.jolpi.ca/ergast/f1/current.json`. It is not part of this
package.

## License

[MIT](LICENSE)
