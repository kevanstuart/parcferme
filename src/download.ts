/// <reference types="node" />
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ArchiveClient } from "./archive.ts";
import { sessionSegments } from "./session-path.ts";
import { topicShapes } from "./topics.ts";

export type DownloadResult = {
	downloaded: string[];
	/** Already in the folder, so not downloaded again. */
	cached: string[];
	/** Not in the archive (practice has no `LapCount`, for example). */
	missing: string[];
};

/**
 * Saves one session's topics from the archive to `<dir>/<year>/<meeting>/<session>/`, ready for
 * `readRecording`. A file that is already there is never downloaded again, and a file is only
 * given its name once it is complete. `topics` defaults to the known topics.
 */
export async function downloadSession(
	archive: ArchiveClient,
	sessionPath: string,
	options: { dir: string; topics?: readonly string[] },
): Promise<DownloadResult> {
	const segments = sessionSegments(sessionPath);
	if (segments === undefined) {
		throw new Error(
			`Invalid session path ${JSON.stringify(sessionPath)}: expected <year>/<meeting>/<session>/.`,
		);
	}
	const folder = resolve(options.dir, ...segments);
	mkdirSync(folder, { recursive: true });
	const result: DownloadResult = { downloaded: [], cached: [], missing: [] };
	for (const topic of options.topics ?? Object.keys(topicShapes)) {
		const file = join(folder, `${topic}.jsonStream`);
		if (existsSync(file)) {
			result.cached.push(topic);
			continue;
		}
		const text = await archive.topic(sessionPath, topic);
		if (text === undefined) {
			result.missing.push(topic);
			continue;
		}
		writeFileSync(`${file}.part`, text);
		renameSync(`${file}.part`, file);
		result.downloaded.push(topic);
	}
	return result;
}
