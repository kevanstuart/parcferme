import type { Json } from "./json.ts";

/**
 * The archive's `{Topic}.jsonStream` format: one update per line, `HH:MM:SS.mmm{json}`. The time
 * is an offset from the start of the recording, not the session start. Files can start with a
 * UTF-8 BOM and may use CRLF line endings. Recordings use the same format.
 */

export type JsonStreamEntry = {
	/** Offset from the start of the recording, in milliseconds. */
	offsetMs: number;
	data: Json;
};

export type JsonStreamError = {
	/** 1-based line number. */
	line: number;
	reason: string;
};

const TIMESTAMP = /^(\d{2}):(\d{2}):(\d{2})\.(\d{3})/;
const BOM = "﻿";

/** Parses one line. Never throws: a bad line comes back as `{ ok: false, reason }`. */
export function parseJsonStreamLine(
	line: string,
): { ok: true; entry: JsonStreamEntry } | { ok: false; reason: string } {
	const match = TIMESTAMP.exec(line);
	if (match === null) {
		return { ok: false, reason: "No HH:MM:SS.mmm timestamp at the start." };
	}
	const [hours = 0, minutes = 0, seconds = 0, millis = 0] = match
		.slice(1)
		.map(Number);
	if (minutes >= 60 || seconds >= 60) {
		return { ok: false, reason: `Timestamp ${match[0]} is out of range.` };
	}

	let data: Json;
	try {
		// JSON.parse only produces JSON values, so this narrowing is safe.
		data = JSON.parse(line.slice(match[0].length)) as Json;
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		return { ok: false, reason: `Invalid JSON: ${detail}` };
	}

	const offsetMs = ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
	return { ok: true, entry: { offsetMs, data } };
}

/** Parses a whole file. Good lines are kept, bad lines reported, blank lines skipped. */
export function parseJsonStream(text: string): {
	entries: JsonStreamEntry[];
	errors: JsonStreamError[];
} {
	const body = text.startsWith(BOM) ? text.slice(BOM.length) : text;
	const entries: JsonStreamEntry[] = [];
	const errors: JsonStreamError[] = [];

	body.split(/\r?\n/).forEach((raw, index) => {
		const line = raw.trim();
		if (line === "") {
			return;
		}
		const result = parseJsonStreamLine(line);
		if (result.ok) {
			entries.push(result.entry);
		} else {
			errors.push({ line: index + 1, reason: result.reason });
		}
	});

	return { entries, errors };
}

/** Formats one line, without the newline. Negative offsets are clamped to zero. */
export function formatJsonStreamLine(offsetMs: number, data: Json): string {
	const total = Math.max(0, Math.floor(offsetMs));
	const pad = (value: number, width = 2) => String(value).padStart(width, "0");
	const hours = pad(Math.floor(total / 3_600_000));
	const minutes = pad(Math.floor(total / 60_000) % 60);
	const seconds = pad(Math.floor(total / 1000) % 60);
	return `${hours}:${minutes}:${seconds}.${pad(total % 1000, 3)}${JSON.stringify(data)}`;
}
