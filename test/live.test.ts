import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveClient, type LiveOptions } from "../src/live.ts";
import type { ConnectFeed, FeedHandlers } from "../src/signalr.ts";
import type { Drift } from "../src/state.ts";

// A fake connection: tests never touch the network. Data is synthetic, modelled on the feed.

type FakeConnection = {
	handlers: FeedHandlers;
	topics: readonly string[] | undefined;
	closed: boolean;
	reply(result: unknown): void;
	fail(error: Error): void;
};

function fakeFeed(failures = 0) {
	const connections: FakeConnection[] = [];
	const fake = {
		connections,
		attempts: 0,
		/** How many of the next connects fail. */
		failures,
		get last(): FakeConnection {
			const last = connections.at(-1);
			if (last === undefined) {
				throw new Error("no connection yet");
			}
			return last;
		},
	};
	const connect: ConnectFeed = async (handlers) => {
		fake.attempts += 1;
		if (fake.failures > 0) {
			fake.failures -= 1;
			throw new Error("connect failed");
		}
		let reply: (result: unknown) => void = () => {};
		let fail: (error: Error) => void = () => {};
		const result = new Promise<unknown>((resolve, reject) => {
			reply = resolve;
			fail = reject;
		});
		const connection: FakeConnection = {
			handlers,
			topics: undefined,
			closed: false,
			reply,
			fail,
		};
		connections.push(connection);
		return {
			subscribe: (topics) => {
				connection.topics = topics;
				return result;
			},
			close: () => {
				connection.closed = true;
			},
		};
	};
	return { fake, connect };
}

