import { isJsonObject } from "./json.ts";
import { sessionSegments } from "./session-path.ts";

/**
 * F1's static archive (see "Static archive" in CLAUDE.md). Since about 15 Oct 2026 it needs an
 * F1 TV token, which the caller passes in. The token rules:
 *
 * - It must be a JWT whose `exp` is more than 5 minutes away, checked when the client is
 *   created and again before every request. The signature isn't checked: F1's server does that.
 * - It lives only in this closure, never on an object, so it can't be logged or serialised.
 * - It is sent only as `Authorization: Bearer` to URLs built here under ARCHIVE_BASE, and
 *   redirects are refused so it can't be forwarded. No message ever contains it.
 *
 * Polite to F1's servers: one request at a time, at least 250ms apart, no retries.
 */

const ARCHIVE_BASE = "https://livetiming.formula1.com/static/";
/** Treat the token as expired this long before `exp`, as FastF1 does. */
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;
/** The pause between requests FastF1 uses. */
const REQUEST_INTERVAL_MS = 250;
/** Archive files are tens of MB at most; anything bigger is bad data. */
const MAX_FILE_BYTES = 200 * 1024 * 1024;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const TOPIC = /^[A-Za-z][A-Za-z0-9_.]*$/;

/** The token is unusable, or the archive refused it (401). */
export class ArchiveAuthError extends Error {
	override name = "ArchiveAuthError";
}

/** One session from a season's `Index.json`. */
export type ArchiveSession = {
	meeting: string;
	name: string;
	/** The session's archive path, e.g. `2026/2026-01-04_Test_Grand_Prix/2026-01-04_Race/`. */
	path: string;
	startDate?: string;
};

export type ArchiveOptions = {
	/** An F1 TV subscription token (JWT). Without it the archive answers 401. */
	token?: string;
	/** Defaults to the global `fetch`; tests pass a fake. */
	fetch?: typeof globalThis.fetch;
};

export type ArchiveClient = {
	/** Safe to log: `auth: on, expires <date>` or `auth: off`. */
	readonly auth: string;
	/** The season's sessions, from `{year}/Index.json`. */
	sessions(year: number): Promise<ArchiveSession[]>;
	/** A topic's `.jsonStream` text for one session, or `undefined` if the archive has none. */
	topic(sessionPath: string, topic: string): Promise<string | undefined>;
};

/** Throws an `ArchiveAuthError` straight away if the token is not a usable JWT. */
export function createArchiveClient(
	options: ArchiveOptions = {},
): ArchiveClient {
	const fetch = options.fetch ?? globalThis.fetch;
	const { token } = options;
	const expiresMs = token === undefined ? undefined : tokenExpiry(token);
	let queue: Promise<unknown> = Promise.resolve();
	let lastRequestMs = Number.NEGATIVE_INFINITY;

	/** Runs requests one at a time, at least REQUEST_INTERVAL_MS apart. */
	function request(url: string): Promise<string | undefined> {
		const run = queue.then(async () => {
			const waitMs = lastRequestMs + REQUEST_INTERVAL_MS - Date.now();
			if (waitMs > 0) {
				await new Promise((resolve) => setTimeout(resolve, waitMs));
			}
			try {
				return await send(url);
			} finally {
				lastRequestMs = Date.now();
			}
		});
		queue = run.catch(() => {});
		return run;
	}

	async function send(url: string): Promise<string | undefined> {
		const headers: Record<string, string> = {};
		if (token !== undefined && expiresMs !== undefined) {
			checkExpiry(expiresMs);
			headers.Authorization = `Bearer ${token}`;
		}
		const response = await fetch(url, { headers, redirect: "manual" });
		const { status } = response;
		if (status === 401) {
			await response.body?.cancel();
			throw new ArchiveAuthError(
				token === undefined
					? "The archive needs an F1 TV token (401)."
					: "The archive refused the token (401): it may have expired or been revoked.",
			);
		}
		// A missing file is 403 (S3 behaviour) as well as 404.
		if (status === 403 || status === 404) {
			await response.body?.cancel();
			return undefined;
		}
		if (response.type === "opaqueredirect" || (status >= 300 && status < 400)) {
			await response.body?.cancel();
			throw new Error(`Refusing a redirect from ${url}.`);
		}
		if (!response.ok) {
			await response.body?.cancel();
			throw new Error(`The archive answered ${status} for ${url}.`);
		}
		return readText(response, url);
	}

	return {
		auth:
			expiresMs === undefined
				? "auth: off"
				: `auth: on, expires ${new Date(expiresMs).toISOString()}`,

		async sessions(year) {
			if (!Number.isInteger(year) || year < 1000 || year > 9999) {
				throw new Error(`Invalid year ${year}.`);
			}
			const text = await request(`${ARCHIVE_BASE}${year}/Index.json`);
			if (text === undefined) {
				throw new Error(`The archive has no index for ${year}.`);
			}
			return indexSessions(text);
		},

		async topic(sessionPath, topic) {
			const segments = sessionSegments(sessionPath);
			if (segments === undefined) {
				throw new Error(
					`Invalid session path ${JSON.stringify(sessionPath)}: expected <year>/<meeting>/<session>/.`,
				);
			}
			if (!TOPIC.test(topic)) {
				throw new Error(`Invalid topic ${JSON.stringify(topic)}.`);
			}
			const parts = [...segments, `${topic}.jsonStream`];
			return request(
				`${ARCHIVE_BASE}${parts.map(encodeURIComponent).join("/")}`,
			);
		},
	};
}

