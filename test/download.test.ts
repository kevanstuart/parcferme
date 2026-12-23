import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ArchiveClient } from "../src/archive.ts";
import { downloadSession } from "../src/download.ts";

// A fake archive client and a temporary folder. Synthetic data, no network.

const PATH = "2026/2026-01-04_Test_Grand_Prix/2026-01-04_Race/";
let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "parcferme-"));
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function fakeArchive(files: Record<string, string>) {
	const requested: string[] = [];
	const archive: ArchiveClient = {
		auth: "auth: off",
		sessions: async () => [],
		topic: async (_path, topic) => {
			requested.push(topic);
			return files[topic];
		},
	};
	return { archive, requested };
}

describe("downloadSession", () => {
	it("saves each topic, skips files already there and reports missing ones", async () => {
		const folder = join(
			dir,
			"2026",
			"2026-01-04_Test_Grand_Prix",
			"2026-01-04_Race",
		);
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, "TrackStatus.jsonStream"), "kept");
		const { archive, requested } = fakeArchive({
			LapCount: '00:00:00.000{"CurrentLap":1}\n',
			TrackStatus: "new",
		});

		const result = await downloadSession(archive, PATH, {
			dir,
			topics: ["LapCount", "TrackStatus", "Heartbeat"],
		});

		expect(result).toEqual({
			downloaded: ["LapCount"],
			cached: ["TrackStatus"],
			missing: ["Heartbeat"],
		});
		expect(requested).toEqual(["LapCount", "Heartbeat"]);
		expect(readFileSync(join(folder, "LapCount.jsonStream"), "utf8")).toBe(
			'00:00:00.000{"CurrentLap":1}\n',
		);
		expect(readFileSync(join(folder, "TrackStatus.jsonStream"), "utf8")).toBe(
			"kept",
		);
		expect(readdirSync(folder).sort()).toEqual([
			"LapCount.jsonStream",
			"TrackStatus.jsonStream",
		]);
	});

	it("defaults to the known topics", async () => {
		const { archive, requested } = fakeArchive({});
		await downloadSession(archive, PATH, { dir });
		expect(requested).toContain("TimingData");
	});

	it("refuses an unsafe session path", async () => {
		const { archive } = fakeArchive({});
		await expect(downloadSession(archive, "../../x/", { dir })).rejects.toThrow(
			"Invalid session path",
		);
	});
});
