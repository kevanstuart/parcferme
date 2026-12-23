import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArchiveAuthError, createArchiveClient } from "../src/archive.ts";

// A fake fetch and a made-up JWT: tests never touch the network and use no real token.
// Responses are synthetic, modelled on the archive.

const NOW = Date.parse("2027-01-01T12:00:00.000Z");
const PATH = "2026/2026-01-04_Test_Grand_Prix/2026-01-04_Race/";

const base64url = (text: string) =>
	btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (payload: object) =>
	`${base64url('{"alg":"none"}')}.${base64url(JSON.stringify(payload))}.c2lnbmF0dXJl`;
const TOKEN = jwt({ exp: NOW / 1000 + 3600 });

type Call = { url: string; init: RequestInit | undefined; at: number };

function fakeFetch(
	respond: (url: string) => Response = () => new Response(""),
) {
	const calls: Call[] = [];
	const fetch = async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input);
		calls.push({ url, init, at: Date.now() });
		return respond(url);
	};
	return { fetch: fetch as typeof globalThis.fetch, calls };
}

const headerOf = (call: Call | undefined) =>
	new Headers(call?.init?.headers).get("Authorization");

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
});
afterEach(() => {
	vi.useRealTimers();
});

describe("the token", () => {
	it("refuses tokens that aren't JWTs or have no exp", () => {
		for (const token of [
			"",
			"abc",
			"a.b",
			"a.b.c!",
			jwt({ sub: "x" }),
			"a.e30.c",
		]) {
			expect(() => createArchiveClient({ token })).toThrow(ArchiveAuthError);
		}
	});

	it("refuses the login token, which holds the subscription token as a claim", () => {
		const login = jwt({ exp: NOW / 1000 + 3600, subscriptionToken: TOKEN });
		expect(() => createArchiveClient({ token: login })).toThrow(
			"pass its subscriptionToken claim instead",
		);
	});

	it("refuses an expired token and one that expires within 5 minutes", () => {
		for (const exp of [NOW / 1000 - 1, NOW / 1000 + 299]) {
			expect(() => createArchiveClient({ token: jwt({ exp }) })).toThrow(
				/expired/,
			);
		}
	});

	it("describes the auth without the token", () => {
		const client = createArchiveClient({ token: TOKEN });
		expect(client.auth).toBe("auth: on, expires 2027-01-01T13:00:00.000Z");
		expect(createArchiveClient().auth).toBe("auth: off");
		expect(JSON.stringify(client)).not.toContain(TOKEN);
		expect(Object.values(client).join(" ")).not.toContain(TOKEN);
	});

	it("sends it as a Bearer header and refuses redirects", async () => {
		const { fetch, calls } = fakeFetch();
		await createArchiveClient({ token: TOKEN, fetch }).topic(PATH, "LapCount");
		expect(calls[0]?.url).toBe(
			"https://livetiming.formula1.com/static/2026/2026-01-04_Test_Grand_Prix/2026-01-04_Race/LapCount.jsonStream",
		);
		expect(headerOf(calls[0])).toBe(`Bearer ${TOKEN}`);
		expect(calls[0]?.init?.redirect).toBe("manual");
	});

	it("sends no header without a token", async () => {
		const { fetch, calls } = fakeFetch();
		await createArchiveClient({ fetch }).topic(PATH, "LapCount");
		expect(headerOf(calls[0])).toBeNull();
	});

	it("refuses a token that expired since the client was made, without a request", async () => {
		const { fetch, calls } = fakeFetch();
		const client = createArchiveClient({ token: TOKEN, fetch });
		vi.setSystemTime(NOW + 3600_000);
		const error = await client.topic(PATH, "LapCount").catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ArchiveAuthError);
		expect(String(error)).not.toContain(TOKEN);
		expect(calls).toHaveLength(0);
	});
});

