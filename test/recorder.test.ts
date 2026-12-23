import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createRecorder,
	type RecordingError,
	readRecording,
} from "../src/recorder.ts";
import type { TimelineEntry } from "../src/timeline.ts";

// Synthetic feed data in a temporary folder. Not real F1 data.

const RACE = "2026/2026-01-04_Test_Grand_Prix/2026-01-04_Race/";
const QUALI = "2026/2026-01-04_Test_Grand_Prix/2026-01-03_Qualifying/";
const START = Date.parse("2026-01-04T12:00:00.000Z");

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "parcferme-"));
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(START);
});
afterEach(() => {
	vi.useRealTimers();
	rmSync(dir, { recursive: true, force: true });
});

const sessionDir = (path: string) =>
	join(dir, `${path.replace(/\/$/, "")}_live`);
const lines = (path: string, topic: string) =>
	readFileSync(join(sessionDir(path), `${topic}.jsonStream`), "utf8")
		.trim()
		.split("\n");

async function collect(timeline: AsyncIterable<TimelineEntry>) {
	const entries: TimelineEntry[] = [];
	for await (const entry of timeline) {
		entries.push(entry);
	}
	return entries;
}

describe("createRecorder", () => {
	it("writes a keyframe after a snapshot, then the raw updates", () => {
		const recorder = createRecorder({ dir });
		recorder.snapshot({
			SessionInfo: { Path: RACE, Type: "Race" },
			LapCount: { CurrentLap: 1, TotalLaps: 50 },
		});
		vi.setSystemTime(START + 1500);
		recorder.update("LapCount", { CurrentLap: "2" }); // kept as sent, wrong type and all

		expect(lines(RACE, "SessionInfo")).toEqual([
			`00:00:00.000{"Path":"${RACE}","Type":"Race","_kf":true}`,
		]);
		expect(lines(RACE, "LapCount")).toEqual([
			'00:00:00.000{"CurrentLap":1,"TotalLaps":50,"_kf":true}',
			'00:00:01.500{"CurrentLap":"2"}',
		]);
	});

	it("starts a new folder with a full keyframe when the session changes", () => {
		const recorder = createRecorder({ dir });
		recorder.snapshot({
			SessionInfo: { Path: QUALI },
			LapCount: { CurrentLap: 1 },
		});
		recorder.update("SessionInfo", { Path: RACE, Type: "Race" });
		expect(lines(RACE, "LapCount")).toEqual([
			'00:00:00.000{"CurrentLap":1,"_kf":true}',
		]);
		expect(lines(RACE, "SessionInfo")).toEqual([
			`00:00:00.000{"Path":"${RACE}","Type":"Race","_kf":true}`,
		]);
	});

	it("carries on from the saved start after a restart", () => {
		createRecorder({ dir }).snapshot({ SessionInfo: { Path: RACE } });
		vi.setSystemTime(START + 60_000);
		createRecorder({ dir }).snapshot({ SessionInfo: { Path: RACE } });
		expect(lines(RACE, "SessionInfo")).toEqual([
			`00:00:00.000{"Path":"${RACE}","_kf":true}`,
			`00:01:00.000{"Path":"${RACE}","_kf":true}`,
		]);
	});

	it("reports each session folder it opens", () => {
		const opened: string[] = [];
		const recorder = createRecorder({
			dir,
			onRecording: (folder) => opened.push(folder),
			onError: () => {},
		});
		recorder.snapshot({ SessionInfo: { Path: QUALI } });
		recorder.snapshot({ SessionInfo: { Path: QUALI } }); // same session: no new folder
		recorder.update("SessionInfo", { Path: RACE });
		recorder.update("SessionInfo", { Path: "../../etc/" }); // refused: onError only
		expect(opened).toEqual([sessionDir(QUALI), sessionDir(RACE)]);
	});

	it("refuses unsafe session paths and writes nothing", () => {
		const errors: string[] = [];
		for (const Path of ["../../etc/", "2026/a/b/c/", "2026/../b/", "x/a/b/"]) {
			createRecorder({
				dir,
				onError: (error) => errors.push(error.message),
			}).snapshot({
				SessionInfo: { Path },
			});
		}
		expect(errors).toHaveLength(4);
		expect(errors[0]).toContain("refusing unsafe session path");
		expect(existsSync(join(dir, "2026"))).toBe(false);
	});
});

describe("readRecording", () => {
	it("reads a recording back as one timeline", async () => {
		const recorder = createRecorder({ dir });
		recorder.snapshot({
			SessionInfo: { Path: RACE },
			LapCount: { CurrentLap: 1 },
		});
		vi.setSystemTime(START + 1000);
		recorder.update("LapCount", { CurrentLap: 2 });

		const entries = await collect(readRecording(sessionDir(RACE)));
		expect(entries).toEqual([
			{ topic: "LapCount", offsetMs: 0, data: { CurrentLap: 1, _kf: true } },
			{ topic: "SessionInfo", offsetMs: 0, data: { Path: RACE, _kf: true } },
			{ topic: "LapCount", offsetMs: 1000, data: { CurrentLap: 2 } },
		]);
	});

	it("handles a BOM and CRLF, reports bad lines and picks topics", async () => {
		writeFileSync(
			join(dir, "LapCount.jsonStream"),
			'﻿00:00:01.000{"CurrentLap":1}\r\nnot a line\r\n\r\n00:00:02.000{"CurrentLap":2}\r\n',
		);
		writeFileSync(
			join(dir, "TrackStatus.jsonStream"),
			'00:00:00.000{"Status":"1"}\n',
		);
		const errors: RecordingError[] = [];
		const entries = await collect(
			readRecording(dir, {
				topics: ["LapCount", "Missing"],
				onError: (error) => errors.push(error),
			}),
		);
		expect(entries.map((entry) => entry.offsetMs)).toEqual([1000, 2000]);
		expect(errors).toEqual([
			{
				topic: "LapCount",
				line: 2,
				reason: "No HH:MM:SS.mmm timestamp at the start.",
			},
		]);
	});
});
