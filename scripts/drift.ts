import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { analyse, formatSummary, type StreamFile } from "./drift-report.ts";

/**
 * `pnpm drift <folder>`: checks every `.jsonStream` file under a folder (one session, or a
 * whole tree of recordings) against the topic shapes and prints the report. Local only: it
 * reads your recordings, prints topics, paths and types (never values) and writes nothing.
 */

const folder = process.argv[2];
if (folder === undefined) {
	console.error("Usage: pnpm drift <folder with .jsonStream files>");
	process.exit(1);
}

const files: StreamFile[] = readdirSync(folder, {
	recursive: true,
	encoding: "utf8",
})
	.filter((path) => path.endsWith(".jsonStream"))
	.sort()
	.map((path) => ({
		session: dirname(path),
		topic: basename(path, ".jsonStream"),
		text: readFileSync(join(folder, path), "utf8"),
	}));

if (files.length === 0) {
	console.error(`No .jsonStream files under ${folder}.`);
	process.exit(1);
}
console.log(formatSummary(analyse(files)));
