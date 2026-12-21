# parcferme

A typed TypeScript client for the unofficial F1 live timing feed, for people building live
things in JavaScript and TypeScript: dashboards, bots, overlays and small displays.

> **Unofficial.** This project is not associated in any way with the Formula 1 companies.
> F1, FORMULA ONE, FORMULA 1, FIA FORMULA ONE WORLD CHAMPIONSHIP, GRAND PRIX and related marks
> are trade marks of Formula One Licensing B.V. The live timing feed is undocumented and can
> change without notice.

**Status:** work in progress. `0.0.0` only claims the name and contains no code yet.

## Why "parc fermé"?

In racing, parc fermé is where the cars are held after qualifying and the race: checked and
left untouched. This package treats feed data the same way:

- **Held:** it keeps each topic's state, merging every update into it the way the feed intends.
- **Checked:** each update is checked against the expected shape, and anything that has
  drifted is reported instead of crashing your app.
- **Untouched:** values stay exactly as the feed sent them (`"1:31.285"`, `"+0.412"`,
  `"LAP 23"`). Helpers parse them when you ask.

## Planned

- **Core** (runs in Node and browsers): typed topics, the merge, the archive's `.jsonStream`
  format and shape checks.
- **Live client:** connect, subscribe, typed snapshot and update events, reconnect. No login.
- **Recorder and replay:** record the live feed and replay it at any speed with the same API.
- **Archive client:** bring your own F1 TV token. The package never asks for, stores or logs
  credentials and never runs a login flow.
- **Helpers:** parse lap times, gaps and intervals, and an extrapolated session clock.

No runtime dependencies.

## The season calendar

The feed doesn't offer a calendar without a login. For the season's race weekends and session
times, the free [Jolpica F1 API](https://github.com/jolpica/jolpica-f1) (the successor to
Ergast) works well, e.g. `https://api.jolpi.ca/ergast/f1/current.json`. It is not part of this
package.

## License

[MIT](LICENSE)
