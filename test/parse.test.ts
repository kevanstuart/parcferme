import { describe, expect, it } from "vitest";
import {
	parseDuration,
	parseGap,
	parseLapTime,
	parsePosition,
	parseUtc,
	teamColour,
} from "../src/parse.ts";

// Synthetic values in the feed's formats. Not real F1 data.

describe("parseLapTime", () => {
	it("parses lap and sector times", () => {
		expect(parseLapTime("1:31.285")).toBe(91_285);
		expect(parseLapTime("30.100")).toBe(30_100);
		expect(parseLapTime("2:05.009")).toBe(125_009);
	});

	it("rejects anything else", () => {
		for (const text of [undefined, "", "1:60.000", "31.28", "+0.412", "abc"]) {
			expect(parseLapTime(text)).toBeUndefined();
		}
	});
});

describe("parseGap", () => {
	it("parses a time gap, with or without +", () => {
		expect(parseGap("+0.412")).toEqual({ kind: "time", ms: 412 });
		expect(parseGap("+1:02.345")).toEqual({ kind: "time", ms: 62_345 });
		expect(parseGap("12.000")).toEqual({ kind: "time", ms: 12_000 });
	});

	it("parses laps behind", () => {
		expect(parseGap("1L")).toEqual({ kind: "laps", laps: 1 });
		expect(parseGap("+2 LAPS")).toEqual({ kind: "laps", laps: 2 });
	});

	it("parses the leader's lap", () => {
		expect(parseGap("LAP 23")).toEqual({ kind: "leader", lap: 23 });
	});

	it("gives undefined for empty or unknown values", () => {
		for (const text of [undefined, "", "-", "+", "LAP", "L1"]) {
			expect(parseGap(text)).toBeUndefined();
		}
	});
});

describe("parsePosition", () => {
	it("parses positions", () => {
		expect(parsePosition("1")).toBe(1);
		expect(parsePosition("22")).toBe(22);
	});

	it("rejects anything else", () => {
		for (const text of [undefined, "", "0", "01", "1.5", " 3"]) {
			expect(parsePosition(text)).toBeUndefined();
		}
	});
});

describe("parseDuration", () => {
	it("parses a clock duration", () => {
		expect(parseDuration("00:15:00")).toBe(900_000);
		expect(parseDuration("01:00:05")).toBe(3_605_000);
	});

	it("rejects anything else", () => {
		for (const text of [
			undefined,
			"",
			"0:15:00",
			"00:60:00",
			"00:00:60",
			"15:00",
		]) {
			expect(parseDuration(text)).toBeUndefined();
		}
	});
});

describe("parseUtc", () => {
	it("parses feed timestamps with any number of fractional digits", () => {
		const base = Date.UTC(2026, 0, 1, 12, 0, 0);
		expect(parseUtc("2026-01-01T12:00:00Z")).toBe(base);
		expect(parseUtc("2026-01-01T12:00:00.5Z")).toBe(base + 500);
		expect(parseUtc("2026-01-01T12:00:00.1234567Z")).toBe(base + 123);
	});

	it("rejects anything else", () => {
		for (const text of [
			undefined,
			"",
			"2026-01-01T12:00:00",
			"2026-13-01T12:00:00Z",
			"now",
		]) {
			expect(parseUtc(text)).toBeUndefined();
		}
	});
});

describe("teamColour", () => {
	it("adds the #", () => {
		expect(teamColour("12AB3f")).toBe("#12AB3f");
		expect(teamColour("#12AB3F")).toBe("#12AB3F");
	});

	it("rejects anything else", () => {
		for (const text of [undefined, "", "12AB3", "12AB3FF", "GGGGGG"]) {
			expect(teamColour(text)).toBeUndefined();
		}
	});
});
