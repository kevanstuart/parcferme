import { describe, expect, it } from "vitest";
import { mergeTimelines, type TimelineEntry } from "../src/timeline.ts";

// Synthetic entries modelled on the feed. Not real F1 data.

const entry = (topic: string, offsetMs: number): TimelineEntry => ({
	topic,
	offsetMs,
	data: {},
});

async function collect(source: AsyncIterable<TimelineEntry>) {
	const out: string[] = [];
	for await (const { topic, offsetMs } of source) {
		out.push(`${topic}@${offsetMs}`);
	}
	return out;
}

describe("mergeTimelines", () => {
	it("merges sorted sources into time order, earlier source first on a tie", async () => {
		async function* lap() {
			yield entry("LapCount", 100);
			yield entry("LapCount", 300);
		}
		const merged = mergeTimelines([
			[entry("Heartbeat", 0), entry("Heartbeat", 300)],
			lap(),
			[],
		]);
		expect(await collect(merged)).toEqual([
			"Heartbeat@0",
			"LapCount@100",
			"Heartbeat@300",
			"LapCount@300",
		]);
	});

	it("closes every source when the consumer stops early", async () => {
		const closed: string[] = [];
		async function* source(topic: string) {
			try {
				yield entry(topic, 0);
				yield entry(topic, 1);
			} finally {
				closed.push(topic);
			}
		}
		for await (const _ of mergeTimelines([source("A"), source("B")])) {
			break;
		}
		expect(closed.sort()).toEqual(["A", "B"]);
	});
});
