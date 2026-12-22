import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectSignalR, LIVE_URL } from "../src/signalr.ts";

// A fake WebSocket: tests never touch the network. Messages are synthetic.

const RS = "\u001e";

class FakeSocket {
	static last: FakeSocket;
	url: string;
	sent: unknown[] = [];
	closed = false;
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: unknown }) => void) | null = null;
	onclose: (() => void) | null = null;

	constructor(url: string) {
		this.url = url;
		FakeSocket.last = this;
	}
	send(data: string) {
		expect(data.endsWith(RS)).toBe(true);
		this.sent.push(JSON.parse(data.slice(0, -1)));
	}
	close() {
		this.closed = true;
	}
	/** Sends messages from the server, all in one frame. */
	receive(...messages: object[]) {
		this.onmessage?.({
			data: messages.map((message) => JSON.stringify(message) + RS).join(""),
		});
	}
}

const WebSocket = FakeSocket as unknown as typeof globalThis.WebSocket;

function begin() {
	const feed: unknown[][] = [];
	const closes: (Error | undefined)[] = [];
	const connecting = connectSignalR(
		{
			onFeed: (args) => feed.push(args),
			onClose: (error) => closes.push(error),
		},
		{ WebSocket },
	);
	const socket = FakeSocket.last;
	socket.onopen?.();
	return { connecting, socket, feed, closes };
}

async function connected() {
	const started = begin();
	started.socket.receive({});
	return { ...started, connection: await started.connecting };
}

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

describe("connectSignalR", () => {
	it("does the handshake and resolves when the server accepts it", async () => {
		const { socket } = await connected();
		expect(socket.url).toBe(LIVE_URL);
		expect(socket.sent).toEqual([{ protocol: "json", version: 1 }]);
	});

	it("rejects when the server refuses the handshake", async () => {
		const { connecting, socket } = begin();
		socket.receive({ error: "unsupported" });
		await expect(connecting).rejects.toThrow("handshake failed: unsupported");
		expect(socket.closed).toBe(true);
	});

	it("rejects when the socket closes before the handshake", async () => {
		const { connecting, socket } = begin();
		socket.onclose?.();
		await expect(connecting).rejects.toThrow("connection lost");
	});

	it("subscribes and reads several messages from one frame", async () => {
		const { connection, socket, feed } = await connected();
		const reply = connection.subscribe(["LapCount"]);
		expect(socket.sent[1]).toEqual({
			type: 1,
			invocationId: "1",
			target: "Subscribe",
			arguments: [["LapCount"]],
		});
		socket.receive(
			{
				type: 1,
				target: "feed",
				arguments: ["LapCount", { CurrentLap: 2 }, "t"],
			},
			{ type: 3, invocationId: "1", result: { LapCount: { CurrentLap: 1 } } },
		);
		await expect(reply).resolves.toEqual({ LapCount: { CurrentLap: 1 } });
		expect(feed).toEqual([["LapCount", { CurrentLap: 2 }, "t"]]);
	});

	it("rejects a subscribe the server fails", async () => {
		const { connection, socket } = await connected();
		const reply = connection.subscribe(["LapCount"]);
		socket.receive({ type: 3, invocationId: "1", error: "no such hub method" });
		await expect(reply).rejects.toThrow("no such hub method");
	});

	it("ignores invocations other than feed and messages it doesn't know", async () => {
		const { socket, feed } = await connected();
		socket.receive(
			{ type: 1, target: "other", arguments: [] },
			{ type: 6 },
			{ type: 3, invocationId: "99" },
		);
		expect(feed).toEqual([]);
	});

	it("pings every 15s and closes after 30s without a message", async () => {
		const { socket, closes } = await connected();
		vi.advanceTimersByTime(15_000);
		expect(socket.sent.at(-1)).toEqual({ type: 6 });
		socket.receive({ type: 6 }); // resets the timeout
		vi.advanceTimersByTime(29_000);
		expect(closes).toEqual([]);
		vi.advanceTimersByTime(1000);
		expect(closes).toEqual([new Error("no message from the server for 30s")]);
		expect(socket.closed).toBe(true);
	});

	it("ends on a close message and rejects a pending subscribe", async () => {
		const { connection, socket, closes } = await connected();
		const reply = connection.subscribe(["LapCount"]);
		socket.receive({ type: 7, error: "shutting down" });
		await expect(reply).rejects.toThrow("shutting down");
		expect(closes).toEqual([
			new Error("server closed the connection: shutting down"),
		]);
		await expect(connection.subscribe(["LapCount"])).rejects.toThrow(
			"connection closed",
		);
	});

	it("reports close() once, without an error", async () => {
		const { connection, socket, closes } = await connected();
		connection.close();
		socket.onclose?.();
		expect(socket.closed).toBe(true);
		expect(closes).toEqual([undefined]);
	});

	it("reports invalid JSON as the reason it closed", async () => {
		const { socket, closes } = await connected();
		socket.onmessage?.({ data: `{oops${RS}` });
		expect(closes).toEqual([new Error("the server sent invalid JSON")]);
	});
});
