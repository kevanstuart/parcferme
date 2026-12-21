import { describe, expect, it } from "vitest";
import type { Json } from "../src/json.ts";
import {
	type FeedState,
	isKeyframe,
	mergePatch,
	mergeTopic,
} from "../src/merge.ts";
import { list, obj, str } from "../src/shape.ts";

// Synthetic data modelled on the feed's shapes. Not real F1 data.

/** Freezes a value deeply, so any mutation of an input throws in strict mode. */
function deepFreeze<T>(value: T): T {
	if (typeof value === "object" && value !== null) {
		for (const child of Object.values(value)) {
			deepFreeze(child);
		}
		Object.freeze(value);
	}
	return value;
}

describe("mergePatch", () => {
	it("merges objects key by key and leaves missing keys unchanged", () => {
		const base = { Lines: { "7": { Position: "1", InPit: false } } };
		const patch = { Lines: { "7": { InPit: true } } };
		expect(mergePatch(base, patch)).toEqual({
			Lines: { "7": { Position: "1", InPit: true } },
		});
	});

	it("sets an explicit null", () => {
		expect(mergePatch({ Value: "1:30.000" }, { Value: null })).toEqual({
			Value: null,
		});
	});

	it("merges an index-keyed object into an array", () => {
		const base = { Stints: [{ Compound: "SOFT", TotalLaps: 3 }] };
		const patch = {
			Stints: { "0": { TotalLaps: 4 }, "1": { Compound: "HARD" } },
		};
		expect(mergePatch(base, patch)).toEqual({
			Stints: [{ Compound: "SOFT", TotalLaps: 4 }, { Compound: "HARD" }],
		});
	});

	it("fills a gap with null so an index keeps its slot", () => {
		expect(mergePatch([], { "2": "x" })).toEqual([null, null, "x"]);
	});

	it("ignores non-index keys and indexes over the cap in array patches", () => {
		expect(
			mergePatch(["a"], { "-1": "x", "01": "y", foo: "z", "10001": "w" }),
		).toEqual(["a"]);
	});

	it("replaces with a real array, a string, a number or a boolean", () => {
		expect(mergePatch([1, 2, 3], [9])).toEqual([9]);
		expect(mergePatch({ a: 1 }, "x")).toBe("x");
		expect(mergePatch("x", 5)).toBe(5);
		expect(mergePatch(5, false)).toBe(false);
	});

	it("turns a non-object base into an object when the patch is an object", () => {
		expect(mergePatch("old", { Value: "new" })).toEqual({ Value: "new" });
		expect(mergePatch(undefined, { Value: "new" })).toEqual({ Value: "new" });
	});

	it("removes keys listed in _deleted before applying the rest", () => {
		const base = { Best: { Value: "1:30.000", Position: 3, Lap: 5 } };
		const patch = { Best: { Value: "", _deleted: ["Position", "Lap"] } };
		expect(mergePatch(base, patch)).toEqual({ Best: { Value: "" } });
	});

	it("lets an update set a key it also deletes", () => {
		expect(
			mergePatch({ a: { x: 1 } }, { a: { y: 2 }, _deleted: ["a"] }),
		).toEqual({
			a: { y: 2 },
		});
	});

	it("accepts numeric keys in _deleted", () => {
		expect(mergePatch({ "1": "a", "2": "b" }, { _deleted: [1] })).toEqual({
			"2": "b",
		});
	});

	it("ignores a malformed _deleted", () => {
		const base = { a: 1, b: 2 };
		expect(mergePatch(base, { _deleted: "a" })).toEqual(base);
		expect(mergePatch(base, { _deleted: ["a", { b: true }] })).toEqual(base);
	});

	it("drops _kf markers at any depth", () => {
		expect(
			mergePatch({}, { a: { _kf: true, b: [{ _kf: true, c: 1 }] } }),
		).toEqual({
			a: { b: [{ c: 1 }] },
		});
	});

	it("skips prototype keys", () => {
		const patch = JSON.parse(
			'{"__proto__":{"polluted":true},"constructor":1,"ok":1}',
		) as Json;
		const result = mergePatch({}, patch);
		expect(result).toEqual({ ok: 1 });
		expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});

	it("never reads inherited values from the base", () => {
		expect(mergePatch({}, { toString: { a: 1 } })).toEqual({
			toString: { a: 1 },
		});
	});

	it("does not change its inputs", () => {
		const base = deepFreeze({
			Lines: { "7": { Position: "1" } },
			List: [1, 2],
		});
		const patch = deepFreeze({
			Lines: { "7": { Position: "2" }, _deleted: ["9"] },
			List: { "0": 5 },
		});
		expect(() => mergePatch(base, patch)).not.toThrow();
		expect(base).toEqual({ Lines: { "7": { Position: "1" } }, List: [1, 2] });
	});

	it("keeps the identity of untouched branches", () => {
		const base = {
			Lines: { "7": { Position: "1" }, "9": { Position: "2" } },
			Other: { a: 1 },
		};
		const result = mergePatch(base, { Lines: { "7": { Position: "3" } } });
		expect(result).not.toBe(base);
		expect(result).toMatchObject({ Lines: { "7": { Position: "3" } } });
		const lines = (result as typeof base).Lines;
		expect(lines).not.toBe(base.Lines);
		expect(lines["9"]).toBe(base.Lines["9"]);
		expect((result as typeof base).Other).toBe(base.Other);
	});

	it("builds an array where the shape has a list, even with nothing to merge into", () => {
		const shape = obj({ Sectors: list(obj({ Value: str })) });
		expect(
			mergePatch(undefined, { Sectors: { "1": { Value: "x" } } }, shape),
		).toEqual({
			Sectors: [null, { Value: "x" }],
		});
		expect(mergePatch(undefined, { Sectors: { "1": { Value: "x" } } })).toEqual(
			{
				Sectors: { "1": { Value: "x" } },
			},
		);
	});

	it("shares nothing with the patch", () => {
		const patch = { Messages: [{ Text: "GREEN LIGHT" }], Info: { a: 1 } };
		const result = mergePatch(undefined, patch) as typeof patch;
		patch.Messages[0] = { Text: "changed" };
		patch.Info.a = 2;
		expect(result).toEqual({
			Messages: [{ Text: "GREEN LIGHT" }],
			Info: { a: 1 },
		});
	});
});