describe("responses", () => {
	const client = (status: number, init: ResponseInit = {}) =>
		createArchiveClient({
			token: TOKEN,
			fetch: fakeFetch(() => new Response(null, { status, ...init })).fetch,
		});

	it("returns the text, without a BOM", async () => {
		const { fetch } = fakeFetch(() => new Response('﻿00:00:00.000{"A":1}\r\n'));
		const text = await createArchiveClient({ fetch }).topic(PATH, "LapCount");
		expect(text).toBe('00:00:00.000{"A":1}\r\n');
	});

	it("treats 403 and 404 as missing", async () => {
		expect(await client(403).topic(PATH, "LapCount")).toBeUndefined();
		expect(await client(404).topic(PATH, "LapCount")).toBeUndefined();
	});

	it("throws an ArchiveAuthError on 401, without the token", async () => {
		const error = await client(401)
			.topic(PATH, "LapCount")
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ArchiveAuthError);
		expect(String(error)).toContain("refused the token");
		expect(String(error)).not.toContain(TOKEN);
	});

	it("refuses redirects and other failures", async () => {
		await expect(
			client(302, { headers: { location: "https://example.com/" } }).topic(
				PATH,
				"LapCount",
			),
		).rejects.toThrow("Refusing a redirect");
		await expect(client(500).topic(PATH, "LapCount")).rejects.toThrow("500");
	});

	it("refuses a file over 200 MB", async () => {
		await expect(
			client(200, { headers: { "content-length": "300000000" } }).topic(
				PATH,
				"LapCount",
			),
		).rejects.toThrow("Refusing a file over");
	});

	it("rejects bad session paths and topics without a request", async () => {
		const { fetch, calls } = fakeFetch();
		const archive = createArchiveClient({ fetch });
		await expect(archive.topic("2026/../x/", "LapCount")).rejects.toThrow(
			"Invalid session path",
		);
		await expect(archive.topic(PATH, "../Index")).rejects.toThrow(
			"Invalid topic",
		);
		expect(calls).toHaveLength(0);
	});
});

describe("politeness", () => {
	it("makes one request at a time, at least 250ms apart", async () => {
		const { fetch, calls } = fakeFetch();
		const archive = createArchiveClient({ fetch });
		const all = Promise.all([
			archive.topic(PATH, "LapCount"),
			archive.topic(PATH, "TrackStatus"),
			archive.topic(PATH, "Heartbeat"),
		]);
		await vi.advanceTimersByTimeAsync(1000);
		await all;
		expect(calls.map((call) => call.at - NOW)).toEqual([0, 250, 500]);
	});

	it("doesn't retry a failure", async () => {
		const { fetch, calls } = fakeFetch(
			() => new Response(null, { status: 500 }),
		);
		await expect(
			createArchiveClient({ fetch }).topic(PATH, "LapCount"),
		).rejects.toThrow();
		expect(calls).toHaveLength(1);
	});
});

describe("sessions", () => {
	it("lists the season's sessions from Index.json", async () => {
		const index = {
			Year: 2026,
			Meetings: [
				{
					Name: "Test Grand Prix",
					Sessions: [
						{
							Name: "Practice 1",
							Path: "2026/m/p1/",
							StartDate: "2026-01-02T11:30:00",
						},
						{ Name: "Race", Path: "2026/m/r/" },
						{ Name: "No path" },
					],
				},
				"not a meeting",
			],
		};
		const { fetch, calls } = fakeFetch(
			() => new Response(JSON.stringify(index)),
		);
		expect(await createArchiveClient({ fetch }).sessions(2026)).toEqual([
			{
				meeting: "Test Grand Prix",
				name: "Practice 1",
				path: "2026/m/p1/",
				startDate: "2026-01-02T11:30:00",
			},
			{ meeting: "Test Grand Prix", name: "Race", path: "2026/m/r/" },
		]);
		expect(calls[0]?.url).toBe(
			"https://livetiming.formula1.com/static/2026/Index.json",
		);
	});

	it("throws for a bad year or a missing index", async () => {
		const { fetch } = fakeFetch(() => new Response(null, { status: 403 }));
		const archive = createArchiveClient({ fetch });
		await expect(archive.sessions(26)).rejects.toThrow("Invalid year");
		await expect(archive.sessions(2026)).rejects.toThrow("no index for 2026");
	});
});
