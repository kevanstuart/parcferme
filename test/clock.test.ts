import { describe, expect, it } from "vitest";
import { remainingMs } from "../src/clock.ts";

// Synthetic clock values. Not real F1 data.

const SET_AT = "2026-01-01T12:00:00.0000000Z";
const SET_AT_MS = Date.UTC(2026, 0, 1, 12, 0, 0);

describe("remainingMs", () => {
	it("counts down from Utc while extrapolating", () => {
		const clock = { Utc: SET_AT, Remaining: "01:00:00", Extrapolating: true };
		expect(remainingMs(clock, SET_AT_MS + 90_000)).toBe(3_510_000);
	});

	it("stops at zero", () => {
		const clock = { Utc: SET_AT, Remaining: "00:00:10", Extrapolating: true };
		expect(remainingMs(clock, SET_AT_MS + 60_000)).toBe(0);
	});

	it("doesn't count up when now is before Utc", () => {
		const clock = { Utc: SET_AT, Remaining: "00:10:00", Extrapolating: true };
		expect(remainingMs(clock, SET_AT_MS - 5_000)).toBe(600_000);
	});

	it("holds Remaining while stopped or when Extrapolating is missing", () => {
		expect(
			remainingMs(
				{ Utc: SET_AT, Remaining: "00:15:00", Extrapolating: false },
				0,
			),
		).toBe(900_000);
		expect(remainingMs({ Remaining: "00:15:00" }, SET_AT_MS)).toBe(900_000);
	});

	it("holds Remaining when Utc is invalid", () => {
		const clock = { Utc: "soon", Remaining: "00:15:00", Extrapolating: true };
		expect(remainingMs(clock, SET_AT_MS)).toBe(900_000);
	});

	it("gives undefined without a valid clock", () => {
		expect(remainingMs(undefined, SET_AT_MS)).toBeUndefined();
		expect(
			remainingMs({ Utc: SET_AT, Extrapolating: true }, SET_AT_MS),
		).toBeUndefined();
	});
});