function start(options: LiveOptions = {}, failures = 0) {
	const { fake, connect } = fakeFeed(failures);
	const statuses: string[] = [];
	const client = createLiveClient({
		topics: ["LapCount", "TrackStatus", "Custom"],
		onStatus: (status, error) =>
			statuses.push(error ? `${status}: ${error.message}` : status),
		connect,
		...options,
	});
	return { client, fake, statuses };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

describe("createLiveClient", () => {
	it("subscribes to the known topics by default", async () => {
		const { fake, connect } = fakeFeed();
		createLiveClient({ connect });
		await flush();
		expect(fake.last.topics).toContain("TimingData");
		expect(fake.last.topics).toContain("Heartbeat");
	});

	it("builds the state from the Subscribe reply", async () => {
		const snapshots: unknown[] = [];
		const { client, fake, statuses } = start({
			onSnapshot: (state) => snapshots.push(state),
		});
		await flush();
		expect(fake.last.topics).toEqual(["LapCount", "TrackStatus", "Custom"]);
		fake.last.reply({
			LapCount: { CurrentLap: 1, TotalLaps: 50 },
			Custom: { Anything: [1] },
			NotSubscribed: { A: 1 },
		});
		await flush();
		expect(client.state).toEqual({
			LapCount: { CurrentLap: 1, TotalLaps: 50 },
			Custom: { Anything: [1] },
		});
		expect(snapshots).toEqual([client.state]);
		expect(statuses).toEqual(["connecting", "live"]);
	});

	it("applies updates that arrive before the reply after it", async () => {
		const { client, fake } = start();
		await flush();
		fake.last.handlers.onFeed(["LapCount", { CurrentLap: 2 }, "t"]);
		fake.last.reply({ LapCount: { CurrentLap: 1, TotalLaps: 50 } });
		await flush();
		expect(client.state.LapCount).toEqual({ CurrentLap: 2, TotalLaps: 50 });
	});

	it("merges updates, keeps untouched topics and ignores bad arguments", async () => {
		const updates: unknown[][] = [];
		const { client, fake } = start({
			onUpdate: (state, topic, patch) => updates.push([state, topic, patch]),
		});
		await flush();
		fake.last.reply({
			LapCount: { CurrentLap: 1 },
			TrackStatus: { Status: "1", Message: "AllClear" },
		});
		await flush();
		const before = client.state;

		fake.last.handlers.onFeed(["LapCount", { CurrentLap: 2 }, "t"]);
		fake.last.handlers.onFeed([7, { CurrentLap: 3 }]);
		fake.last.handlers.onFeed(["NotSubscribed", { A: 1 }]);
		fake.last.handlers.onFeed(["LapCount"]);

		expect(client.state).not.toBe(before);
		expect(client.state.LapCount).toEqual({ CurrentLap: 2 });
		expect(client.state.TrackStatus).toBe(before.TrackStatus);
		expect(updates).toEqual([[client.state, "LapCount", { CurrentLap: 2 }]]);
	});

	it("passes the raw reply and raw updates on, before any checks", async () => {
		const raw: unknown[] = [];
		const { fake } = start({
			onSnapshot: (_state, reply) => raw.push(reply),
			onMessage: (topic, data) => raw.push([topic, data]),
		});
		await flush();
		fake.last.reply({ LapCount: { CurrentLap: "1" }, NotSubscribed: {} });
		await flush();
		fake.last.handlers.onFeed(["LapCount", { CurrentLap: "2" }]);
		fake.last.handlers.onFeed(["NotSubscribed", {}]);
		expect(raw).toEqual([
			{ LapCount: { CurrentLap: "1" } },
			["LapCount", { CurrentLap: "2" }],
		]);
	});

	it("reports each drift once and leaves the wrong value out", async () => {
		const drift: Drift[] = [];
		const { client, fake } = start({ onDrift: (item) => drift.push(item) });
		await flush();
		fake.last.reply({ LapCount: { CurrentLap: "1" } });
		await flush();
		fake.last.handlers.onFeed(["LapCount", { CurrentLap: "2" }]);
		expect(client.state.LapCount).toEqual({});
		expect(drift).toEqual([
			{
				topic: "LapCount",
				path: "CurrentLap",
				kind: "type",
				expected: "number",
				got: "string",
			},
		]);
	});

	it("reconnects after a close and replaces the whole state", async () => {
		const { client, fake, statuses } = start();
		await flush();
		const first = fake.last;
		first.reply({ LapCount: { CurrentLap: 50 }, TrackStatus: { Status: "1" } });
		await flush();

		first.handlers.onClose(new Error("connection lost"));
		expect(statuses.at(-1)).toBe("reconnecting: connection lost");
		await vi.advanceTimersByTimeAsync(1000);
		expect(fake.connections).toHaveLength(2);

		first.handlers.onFeed(["LapCount", { CurrentLap: 51 }]); // ignored: an old connection
		fake.last.reply({ TrackStatus: { Status: "2" } });
		await flush();
		expect(client.state).toEqual({ TrackStatus: { Status: "2" } });
		expect(statuses.at(-1)).toBe("live");
	});

	it("backs off from 1s, doubling, and resets after a good connection", async () => {
		const { fake } = start({}, 3);
		await flush();
		expect(fake.attempts).toBe(1);
		for (const [wait, attempts] of [
			[1000, 2],
			[2000, 3],
			[4000, 4],
		] as const) {
			await vi.advanceTimersByTimeAsync(wait - 1);
			expect(fake.attempts).toBe(attempts - 1);
			await vi.advanceTimersByTimeAsync(1);
			expect(fake.attempts).toBe(attempts);
		}
		fake.last.reply({});
		await flush();

		fake.last.handlers.onClose();
		await vi.advanceTimersByTimeAsync(1000);
		expect(fake.attempts).toBe(5);
	});

	it("passes the wait before the next attempt with reconnecting only", async () => {
		const seen: unknown[][] = [];
		const { fake } = start({ onStatus: (...args) => seen.push(args) }, 2);
		await vi.advanceTimersByTimeAsync(1000 + 2000);
		fake.last.reply({});
		await flush();
		fake.last.handlers.onClose();
		const failed = new Error("connect failed");
		expect(seen).toEqual([
			["connecting"],
			["reconnecting", failed, 1000],
			["connecting"],
			["reconnecting", failed, 2000],
			["connecting"],
			["live"],
			["reconnecting", undefined, 1000],
		]);
	});

	it("caps the backoff at 60s", async () => {
		const { fake } = start({}, 10);
		await flush();
		await vi.advanceTimersByTimeAsync(
			1000 + 2000 + 4000 + 8000 + 16000 + 32000,
		);
		expect(fake.attempts).toBe(7);
		await vi.advanceTimersByTimeAsync(59_999);
		expect(fake.attempts).toBe(7);
		await vi.advanceTimersByTimeAsync(1);
		expect(fake.attempts).toBe(8);
	});

	it("retries when Subscribe fails", async () => {
		const { fake, statuses } = start();
		await flush();
		fake.last.fail(new Error("no such hub method"));
		await flush();
		expect(fake.last.closed).toBe(true);
		expect(statuses.at(-1)).toBe("reconnecting: no such hub method");
	});

	it("stops: closes the connection and cancels a pending retry", async () => {
		const { client, fake, statuses } = start();
		await flush();
		fake.last.reply({});
		await flush();
		fake.last.handlers.onClose();
		client.stop();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(fake.attempts).toBe(1);
		expect(statuses.at(-1)).toBe("stopped");

		const other = start();
		await flush();
		other.client.stop();
		expect(other.fake.last.closed).toBe(true);
	});

	it("keeps going when a callback throws", async () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const { client, fake } = start({
			onUpdate: () => {
				throw new Error("bug in the app");
			},
		});
		await flush();
		fake.last.reply({});
		await flush();
		fake.last.handlers.onFeed(["LapCount", { CurrentLap: 1 }]);
		fake.last.handlers.onFeed(["LapCount", { CurrentLap: 2 }]);
		expect(client.state.LapCount).toEqual({ CurrentLap: 2 });
		expect(error).toHaveBeenCalledTimes(2);
		error.mockRestore();
	});
});
