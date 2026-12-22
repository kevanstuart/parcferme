import type { Drift } from "./state.ts";

/** Calls an app's callback. A failing callback must not stop the feed, so its error is logged. */
export function notify(callback: () => void): void {
	try {
		callback();
	} catch (error) {
		console.error("parcferme: a callback threw", error);
	}
}

/** Passes each topic, path and kind of drift to `onDrift` once. */
export function reportOnce(
	onDrift: ((drift: Drift) => void) | undefined,
): (drift: Drift[]) => void {
	const reported = new Set<string>();
	return (drift) => {
		for (const item of drift) {
			const key = `${item.topic} ${item.path} ${item.kind}`;
			if (!reported.has(key)) {
				reported.add(key);
				notify(() => onDrift?.(item));
			}
		}
	};
}
