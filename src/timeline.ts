import type { Json } from "./json.ts";

/** One update from a recording, with its topic. */
export type TimelineEntry = {
	topic: string;
	/** Offset from the start of the recording (not the session start), in milliseconds. */
	offsetMs: number;
	data: Json;
};

type Source = Iterable<TimelineEntry> | AsyncIterable<TimelineEntry>;

/**
 * Merges topic streams, each already in time order, into one time-ordered stream. Only one
 * entry per source is held at a time, so big recordings are fine. On a tie the earlier source
 * wins, so the order is repeatable. Every source is closed if the consumer stops early.
 */
export async function* mergeTimelines(
	sources: readonly Source[],
): AsyncGenerator<TimelineEntry> {
	const iterators = sources.map((source) =>
		Symbol.asyncIterator in source
			? source[Symbol.asyncIterator]()
			: source[Symbol.iterator](),
	);
	try {
		const heads: (TimelineEntry | undefined)[] = [];
		for (const iterator of iterators) {
			heads.push(await next(iterator));
		}
		while (true) {
			let best = -1;
			for (const [index, head] of heads.entries()) {
				const current = heads[best];
				if (
					head !== undefined &&
					(current === undefined || head.offsetMs < current.offsetMs)
				) {
					best = index;
				}
			}
			const entry = heads[best];
			const iterator = iterators[best];
			if (entry === undefined || iterator === undefined) {
				return;
			}
			yield entry;
			heads[best] = await next(iterator);
		}
	} finally {
		await Promise.all(iterators.map((iterator) => iterator.return?.()));
	}
}

async function next(
	iterator: Iterator<TimelineEntry> | AsyncIterator<TimelineEntry>,
): Promise<TimelineEntry | undefined> {
	const result = await iterator.next();
	return result.done ? undefined : result.value;
}
