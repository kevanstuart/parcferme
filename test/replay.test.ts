import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createReplay } from "../src/replay.ts";
import type { Drift } from "../src/state.ts";
import type { TimelineEntry } from "../src/timeline.ts";

// Synthetic entries modelled on the feed. Not real F1 data.

const timeline: TimelineEntry[] = [
	{ topic: "LapCount", offsetMs: 0, data: { CurrentLap: 1, TotalLaps: 50 } },
	{ topic: "TrackStatus", offsetMs: 500, data: { Status: "1" } },
	{ topic: "LapCount", offsetMs: 1000, data: { CurrentLap: 2 } },
	{ topic: "LapCount", offsetMs: 3000, data: { CurrentLap: 3 } },
];

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

describe("createReplay", () => {
	it("plays updates at their offsets", async () => {
		const updates: string[] = [];
		const replay = createReplay(timeline, {
			onUpdate: (_state, topic, _patch, offsetMs) =>
				updates.push(`${topic}@${offsetMs}`),
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(updates).toEqual(["LapCount@0"]);
		await vi.advanceTimersByTimeAsync(999);
		expect(updates).toEqual(["LapCount@0", "TrackStatus@500"]);
		await vi.advanceTimersByTimeAsync(1);
		expect(replay.state.LapCount).toEqual({ CurrentLap: 2, TotalLaps: 50 });
		await vi.advanceTimersByTimeAsync(2000);
		await replay.done;
		expect(updates).toHaveLength(4);
	});

	it("applies everything before fromMs at once, then plays at speed", async () => {
		const snapshots: unknown[] = [];
		const updates: number[] = [];
		const replay = createReplay(timeline, {
			fromMs: 1000,
			speed: 2,
			onSnapshot: (state) => snapshots.push(state),
			onUpdate: (_state, _topic, _patch, offsetMs) => updates.push(offsetMs),
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(snapshots).toEqual([
			{
				LapCount: { CurrentLap: 1, TotalLaps: 50 },
				TrackStatus: { Status: "1" },
			},
		]);
		expect(updates).toEqual([1000]);
		await vi.advanceTimersByTimeAsync(999); // 2000ms of recording at double speed
		expect(updates).toEqual([1000]);
		await vi.advanceTimersByTimeAsync(1);
		expect(updates).toEqual([1000, 3000]);
		await replay.done;
	});

	it("still sends a snapshot when the recording ends before fromMs", async () => {
		const snapshots: unknown[] = [];
		const replay = createReplay(timeline, {
			fromMs: 10_000,
			onSnapshot: (state) => snapshots.push(state),
		});
		await replay.done;
		expect(snapshots).toHaveLength(1);
		expect(replay.state.LapCount).toEqual({ CurrentLap: 3, TotalLaps: 50 });
	});

	it("stops during a wait", async () => {
		const replay = createReplay(timeline);
		await vi.advanceTimersByTimeAsync(600);
		replay.stop();
		await replay.done;
		await vi.advanceTimersByTimeAsync(5000);
		expect(replay.state.LapCount).toEqual({ CurrentLap: 1, TotalLaps: 50 });
	});

	it("uses a given clock, timing each wait from the start so waits don't add up", async () => {
		let now = 0;
		const sleeps: number[] = [];
		const clock = {
			now: () => now,
			sleep: async (ms: number) => {
				sleeps.push(ms);
				now += ms;
			},
		};
		const replay = createReplay(timeline, {
			clock,
			onUpdate: () => {
				now += 100; // time spent handling each update
			},
		});
		await replay.done;
		expect(sleeps).toEqual([400, 400, 1900]);
		expect(replay.state.LapCount).toEqual({ CurrentLap: 3, TotalLaps: 50 });
	});

	it("stops at once during a clock's sleep", async () => {
		const replay = createReplay(timeline, {
			clock: { now: () => 0, sleep: () => new Promise(() => {}) },
		});
		await vi.advanceTimersByTimeAsync(0);
		replay.stop();
		await replay.done;
		expect(replay.state.LapCount).toEqual({ CurrentLap: 1, TotalLaps: 50 });
	});

	it('starts at the first entry with fromMs "first"', async () => {
		const sleeps: number[] = [];
		let now = 0;
		const snapshots: unknown[] = [];
		const replay = createReplay(
			[
				{ topic: "LapCount", offsetMs: 5_925_000, data: { CurrentLap: 1 } },
				{ topic: "LapCount", offsetMs: 5_926_000, data: { CurrentLap: 2 } },
			],
			{
				fromMs: "first",
				speed: 2,
				onSnapshot: (state) => snapshots.push(state),
				clock: {
					now: () => now,
					sleep: async (ms) => {
						sleeps.push(ms);
						now += ms;
					},
				},
			},
		);
		await replay.done;
		expect(snapshots).toEqual([{}]);
		expect(sleeps).toEqual([500]);
		expect(replay.state.LapCount).toEqual({ CurrentLap: 2 });
	});

	it("reports each drift once", async () => {
		const drift: Drift[] = [];
		const replay = createReplay(
			[
				{ topic: "LapCount", offsetMs: 0, data: { CurrentLap: "1" } },
				{ topic: "LapCount", offsetMs: 0, data: { CurrentLap: "2" } },
			],
			{ onDrift: (item) => drift.push(item) },
		);
		await replay.done;
		expect(drift.map((item) => item.path)).toEqual(["CurrentLap"]);
	});
});
