import type { Json } from "./json.ts";
import { notify, reportOnce } from "./notify.ts";
import { applyUpdate, type Drift, type TimingState } from "./state.ts";
import type { TimelineEntry } from "./timeline.ts";

/**
 * Plays a recording back through the same checks and merge as the live feed, with the same
 * callbacks, so an app can switch between live and replay. Everything before `fromMs` is
 * applied straight away; the rest is played at `speed`, timed against the wall clock so waits
 * don't add up.
 */

/** Where a replay gets the time from. Tests can pass a fake so they never wait. */
export type ReplayClock = {
	now(): number;
	sleep(ms: number): Promise<void>;
};

export type ReplayOptions = {
	/** 1 is real time, 10 is ten times faster. Defaults to 1. */
	speed?: number;
	/**
	 * Where to start, as an offset from the start of the recording. Defaults to 0. `"first"`
	 * starts at the first entry, so a file that begins at 01:38:45 doesn't sit idle until then.
	 */
	fromMs?: number | "first";
	/** Defaults to the real clock (`Date.now()` and a timer). */
	clock?: ReplayClock;
	/** Once, when everything before `fromMs` has been applied. */
	onSnapshot?: (state: TimingState) => void;
	/** After each update has been merged, with the update as merged and its offset. */
	onUpdate?: (
		state: TimingState,
		topic: string,
		patch: Json,
		offsetMs: number,
	) => void;
	/** A field that doesn't match its topic's shape. Each topic, path and kind is reported once. */
	onDrift?: (drift: Drift) => void;
};

export type Replay = {
	/** The current state. Replaced, never changed in place. */
	readonly state: TimingState;
	stop(): void;
	/** Resolves when the recording ends or `stop()` is called; rejects if reading it fails. */
	readonly done: Promise<void>;
};

/** Starts playing straight away. The timeline must be in time order (see `mergeTimelines`). */
export function createReplay(
	timeline: Iterable<TimelineEntry> | AsyncIterable<TimelineEntry>,
	options: ReplayOptions = {},
): Replay {
	const speed = options.speed ?? 1;
	const { clock } = options;
	const now = () => (clock ? clock.now() : Date.now());
	/** Set by the first entry when `fromMs` is `"first"`. */
	let fromMs = options.fromMs === "first" ? undefined : (options.fromMs ?? 0);
	const report = reportOnce(options.onDrift);
	let state: TimingState = {};
	let stopped = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let wake: (() => void) | undefined;

	/** Ends early when `stop()` is called, whichever clock is used. */
	function wait(ms: number): Promise<void> {
		return new Promise((resolve, reject) => {
			wake = resolve;
			if (clock) {
				clock.sleep(ms).then(() => resolve(), reject);
			} else {
				timer = setTimeout(resolve, ms);
			}
		});
	}

	function apply({ topic, data }: TimelineEntry): Json | undefined {
		const result = applyUpdate(state, topic, data);
		report(result.drift);
		state = result.state;
		return result.patch;
	}

	function snapshot(): void {
		const current = state;
		notify(() => options.onSnapshot?.(current));
	}

	async function run(): Promise<void> {
		let startedAt: number | undefined;
		for await (const entry of timeline) {
			if (stopped) {
				return;
			}
			fromMs ??= entry.offsetMs;
			if (entry.offsetMs < fromMs) {
				apply(entry);
				continue;
			}
			if (startedAt === undefined) {
				startedAt = now();
				snapshot();
			}
			const delay = startedAt + (entry.offsetMs - fromMs) / speed - now();
			if (delay > 0) {
				await wait(delay);
				if (stopped) {
					return;
				}
			}
			const patch = apply(entry);
			if (patch !== undefined) {
				const current = state;
				notify(() =>
					options.onUpdate?.(current, entry.topic, patch, entry.offsetMs),
				);
			}
		}
		if (startedAt === undefined && !stopped) {
			snapshot();
		}
	}

	const done = run();

	return {
		get state() {
			return state;
		},
		stop() {
			stopped = true;
			clearTimeout(timer);
			wake?.();
		},
		done,
	};
}
