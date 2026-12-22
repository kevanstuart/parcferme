import { describe, expect, it } from "vitest";
import { FeedClock } from "../src/feed-clock.ts";

// Synthetic heartbeats. Not real F1 data.

const START = Date.parse("2026-01-01T12:00:00.000Z");

describe("FeedClock", () => {
	it("is undefined before the first heartbeat", () => {
		const clock = new FeedClock();
		clock.observe("LapCount", 0, { CurrentLap: 1 });
		clock.observe("Heartbeat", 0, { Utc: "not a time" });
		expect(clock.nowAt(1000)).toBeUndefined();
	});

	it("maps offsets to UTC from the heartbeat", () => {
		const clock = new FeedClock();
		clock.observe("Heartbeat", 15_000, { Utc: "2026-01-01T12:00:15.0000000Z" });
		expect(clock.nowAt(20_000)).toBe(START + 20_000);
	});

	it("keeps the latest start estimate, since delays only make heartbeats look early", () => {
		const clock = new FeedClock();
		clock.observe("Heartbeat", 15_000, { Utc: "2026-01-01T12:00:15.5Z" });
		clock.observe("Heartbeat", 30_000, { Utc: "2026-01-01T12:00:30.2Z" }); // delayed
		expect(clock.nowAt(0)).toBe(START + 500);
	});
});
