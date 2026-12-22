import { isJsonObject } from "./json.ts";

/**
 * A small SignalR Core client (JSON protocol) for the live feed, over the built-in
 * `WebSocket` only. A plain WebSocket to the hub works without negotiate, cookies or a login
 * (checked in Node and browsers, see "Live connection" in CLAUDE.md), so that is all this does.
 */

export const LIVE_URL = "wss://livetiming.formula1.com/signalrcore";

/** Ends every SignalR message. One WebSocket frame can hold several messages. */
const SEPARATOR = "\u001e";
/** SignalR's defaults: ping every 15s, give up after 30s without a message. */
const PING_MS = 15_000;
const TIMEOUT_MS = 30_000;

/** An open connection to the hub. The live client only needs this, so tests can fake it. */
export type FeedConnection = {
	/** Calls the hub's `Subscribe`; resolves with each topic's full state. */
	subscribe(topics: readonly string[]): Promise<unknown>;
	close(): void;
};

export type FeedHandlers = {
	/** The raw arguments of each `feed` invocation: (topic, data, timestamp). Untrusted. */
	onFeed(args: unknown[]): void;
	/** Called once when an open connection ends, including after `close()`. */
	onClose(error?: Error): void;
};

/** Opens a connection; resolves once the handshake is done. */
export type ConnectFeed = (handlers: FeedHandlers) => Promise<FeedConnection>;

type Call = { resolve(result: unknown): void; reject(error: Error): void };

export function connectSignalR(
	handlers: FeedHandlers,
	{
		url = LIVE_URL,
		WebSocket = globalThis.WebSocket,
	}: { url?: string; WebSocket?: typeof globalThis.WebSocket } = {},
): Promise<FeedConnection> {
	return new Promise((resolve, reject) => {
		const socket = new WebSocket(url);
		const calls = new Map<string, Call>();
		let nextId = 1;
		let open = false;
		let ended = false;
		let ping: ReturnType<typeof setInterval> | undefined;
		let timeout: ReturnType<typeof setTimeout> | undefined;

		const connection: FeedConnection = {
			subscribe: (topics) =>
				new Promise((resolve, reject) => {
					if (ended) {
						reject(new Error("connection closed"));
						return;
					}
					const invocationId = String(nextId++);
					calls.set(invocationId, { resolve, reject });
					send({
						type: 1,
						invocationId,
						target: "Subscribe",
						arguments: [topics],
					});
				}),
			close: () => end(),
		};

		function send(message: object): void {
			socket.send(JSON.stringify(message) + SEPARATOR);
		}

		function resetTimeout(): void {
			clearTimeout(timeout);
			timeout = setTimeout(
				() => end(new Error("no message from the server for 30s")),
				TIMEOUT_MS,
			);
		}

		function end(error?: Error): void {
			if (ended) {
				return;
			}
			ended = true;
			clearInterval(ping);
			clearTimeout(timeout);
			socket.close();
			for (const call of calls.values()) {
				call.reject(error ?? new Error("connection closed"));
			}
			calls.clear();
			if (open) {
				handlers.onClose(error);
			} else {
				reject(error ?? new Error("connection closed"));
			}
		}

		function handle(message: unknown): void {
			if (!isJsonObject(message)) {
				return;
			}
			if (!open) {
				// The handshake reply: `{}`, or `{"error": "..."}`.
				if (typeof message.error === "string") {
					end(new Error(`handshake failed: ${message.error}`));
					return;
				}
				open = true;
				resolve(connection);
				return;
			}
			if (message.type === 1) {
				if (message.target === "feed" && Array.isArray(message.arguments)) {
					handlers.onFeed(message.arguments);
				}
			} else if (message.type === 3) {
				const id = message.invocationId;
				const call = typeof id === "string" ? calls.get(id) : undefined;
				if (call === undefined || typeof id !== "string") {
					return;
				}
				calls.delete(id);
				if (typeof message.error === "string") {
					call.reject(new Error(message.error));
				} else {
					call.resolve(message.result);
				}
			} else if (message.type === 7) {
				end(
					typeof message.error === "string"
						? new Error(`server closed the connection: ${message.error}`)
						: undefined,
				);
			}
		}

		socket.onopen = () => {
			socket.send(JSON.stringify({ protocol: "json", version: 1 }) + SEPARATOR);
			ping = setInterval(() => send({ type: 6 }), PING_MS);
			resetTimeout();
		};
		socket.onmessage = (event) => {
			if (typeof event.data !== "string") {
				return;
			}
			resetTimeout();
			for (const text of event.data.split(SEPARATOR)) {
				if (ended) {
					return;
				}
				if (text === "") {
					continue;
				}
				let message: unknown;
				try {
					message = JSON.parse(text);
				} catch {
					end(new Error("the server sent invalid JSON"));
					return;
				}
				handle(message);
			}
		};
		// An error event is always followed by a close event, which ends the connection.
		socket.onclose = () => end(new Error("connection lost"));
	});
}
