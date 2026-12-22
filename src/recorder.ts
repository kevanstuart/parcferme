/// <reference types="node" />
import {
	appendFileSync,
	createReadStream,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { isJsonObject, type Json, type JsonObject } from "./json.ts";
import {
	formatJsonStreamLine,
	type JsonStreamError,
	parseJsonStreamLine,
} from "./json-stream.ts";
import { type FeedState, mergeTopic } from "./merge.ts";
import { parseUtc } from "./parse.ts";
import { mergeTimelines, type TimelineEntry } from "./timeline.ts";

/**
 * Saves the live feed as F1 sent it, in the archive's `.jsonStream` format, one folder per
 * session: `<dir>/<year>/<meeting>/<session>_live/<Topic>.jsonStream`, from `SessionInfo.Path`.
 *
 * - The path is untrusted feed data: an unsafe path is refused and nothing is recorded.
 * - Offsets are the time since the recording began. The start is saved in `.origin`, so a
 *   restart carries on with later offsets; offsets never go backwards.
 * - A full keyframe (`_kf: true`, like F1's own) is written after each snapshot and when the
 *   session changes, so a replay of the folder starts from the whole state.
 * - Recording never breaks the live feed: a failed write stops that topic only.
 */

const ORIGIN_FILE = ".origin";
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this rejects.
const UNSAFE_SEGMENT = /[\\/%?#:\u0000-\u001f\u007f]/;

export type RecorderOptions = {
	/** The root folder for recordings. */
	dir: string;
	/** A folder or file that couldn't be written. Defaults to `console.error`. */
	onError?: (error: Error) => void;
};

/** Plugs into the live client: `onSnapshot: (_, raw) => recorder.snapshot(raw)`, `onMessage: recorder.update`. */
export type Recorder = {
	snapshot(raw: JsonObject): void;
	update(topic: string, data: Json): void;
};

type Recording = {
	dir: string;
	originMs: number;
	lastOffsetMs: number;
	broken: Set<string>;
};

export function createRecorder({ dir, onError }: RecorderOptions): Recorder {
	const root = resolve(dir);
	const fail = (error: Error) =>
		onError
			? onError(error)
			: console.error("parcferme: recorder:", error.message);
	/** The feed as sent, merged, so a session change can start with a full keyframe. */
	let raw: FeedState = {};
	/** The last `SessionInfo.Path` seen, recorded or refused. */
	let path: string | undefined;
	let recording: Recording | undefined;

	/** Opens the folder if the session changed; returns true if it did. */
	function follow(): boolean {
		const info = raw.SessionInfo;
		const next =
			isJsonObject(info) && typeof info.Path === "string"
				? info.Path
				: undefined;
		if (next === undefined || next === path) {
			return false;
		}
		path = next;
		recording = open(next);
		return true;
	}

	function open(sessionPath: string): Recording | undefined {
		const segments = sessionPath.replace(/\/$/, "").split("/");
		const [year, meeting, session] = segments;
		const safe =
			segments.length === 3 &&
			/^\d{4}$/.test(year ?? "") &&
			segments.every(
				(s) => s !== "" && s !== "." && s !== ".." && !UNSAFE_SEGMENT.test(s),
			);
		const folder = safe
			? resolve(root, `${year}`, `${meeting}`, `${session}_live`)
			: undefined;
		if (folder === undefined || !folder.startsWith(root + sep)) {
			fail(
				new Error(
					`refusing unsafe session path ${JSON.stringify(sessionPath)}`,
				),
			);
			return undefined;
		}
		try {
			mkdirSync(folder, { recursive: true });
			return {
				dir: folder,
				originMs: origin(folder),
				lastOffsetMs: 0,
				broken: new Set(),
			};
		} catch (error) {
			fail(error instanceof Error ? error : new Error(String(error)));
			return undefined;
		}
	}

	function write(topic: string, data: Json): void {
		if (recording === undefined || recording.broken.has(topic)) {
			return;
		}
		const offsetMs = Math.max(
			recording.lastOffsetMs,
			Date.now() - recording.originMs,
		);
		recording.lastOffsetMs = offsetMs;
		try {
			appendFileSync(
				join(recording.dir, `${topic}.jsonStream`),
				`${formatJsonStreamLine(offsetMs, data)}\n`,
			);
		} catch (error) {
			recording.broken.add(topic);
			fail(
				new Error(
					`stopped recording ${topic}: ${error instanceof Error ? error.message : String(error)}`,
				),
			);
		}
	}

	function writeKeyframe(): void {
		for (const [topic, data] of Object.entries(raw)) {
			write(topic, isJsonObject(data) ? { ...data, _kf: true } : data);
		}
	}

	return {
		snapshot(reply) {
			raw = reply;
			follow();
			writeKeyframe();
		},
		update(topic, data) {
			raw = mergeTopic(raw, topic, data);
			if (follow()) {
				writeKeyframe();
			} else {
				write(topic, data);
			}
		},
	};
}

/** Reads the folder's saved start time, or saves now as the start of a new recording. */
function origin(folder: string): number {
	const file = join(folder, ORIGIN_FILE);
	try {
		const saved = parseUtc(readFileSync(file, "utf8").trim());
		if (saved !== undefined) {
			return saved;
		}
	} catch {
		// No origin yet: a new recording.
	}
	const now = Date.now();
	writeFileSync(file, `${new Date(now).toISOString()}\n`);
	return now;
}

export type RecordingError = JsonStreamError & { topic: string };

/**
 * Reads a session folder (a recording or a downloaded archive session) as one time-ordered
 * timeline, ready for `createReplay`. Files are read line by line, so memory stays small.
 * `topics` defaults to every `.jsonStream` file in the folder; bad lines go to `onError`.
 */
export function readRecording(
	dir: string,
	options: {
		topics?: readonly string[];
		onError?: (error: RecordingError) => void;
	} = {},
): AsyncGenerator<TimelineEntry> {
	const files = new Set(
		readdirSync(dir).filter((name) => name.endsWith(".jsonStream")),
	);
	const topics = (
		options.topics ??
		[...files].sort().map((name) => name.slice(0, -".jsonStream".length))
	).filter((topic) => files.has(`${topic}.jsonStream`));
	return mergeTimelines(
		topics.map((topic) =>
			readTopic(join(dir, `${topic}.jsonStream`), topic, options.onError),
		),
	);
}

async function* readTopic(
	file: string,
	topic: string,
	onError: ((error: RecordingError) => void) | undefined,
): AsyncGenerator<TimelineEntry> {
	const input = createReadStream(file, { encoding: "utf8" });
	const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
	let line = 0;
	try {
		for await (const text of lines) {
			line += 1;
			const trimmed = (line === 1 ? text.replace(/^﻿/, "") : text).trim();
			if (trimmed === "") {
				continue;
			}
			const result = parseJsonStreamLine(trimmed);
			if (result.ok) {
				yield { topic, ...result.entry };
			} else {
				onError?.({ topic, line, reason: result.reason });
			}
		}
	} finally {
		lines.close();
		input.destroy();
	}
}