/** Reads `exp` from the JWT, in milliseconds, and refuses tokens that are malformed or expired. */
function tokenExpiry(token: string): number {
	const parts = token.split(".");
	if (parts.length !== 3 || !parts.every((part) => BASE64URL.test(part))) {
		throw new ArchiveAuthError(
			"The token is not a JWT (expected three base64url parts).",
		);
	}
	let payload: unknown;
	try {
		payload = JSON.parse(decodeBase64Url(parts[1] ?? ""));
	} catch {
		payload = undefined;
	}
	// The F1 TV login token carries the subscription token as a claim. The archive refuses
	// the login token with a bare 401, so say so before anything is sent.
	if (isJsonObject(payload) && "subscriptionToken" in payload) {
		throw new ArchiveAuthError(
			"This is the F1 TV login token, not the subscription token: pass its subscriptionToken claim instead.",
		);
	}
	const exp = isJsonObject(payload) ? payload.exp : undefined;
	if (typeof exp !== "number" || !Number.isFinite(exp)) {
		throw new ArchiveAuthError('The token has no valid "exp" claim.');
	}
	const expiresMs = exp * 1000;
	checkExpiry(expiresMs);
	return expiresMs;
}

function checkExpiry(expiresMs: number): void {
	if (expiresMs - EXPIRY_MARGIN_MS <= Date.now()) {
		throw new ArchiveAuthError(
			`The token expired (or expires within 5 minutes) at ${new Date(expiresMs).toISOString()}.`,
		);
	}
}

/** `atob` rather than Node's `Buffer`, so this works everywhere. */
function decodeBase64Url(part: string): string {
	const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
	const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
	return new TextDecoder().decode(
		Uint8Array.from(binary, (char) => char.charCodeAt(0)),
	);
}

/** Reads the body as UTF-8 (dropping a BOM), refusing anything over MAX_FILE_BYTES. */
async function readText(response: Response, url: string): Promise<string> {
	const tooBig = new Error(
		`Refusing a file over ${MAX_FILE_BYTES} bytes from ${url}.`,
	);
	if (Number(response.headers.get("content-length")) > MAX_FILE_BYTES) {
		await response.body?.cancel();
		throw tooBig;
	}
	if (response.body === null) {
		return "";
	}
	const decoder = new TextDecoder();
	let text = "";
	let bytes = 0;
	const reader = response.body.getReader();
	while (true) {
		const { done, value } = await reader.read();
		if (done) {
			return text + decoder.decode();
		}
		bytes += value.byteLength;
		if (bytes > MAX_FILE_BYTES) {
			await reader.cancel();
			throw tooBig;
		}
		text += decoder.decode(value, { stream: true });
	}
}

/** Flattens `Index.json` (`Meetings[].Sessions[]`) into one list, skipping incomplete entries. */
function indexSessions(text: string): ArchiveSession[] {
	let index: unknown;
	try {
		index = JSON.parse(text);
	} catch {
		throw new Error("The archive index is not valid JSON.");
	}
	const sessions: ArchiveSession[] = [];
	for (const meeting of listField(index, "Meetings")) {
		const meetingName = isJsonObject(meeting) ? meeting.Name : undefined;
		for (const session of listField(meeting, "Sessions")) {
			if (!isJsonObject(session)) {
				continue;
			}
			const { Name, Path, StartDate } = session;
			if (typeof Name === "string" && typeof Path === "string") {
				sessions.push({
					meeting: typeof meetingName === "string" ? meetingName : "",
					name: Name,
					path: Path,
					...(typeof StartDate === "string" ? { startDate: StartDate } : {}),
				});
			}
		}
	}
	return sessions;
}

function listField(value: unknown, key: string): unknown[] {
	const field = isJsonObject(value) ? value[key] : undefined;
	return Array.isArray(field) ? field : [];
}
