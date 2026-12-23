import { describe, expect, it } from "vitest";
import { sessionSegments } from "../src/session-path.ts";

describe("sessionSegments", () => {
	it("splits a session path, with or without the trailing slash", () => {
		const parts = ["2026", "2026-01-04_Test_Grand_Prix", "2026-01-04_Race"];
		expect(
			sessionSegments("2026/2026-01-04_Test_Grand_Prix/2026-01-04_Race/"),
		).toEqual(parts);
		expect(
			sessionSegments("2026/2026-01-04_Test_Grand_Prix/2026-01-04_Race"),
		).toEqual(parts);
		expect(sessionSegments("2026/São_Paulo/Race/")).toEqual([
			"2026",
			"São_Paulo",
			"Race",
		]);
	});

	it("refuses anything that could escape a folder or change a URL", () => {
		for (const path of [
			"",
			"/2026/m/s/",
			"../../etc/",
			"2026/m/",
			"2026/m/s/x/",
			"26/m/s/",
			"2026/../s/",
			"2026/./s/",
			"2026//s/",
			"2026/m\\x/s/",
			"2026/m%2F/s/",
			"2026/m?/s/",
			"2026/m#/s/",
			"2026/C:/s/",
			"2026/m\u0000/s/",
		]) {
			expect(sessionSegments(path), path).toBeUndefined();
		}
	});
});
