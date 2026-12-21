import { describe, expect, it } from "vitest";
import {
	formatJsonStreamLine,
	parseJsonStream,
	parseJsonStreamLine,
} from "../src/json-stream.ts";

// Synthetic lines modelled on the archive format. Not real F1 data.

describe("parseJsonStreamLine", () => {
	it("parses the offset and the JSON", () => {
		expect(parseJsonStreamLine('01:02:03.456{"Status":"1"}')).toEqual({
			ok: true,
			entry: { offsetMs: 3_723_456, data: { Status: "1" } },
		});
	});

	it("accepts any JSON value after the timestamp", () => {
		expect(parseJsonStreamLine("00:00:00.000[1,2]")).toEqual({
			ok: true,
			entry: { offsetMs: 0, data: [1, 2] },
		});
	});

	it("reports a missing or malformed timestamp", () => {
		expect(parseJsonStreamLine('{"Status":"1"}')).toMatchObject({ ok: false });
		expect(parseJsonStreamLine('0:00:00.000{"a":1}')).toMatchObject({
			ok: false,
		});
	});

	it("reports an out-of-range timestamp", () => {
		expect(parseJsonStreamLine("00:60:00.000{}")).toMatchObject({ ok: false });
		expect(parseJsonStreamLine("00:00:60.000{}")).toMatchObject({ ok: false });
	});

	it("reports invalid JSON", () => {
		const result = parseJsonStreamLine("00:00:01.000{not json");
		expect(result.ok).toBe(false);
		expect(!result.ok && result.reason).toMatch(/^Invalid JSON/);
	});
});

describe("parseJsonStream", () => {
	it("strips a BOM, handles CRLF, skips blank lines and reports bad lines", () => {
		const text = '﻿00:00:01.000{"a":1}\r\n\r\nbroken\r\n00:00:02.500{"a":2}\r\n';
		expect(parseJsonStream(text)).toEqual({
			entries: [
				{ offsetMs: 1000, data: { a: 1 } },
				{ offsetMs: 2500, data: { a: 2 } },
			],
			errors: [{ line: 3, reason: "No HH:MM:SS.mmm timestamp at the start." }],
		});
	});

	it("returns nothing for an empty file", () => {
		expect(parseJsonStream("")).toEqual({ entries: [], errors: [] });
	});
});

describe("formatJsonStreamLine", () => {
	it("formats the offset and the JSON", () => {
		expect(formatJsonStreamLine(3_723_456, { Status: "1" })).toBe(
			'01:02:03.456{"Status":"1"}',
		);
	});

	it("clamps negative offsets and drops fractions of a millisecond", () => {
		expect(formatJsonStreamLine(-5, null)).toBe("00:00:00.000null");
		expect(formatJsonStreamLine(1.9, 1)).toBe("00:00:00.0011");
	});

	it("round-trips through the parser", () => {
		const data = { Lines: { "7": { Position: "1" } }, _kf: true };
		expect(parseJsonStreamLine(formatJsonStreamLine(59_999, data))).toEqual({
			ok: true,
			entry: { offsetMs: 59_999, data },
		});
	});
});
