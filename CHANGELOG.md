# Changelog

Notable changes in each release. Versions follow [semver](https://semver.org): adding a topic
or an optional field is never a breaking change.

## 0.5.0 (2026-12-23)

Options found while moving Pitboard onto parcferme. All additive: existing code works unchanged.

- `createRecorder`: `onRecording(dir)`, called each time a session folder opens.
- `createLiveClient`: `onStatus` gets a third argument, `retryMs`, with `reconnecting`: the wait
  before the next attempt.
- `createReplay`: a `clock` option (`{ now(), sleep(ms) }`) so tests can replay without real
  waits; `stop()` still ends a wait at once.
- `createReplay`: `fromMs: "first"` starts timing at the first entry.

## 0.4.0 (2026-12-23)

- The archive client: `createArchiveClient` lists a season's sessions and fetches topic files
  with your F1 TV token, and `downloadSession` (in `parcferme/node`) saves a session for replay.
- The F1 TV login token is refused with a message pointing to its `subscriptionToken` claim.

## 0.3.0 (2026-12-22)

- Recording and replay: `createRecorder` and `readRecording` (in the new `parcferme/node`),
  `createReplay`, `mergeTimelines` and `FeedClock`.
- The live client passes the feed as sent through `onSnapshot`'s `raw` argument and
  `onMessage`.

## 0.2.0 (2026-12-22)

- The live client: `createLiveClient` and `connectSignalR`, for Node and browsers.
- `DriverList` has `PublicIdRight`.

## 0.1.0 (2026-12-22)

- The core: typed topics, the merge, shape checks and drift reports, the `.jsonStream` format
  and helpers.
