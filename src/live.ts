import { isJsonObject, type Json } from "./json.ts";
import {
	type ConnectFeed,
	connectSignalR,
	type FeedConnection,
} from "./signalr.ts";
import { applyUpdate, type Drift, type TimingState } from "./state.ts";
import { topicShapes } from "./topics.ts";

/**
 * The live feed (see "Live connection" in CLAUDE.md). Connects, calls `Subscribe`, builds a
 * fresh state from the reply, then merges each `feed` update. If the connection fails or
 * closes it reconnects with backoff (1s doubling to 60s, reset after a good connection) until
 * `stop()` is called. Silence between sessions is normal; the connection's pings detect a dead
 * one.
 */

const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 60_000;
/** Feed updates held while waiting for the `Subscribe` reply. */
const MAX_QUEUED = 10_000;

export type LiveStatus = "connecting" | "live" | "reconnecting" | "stopped";

export type LiveOptions = {
	/** Topics to subscribe to. Defaults to the known topics. */
	topics?: readonly string[];
	/** After each (re)connect, when the `Subscribe` reply has replaced the whole state. */
	onSnapshot?: (state: TimingState) => void;
	/** After each update has been merged, with the update as merged. */
	onUpdate?: (state: TimingState, topic: string, patch: Json) => void;
	/** A field that doesn't match its topic's shape. Each topic, path and kind is reported once. */
	onDrift?: (drift: Drift) => void;
	/** `reconnecting` comes with the reason the connection failed or closed, if known. */
	onStatus?: (status: LiveStatus, error?: Error) => void;
	/** Opens a connection. Defaults to `connectSignalR`; tests pass a fake. */
	connect?: ConnectFeed;
};

export type LiveClient = {
	/** The current state. Replaced, never changed in place. */
	readonly state: TimingState;
	stop(): void;
};

/** Starts connecting straight away. */
export function createLiveClient(options: LiveOptions = {}): LiveClient {
	const topics = new Set(options.topics ?? Object.keys(topicShapes));
	const connect = options.connect ?? ((handlers) => connectSignalR(handlers));
	const reported = new Set<string>();
	let state: TimingState = {};
	let stopped = false;
	/** Increases whenever an attempt ends, so events from an old connection are ignored. */
	let attempt = 0;
	let connection: FeedConnection | undefined;
	let retryTimer: ReturnType<typeof setTimeout> | undefined;
	let retryMs = FIRST_RETRY_MS;

	async function open(): Promise<void> {
		attempt += 1;
		const id = attempt;
		const current = () => id === attempt && !stopped;
		let queue: unknown[][] | undefined = [];
		call(() => options.onStatus?.("connecting"));
		try {
			const opened = await connect({
				onFeed: (args) => {
					if (!current()) {
						return;
					}
					if (queue === undefined) {
						applyFeed(args);
					} else if (queue.length < MAX_QUEUED) {
						queue.push(args);
					}
				},
				onClose: (error) => {
					if (current()) {
						retry(error);
					}
				},
			});
			if (!current()) {
				opened.close();
				return;
			}
			connection = opened;
			const reply = await opened.subscribe([...topics]);
			if (!current()) {
				return;
			}
			applySnapshot(reply);
			for (const args of queue) {
				applyFeed(args);
			}
			queue = undefined;
			retryMs = FIRST_RETRY_MS;
			call(() => options.onStatus?.("live"));
		} catch (error) {
			if (current()) {
				retry(error instanceof Error ? error : new Error(String(error)));
			}
		}
	}

	function retry(error?: Error): void {
		attempt += 1;
		connection?.close();
		connection = undefined;
		call(() => options.onStatus?.("reconnecting", error));
		retryTimer = setTimeout(() => void open(), retryMs);
		retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
	}

	/** The reply holds each topic's full state, so it replaces everything: nothing stale survives. */
	function applySnapshot(reply: unknown): void {
		let next: TimingState = {};
		if (isJsonObject(reply)) {
			for (const [topic, data] of Object.entries(reply)) {
				if (topics.has(topic)) {
					const result = applyUpdate(next, topic, data);
					report(result.drift);
					next = result.state;
				}
			}
		}
		state = next;
		call(() => options.onSnapshot?.(next));
	}

	function applyFeed(args: unknown[]): void {
		const [topic, data] = args;
		if (typeof topic !== "string" || !topics.has(topic) || !isJson(data)) {
			return;
		}
		const result = applyUpdate(state, topic, data);
		report(result.drift);
		const { patch } = result;
		if (patch === undefined) {
			return;
		}
		state = result.state;
		const next = state;
		call(() => options.onUpdate?.(next, topic, patch));
	}

	function report(drift: Drift[]): void {
		for (const item of drift) {
			const key = `${item.topic} ${item.path} ${item.kind}`;
			if (!reported.has(key)) {
				reported.add(key);
				call(() => options.onDrift?.(item));
			}
		}
	}

	void open();

	return {
		get state() {
			return state;
		},
		stop() {
			if (stopped) {
				return;
			}
			stopped = true;
			attempt += 1;
			clearTimeout(retryTimer);
			connection?.close();
			connection = undefined;
			call(() => options.onStatus?.("stopped"));
		},
	};
}

/** A failing callback must not stop the feed, so its error is logged instead. */
function call(callback: () => void): void {
	try {
		callback();
	} catch (error) {
		console.error("parcferme: a live client callback threw", error);
	}
}

/** The connection parsed the data from JSON, so anything but `undefined` (or a function) is JSON. */
function isJson(value: unknown): value is Json {
	return (
		value === null ||
		typeof value === "object" ||
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	);
}
