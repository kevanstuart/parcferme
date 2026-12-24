import { afterEach, describe, expect, it, vi } from "vitest";
import { notify, reportOnce } from "../src/notify.ts";
import type { Drift } from "../src/state.ts";

// Synthetic drift. Not real F1 data.

const drift = (topic: string, path: string, kind: Drift["kind"]): Drift => ({
	topic,
	path,
	kind,
	got: "string",
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("notify", () => {
	it("calls the callback", () => {
		const calls: string[] = [];
		notify(() => calls.push("called"));
		expect(calls).toEqual(["called"]);
	});

	it("logs a callback's error instead of throwing it", () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const thrown = new Error("bug in the app");
		expect(() =>
			notify(() => {
				throw thrown;
			}),
		).not.toThrow();
		expect(error).toHaveBeenCalledWith("parcferme: a callback threw", thrown);
	});
});

describe("reportOnce", () => {
	it("reports each topic, path and kind once", () => {
		const reported: Drift[] = [];
		const report = reportOnce((item) => reported.push(item));
		report([
			drift("LapCount", "CurrentLap", "type"),
			drift("LapCount", "CurrentLap", "type"),
		]);
		report([
			drift("LapCount", "CurrentLap", "type"),
			drift("LapCount", "CurrentLap", "new"), // another kind
			drift("TimingData", "CurrentLap", "type"), // another topic
			drift("LapCount", "TotalLaps", "type"), // another path
		]);
		expect(
			reported.map(({ topic, path, kind }) => `${topic} ${path} ${kind}`),
		).toEqual([
			"LapCount CurrentLap type",
			"LapCount CurrentLap new",
			"TimingData CurrentLap type",
			"LapCount TotalLaps type",
		]);
	});

	it("works without a callback and survives one that throws", () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		expect(() => reportOnce(undefined)([drift("A", "b", "new")])).not.toThrow();
		const report = reportOnce(() => {
			throw new Error("bug in the app");
		});
		expect(() => report([drift("A", "b", "new")])).not.toThrow();
	});
});
