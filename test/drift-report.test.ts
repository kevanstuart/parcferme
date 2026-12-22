import { describe, expect, it } from "vitest";
import { analyse, formatSummary, leafPaths } from "../scripts/drift-report.ts";
import { list, num, obj, record, str } from "../src/shape.ts";

// Synthetic streams modelled on the archive format. Not real F1 data.

const files = [
	{
		session: "a",
		topic: "LapCount",
		text: '00:00:01.000{"CurrentLap":1,"TotalLaps":50}\n00:00:02.000{"CurrentLap":"2"}\nbroken\n',
	},
	{
		session: "b",
		topic: "LapCount",
		text: '00:00:01.000{"CurrentLap":"1","Extra":true}\n',
	},
	{
		session: "b",
		topic: "WeatherData",
		text: '00:00:01.000{"AirTemp":"21.0"}\n',
	},
	{ session: "b", topic: "TrackStatus", text: '00:00:01.000{"Status":"1"}\n' },
];

describe("analyse", () => {
	it("counts files, sessions, updates and bad lines", () => {
		const summary = analyse(files);
		expect(summary.files).toBe(4);
		expect(summary.sessions.size).toBe(2);
		expect(summary.updates).toBe(4);
		expect(summary.badLines).toBe(1);
		expect([...summary.uncheckedTopics]).toEqual(["WeatherData"]);
	});

	it("groups type changes and new fields across sessions", () => {
		const summary = analyse(files);
		expect([...summary.typeChanges.values()]).toEqual([
			{
				topic: "LapCount",
				path: "CurrentLap",
				detail: "expected number, got string",
				times: 2,
				sessions: new Set(["a", "b"]),
			},
		]);
		expect([...summary.newFields.values()]).toEqual([
			{
				topic: "LapCount",
				path: "Extra",
				detail: "boolean",
				times: 1,
				sessions: new Set(["b"]),
			},
		]);
	});
});

describe("formatSummary", () => {
	it("reports findings and fields never seen, without values", () => {
		expect(formatSummary(analyse(files))).toBe(
			[
				"Checked 4 files from 2 sessions: 4 updates, 1 bad lines.",
				"",
				"Type changes (values dropped, fix the shape): 1",
				"  LapCount CurrentLap: expected number, got string (2 times, 2 sessions)",
				"",
				"New fields (kept, add to the shape if useful): 1",
				"  LapCount Extra: boolean (1 times, 1 sessions)",
				"",
				"In the shapes but never seen: 1",
				"  TrackStatus Message",
				"",
				"Topics without a shape (not checked): WeatherData",
			].join("\n"),
		);
	});
});

describe("leafPaths", () => {
	it("lists primitive fields in drift path format", () => {
		const shape = obj({
			Lines: record(
				obj({ Position: str, Sectors: list(obj({ Status: num })) }),
			),
		});
		expect(leafPaths(shape, "")).toEqual([
			"Lines.*.Position",
			"Lines.*.Sectors[].Status",
		]);
	});
});
