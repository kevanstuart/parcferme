import { isJsonObject, type Json } from "../src/json.ts";
import { parseJsonStream } from "../src/json-stream.ts";
import type { Shape } from "../src/shape.ts";
import { applyUpdate, type TimingState } from "../src/state.ts";
import { isTopic, type Topic, topicShapes } from "../src/topics.ts";

/**
 * The drift report behind `pnpm drift`: replays local `.jsonStream` recordings through the
 * shape checks and lists new fields, type changes and fields that never appeared. It only ever
 * names topics, paths and types, never values, so the report contains no feed data. No file
 * system access here, so it can be tested; drift.ts reads the files.
 */

export type StreamFile = {
	/** The session folder, used to count sessions. */
	session: string;
	topic: string;
	text: string;
};

type Finding = {
	topic: string;
	path: string;
	/** For type changes: "expected string, got number". For new fields: the type. */
	detail: string;
	times: number;
	sessions: Set<string>;
};

export type DriftSummary = {
	sessions: Set<string>;
	files: number;
	updates: number;
	badLines: number;
	typeChanges: Map<string, Finding>;
	newFields: Map<string, Finding>;
	/** `topic path` of every shape field seen with a value. */
	seen: Set<string>;
	checkedTopics: Set<Topic>;
	uncheckedTopics: Set<string>;
};

export function analyse(files: readonly StreamFile[]): DriftSummary {
	const summary: DriftSummary = {
		sessions: new Set(),
		files: 0,
		updates: 0,
		badLines: 0,
		typeChanges: new Map(),
		newFields: new Map(),
		seen: new Set(),
		checkedTopics: new Set(),
		uncheckedTopics: new Set(),
	};

	for (const file of files) {
		summary.files++;
		summary.sessions.add(file.session);
		if (!isTopic(file.topic)) {
			summary.uncheckedTopics.add(file.topic);
			continue;
		}
		summary.checkedTopics.add(file.topic);
		const shape = topicShapes[file.topic];
		const { entries, errors } = parseJsonStream(file.text);
		summary.badLines += errors.length;

		let state: TimingState = {};
		for (const { data } of entries) {
			summary.updates++;
			const result = applyUpdate(state, file.topic, data);
			state = result.state;
			for (const drift of result.drift) {
				const isNew = drift.kind === "new";
				const detail = isNew
					? drift.got
					: `expected ${drift.expected}, got ${drift.got}`;
				count(
					isNew ? summary.newFields : summary.typeChanges,
					file,
					drift.path,
					detail,
				);
			}
			if (result.patch !== undefined) {
				collectSeen(shape, result.patch, "", file.topic, summary.seen);
			}
		}
	}
	return summary;
}

/** The report as text, for the terminal. */
export function formatSummary(summary: DriftSummary): string {
	const lines = [
		`Checked ${summary.files} files from ${summary.sessions.size} sessions: ${summary.updates} updates, ${summary.badLines} bad lines.`,
	];

	const section = (title: string, findings: Map<string, Finding>) => {
		lines.push("", `${title}: ${findings.size}`);
		for (const f of [...findings.values()].sort(byTopicAndPath)) {
			lines.push(
				`  ${f.topic} ${f.path}: ${f.detail} (${f.times} times, ${f.sessions.size} sessions)`,
			);
		}
	};
	section("Type changes (values dropped, fix the shape)", summary.typeChanges);
	section("New fields (kept, add to the shape if useful)", summary.newFields);

	const neverSeen = [...summary.checkedTopics].flatMap((topic) =>
		leafPaths(topicShapes[topic], "")
			.filter((path) => !summary.seen.has(`${topic} ${path}`))
			.map((path) => `  ${topic} ${path}`),
	);
	lines.push(
		"",
		`In the shapes but never seen: ${neverSeen.length}`,
		...neverSeen,
	);

	const unchecked = [...summary.uncheckedTopics].sort();
	lines.push(
		"",
		`Topics without a shape (not checked): ${unchecked.join(", ") || "none"}`,
	);
	return lines.join("\n");
}

function count(
	findings: Map<string, Finding>,
	file: StreamFile,
	path: string,
	detail: string,
) {
	const key = `${file.topic} ${path} ${detail}`;
	const finding = findings.get(key) ?? {
		topic: file.topic,
		path,
		detail,
		times: 0,
		sessions: new Set<string>(),
	};
	finding.times++;
	finding.sessions.add(file.session);
	findings.set(key, finding);
}

function byTopicAndPath(a: Finding, b: Finding): number {
	return a.topic.localeCompare(b.topic) || a.path.localeCompare(b.path);
}

/** Paths of the shape's primitive fields, in the same format as drift paths. */
export function leafPaths(shape: Shape, path: string): string[] {
	switch (shape.kind) {
		case "object":
			return Object.entries(shape.fields).flatMap(([key, field]) =>
				leafPaths(field, join(path, key)),
			);
		case "record":
			return leafPaths(shape.item, join(path, "*"));
		case "list":
			return leafPaths(shape.item, `${path}[]`);
		default:
			return [path];
	}
}

/** Adds the path of every primitive shape field that has a value in `value`. */
function collectSeen(
	shape: Shape,
	value: Json,
	path: string,
	topic: string,
	seen: Set<string>,
) {
	if (
		shape.kind !== "object" &&
		shape.kind !== "record" &&
		shape.kind !== "list"
	) {
		seen.add(`${topic} ${path}`);
		return;
	}
	if (!isJsonObject(value) && !Array.isArray(value)) {
		return;
	}
	for (const [key, child] of Object.entries(value)) {
		if (key === "_kf" || key === "_deleted" || child === null) {
			continue;
		}
		if (shape.kind === "object") {
			const field = Object.hasOwn(shape.fields, key)
				? shape.fields[key]
				: undefined;
			if (field !== undefined) {
				collectSeen(field, child, join(path, key), topic, seen);
			}
		} else {
			const childPath = shape.kind === "record" ? join(path, "*") : `${path}[]`;
			collectSeen(shape.item, child, childPath, topic, seen);
		}
	}
}

function join(path: string, key: string): string {
	return path === "" ? key : `${path}.${key}`;
}
