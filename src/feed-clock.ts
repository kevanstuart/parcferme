import { isJsonObject, type Json } from "./json.ts";
import { parseUtc } from "./parse.ts";

/**
 * The feed's idea of "now", so displays don't depend on the wall clock.
 *
 * Each `Heartbeat` (about every 15s) pairs an offset with its `Utc`; the difference is when the
 * recording started. Delays only ever make a heartbeat look early, so the latest estimate is the
 * best one. `ExtrapolatedClock.Utc` is not "now": it is when `Remaining` was set.
 */
export class FeedClock {
	#startMs: number | undefined;

	/** Pass every update (or at least every `Heartbeat`) with its offset. */
	observe(topic: string, offsetMs: number, data: Json): void {
		if (topic !== "Heartbeat" || !isJsonObject(data)) {
			return;
		}
		const utcMs = parseUtc(typeof data.Utc === "string" ? data.Utc : undefined);
		if (utcMs === undefined) {
			return;
		}
		const startMs = utcMs - offsetMs;
		if (this.#startMs === undefined || startMs > this.#startMs) {
			this.#startMs = startMs;
		}
	}

	/** UTC epoch milliseconds at `offsetMs`, or `undefined` before the first `Heartbeat`. */
	nowAt(offsetMs: number): number | undefined {
		return this.#startMs === undefined ? undefined : this.#startMs + offsetMs;
	}
}