describe("mergeTopic", () => {
	const state: FeedState = deepFreeze({
		TimingData: { Lines: { "7": { Position: "1" }, "99": { Position: "2" } } },
		LapCount: { CurrentLap: 3, TotalLaps: 50 },
	});

	it("merges an update into its topic and keeps other topics", () => {
		const next = mergeTopic(state, "LapCount", { CurrentLap: 4 });
		expect(next).toEqual({
			...state,
			LapCount: { CurrentLap: 4, TotalLaps: 50 },
		});
		expect(next.TimingData).toBe(state.TimingData);
	});

	it("adds a new topic", () => {
		expect(mergeTopic({}, "TrackStatus", { Status: "1" })).toEqual({
			TrackStatus: { Status: "1" },
		});
	});

	it("replaces the topic on a keyframe, so a car missing from it is gone", () => {
		const next = mergeTopic(state, "TimingData", {
			_kf: true,
			Lines: { "7": { Position: "" } },
		});
		expect(next.TimingData).toEqual({ Lines: { "7": { Position: "" } } });
	});

	it("ignores prototype topic names", () => {
		expect(mergeTopic(state, "__proto__", { a: 1 })).toBe(state);
	});
});

describe("isKeyframe", () => {
	it("is true only for an object with _kf: true", () => {
		expect(isKeyframe({ _kf: true })).toBe(true);
		expect(isKeyframe({ _kf: "true" })).toBe(false);
		expect(isKeyframe({})).toBe(false);
		expect(isKeyframe([{ _kf: true }])).toBe(false);
		expect(isKeyframe(null)).toBe(false);
	});
});
