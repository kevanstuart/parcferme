import { parseDuration, parseUtc } from "./parse.ts";
import type { TopicState } from "./topics.ts";

/**
 * Session time remaining at `nowMs` (epoch milliseconds), in milliseconds.
 *
 * `ExtrapolatedClock` only updates when the clock starts or stops. While `Extrapolating` is
 * true, `Remaining` is counted down from `Utc`, which is when `Remaining` was set (not "now").
 * For "now", use `Date.now()` on the live feed and `FeedClock.nowAt(offsetMs)` in a replay (the
 * feed's own "now", from `Heartbeat`). Returns `undefined` without a valid clock, and never goes
 * below zero.
 */
export function remainingMs(
	clock: TopicState<"ExtrapolatedClock"> | undefined,
	nowMs: number,
): number | undefined {
	const remaining = parseDuration(clock?.Remaining);
	if (remaining === undefined) {
		return undefined;
	}
	const since = parseUtc(clock?.Utc);
	if (clock?.Extrapolating !== true || since === undefined) {
		return remaining;
	}
	return Math.max(0, remaining - Math.max(0, nowMs - since));
}
