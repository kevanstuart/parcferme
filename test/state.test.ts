import { describe, expect, expectTypeOf, it } from "vitest";
import { applyUpdate, type TimingState } from "../src/state.ts";

// Synthetic data modelled on the feed's shapes. Not real F1 data.

describe("applyUpdate", () => {
	it("checks and merges an update for a known topic", () => {
		const { state, patch, drift } = applyUpdate({}, "LapCount", {
			CurrentLap: 3,
			TotalLaps: 50,
		});
		expect(state).toEqual({ LapCount: { CurrentLap: 3, TotalLaps: 50 } });
		expect(patch).toEqual({ CurrentLap: 3, TotalLaps: 50 });
		expect(drift).toEqual([]);
	});

	it("builds arrays for lists even when they first arrive index-keyed", () => {
		const { state } = applyUpdate({}, "TimingData", {
			Lines: {
				"7": { Sectors: { "0": { Value: "30.100" }, "1": { Value: "" } } },
			},
		});
		expect(state.TimingData?.Lines?.["7"]?.Sectors).toEqual([
			{ Value: "30.100" },
			{ Value: "" },
		]);
	});

	it("leaves out a wrong value, keeps the old one and reports the drift", () => {
		const before = applyUpdate({}, "TrackStatus", {
			Status: "1",
			Message: "AllClear",
		}).state;
		const { state, patch, drift } = applyUpdate(before, "TrackStatus", {
			Status: 2,
			Message: "Yellow",
		});
		expect(state.TrackStatus).toEqual({ Status: "1", Message: "Yellow" });
		expect(patch).toEqual({ Message: "Yellow" });
		expect(drift).toEqual([
			{
				topic: "TrackStatus",
				path: "Status",
				kind: "type",
				expected: "string",
				got: "number",
			},
		]);
	});

	it("keeps an unknown field and reports it", () => {
		const { state, drift } = applyUpdate({}, "Heartbeat", {
			Utc: "2026-01-01T12:00:00.0000000Z",
			Extra: 1,
		});
		expect(state.Heartbeat).toEqual({
			Utc: "2026-01-01T12:00:00.0000000Z",
			Extra: 1,
		});
		expect(drift).toEqual([
			{ topic: "Heartbeat", path: "Extra", kind: "new", got: "number" },
		]);
	});

	it("returns the same state when the whole update has the wrong type", () => {
		const before: TimingState = { LapCount: { CurrentLap: 1 } };
		const { state, patch, drift } = applyUpdate(before, "LapCount", [1, 2]);
		expect(state).toBe(before);
		expect(patch).toBeUndefined();
		expect(drift).toHaveLength(1);
	});

	it("replaces a topic on a keyframe", () => {
		const before = applyUpdate({}, "DriverList", {
			"7": { Tla: "AAA" },
			"99": { Tla: "BBB" },
		}).state;
		const { state } = applyUpdate(before, "DriverList", {
			_kf: true,
			"7": { Tla: "AAA" },
		});
		expect(state.DriverList).toEqual({ "7": { Tla: "AAA" } });
	});

	it("merges an unknown topic unchecked", () => {
		const { state, drift } = applyUpdate({}, "WeatherData", {
			AirTemp: "21.0",
		});
		expect(state.WeatherData).toEqual({ AirTemp: "21.0" });
		expect(drift).toEqual([]);
	});

	it("types known topics and leaves others unknown", () => {
		const { state } = applyUpdate({}, "LapCount", { CurrentLap: 3 });
		expectTypeOf(state.LapCount?.CurrentLap).toEqualTypeOf<
			number | undefined
		>();
		expectTypeOf(state.TimingData?.Lines?.["7"]?.Position).toEqualTypeOf<
			string | undefined
		>();
		expectTypeOf(state.WeatherData).toEqualTypeOf<unknown>();
	});
});
