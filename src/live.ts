import { isJsonObject, type Json, type JsonObject } from "./json.ts";
import { notify, reportOnce } from "./notify.ts";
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
	/**
	 * After each (re)connect, when the `Subscribe` reply has replaced the whole state. `raw` is
	 * the reply as F1 sent it (subscribed topics only), e.g. for a recorder.
	 */
	onSnapshot?: (state: TimingState, raw: JsonObject) => void;
	/** Each feed update as F1 sent it, before it is checked, e.g. for a recorder. */
	onMessage?: (topic: string, data: Json) => void;
	/** After each update has been merged, with the update as merged. */
	onUpdate?: (state: TimingState, topic: string, patch: Json) => void;
	/** A field that doesn't match its topic's shape. Each topic, path and kind is reported once. */
	onDrift?: (drift: Drift) => void;
	/**
	 * `reconnecting` comes with the reason the connection failed or closed, if known, and
	 * `retryMs`, the wait before the next attempt.
	 */
	onStatus?: (status: LiveStatus, error?: Error, retryMs?: number) => void;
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
	const report = reportOnce(options.onDrift);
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
		notify(() => options.onStatus?.("connecting"));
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
			notify(() => options.onStatus?.("live"));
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
		const waitMs = retryMs;
		notify(() => options.onStatus?.("reconnecting", error, waitMs));
		retryTimer = setTimeout(() => void open(), waitMs);
		retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
	}

	/** The reply holds each topic's full state, so it replaces everything: nothing stale survives. */
	function applySnapshot(reply: unknown): void {
		let next: TimingState = {};
		const raw: JsonObject = {};
		if (isJsonObject(reply)) {
			for (const [topic, data] of Object.entries(reply)) {
				if (topics.has(topic)) {
					raw[topic] = data;
					const result = applyUpdate(next, topic, data);
					report(result.drift);
					next = result.state;
				}
			}
		}
		state = next;
		notify(() => options.onSnapshot?.(next, raw));
	}

	function applyFeed(args: unknown[]): void {
		const [topic, data] = args;
		if (typeof topic !== "string" || !topics.has(topic) || !isJson(data)) {
			return;
		}
		notify(() => options.onMessage?.(topic, data));
		const result = applyUpdate(state, topic, data);
		report(result.drift);
		const { patch } = result;
		if (patch === undefined) {
			return;
		}
		state = result.state;
		const next = state;
		notify(() => options.onUpdate?.(next, topic, patch));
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
			notify(() => options.onStatus?.("stopped"));
		},
	};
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
