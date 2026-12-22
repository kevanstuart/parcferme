/**
 * `node scripts/connection-test.ts`: a one-off check of how the live feed can be reached, before
 * the live client is built. It makes three short connections, one after the other, and never
 * retries or polls:
 *
 * 1. negotiate, then the WebSocket (the normal SignalR Core route);
 * 2. the WebSocket without negotiate (simpler, and what a browser would need, because the
 *    negotiate request is subject to CORS);
 * 3. like 1 and 2, but with a web page's `Origin` header, to see what a browser would get.
 *
 * Each route does the SignalR handshake, calls `Subscribe` with two topics and closes. It prints
 * only whether each step worked, the topic names in the reply and errors; never feed values.
 * No login and no token.
 */

const HTTP_URL = "https://livetiming.formula1.com/signalrcore";
const WS_URL = "wss://livetiming.formula1.com/signalrcore";
const TOPICS = ["Heartbeat", "SessionInfo"];
const BROWSER_ORIGIN = "https://example.com";
const TIMEOUT_MS = 10_000;
/** SignalR's JSON protocol ends every message with this character. */
const RECORD_SEPARATOR = "\u001e";

type Negotiated = {
	connectionToken: string | undefined;
	transports: string[];
	cookie: string | undefined;
	allowOrigin: string | null;
};

async function negotiate(origin?: string): Promise<Negotiated> {
	const response = await fetch(`${HTTP_URL}/negotiate?negotiateVersion=1`, {
		method: "POST",
		headers: origin === undefined ? {} : { Origin: origin },
		redirect: "manual",
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
	const body: unknown = await response.json();
	const record = isRecord(body) ? body : {};
	const transports = Array.isArray(record.availableTransports)
		? record.availableTransports.map((t) =>
				isRecord(t) ? String(t.transport) : "?",
			)
		: [];
	const cookies = response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");
	return {
		connectionToken:
			typeof record.connectionToken === "string"
				? record.connectionToken
				: undefined,
		transports,
		cookie: cookies === "" ? undefined : cookies,
		allowOrigin: response.headers.get("access-control-allow-origin"),
	};
}

/** Opens the WebSocket, does the handshake, subscribes and resolves with the reply's topics. */
function subscribe(
	url: string,
	headers: Record<string, string>,
): Promise<string[]> {
	return new Promise((resolve, reject) => {
		// Node's WebSocket (undici) accepts extra headers in an options object; the DOM type
		// only knows protocols, hence the cast. Script only.
		const socket = new WebSocket(url, { headers } as unknown as string[]);
		let step = "open";
		let buffer = "";
		const finish = (settle: () => void) => {
			clearTimeout(timer);
			settle();
			socket.close();
		};
		const fail = (reason: string) =>
			finish(() => reject(new Error(`${step}: ${reason}`)));
		const timer = setTimeout(() => fail("timed out"), TIMEOUT_MS);

		socket.onopen = () => {
			step = "handshake";
			socket.send(
				`${JSON.stringify({ protocol: "json", version: 1 })}${RECORD_SEPARATOR}`,
			);
		};
		socket.onerror = (event) =>
			fail(
				`socket error${"message" in event ? ` (${String(event.message)})` : ""}`,
			);
		socket.onclose = (event) => fail(`closed (${event.code} ${event.reason})`);
		socket.onmessage = (event) => {
			buffer += String(event.data);
			const frames = buffer.split(RECORD_SEPARATOR);
			buffer = frames.pop() ?? "";
			for (const frame of frames) {
				const message: unknown = JSON.parse(frame);
				if (!isRecord(message)) {
					continue;
				}
				if (step === "handshake") {
					if (message.error !== undefined) {
						fail(String(message.error));
						return;
					}
					step = "subscribe";
					const invocation = {
						type: 1,
						invocationId: "0",
						target: "Subscribe",
						arguments: [TOPICS],
					};
					socket.send(`${JSON.stringify(invocation)}${RECORD_SEPARATOR}`);
				} else if (message.type === 3 && message.invocationId === "0") {
					if (message.error !== undefined) {
						fail(String(message.error));
					} else {
						const result = isRecord(message.result) ? message.result : {};
						finish(() => resolve(Object.keys(result)));
					}
				} else if (message.type === 7) {
					fail(`server closed: ${String(message.error ?? "no reason")}`);
				}
			}
		};
	});
}

async function route(name: string, run: () => Promise<string>): Promise<void> {
	try {
		console.log(`✓ ${name}: ${await run()}`);
	} catch (error) {
		console.log(
			`✗ ${name}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(n: Negotiated): string {
	return `transports ${n.transports.join(", ") || "none"}, cookie ${n.cookie === undefined ? "none" : "set"}, CORS allow-origin ${n.allowOrigin ?? "none"}`;
}

await route("1. negotiate + WebSocket", async () => {
	const negotiated = await negotiate();
	const id = negotiated.connectionToken;
	if (id === undefined) {
		throw new Error(
			`negotiate gave no connectionToken (${describe(negotiated)})`,
		);
	}
	const headers: Record<string, string> =
		negotiated.cookie === undefined ? {} : { Cookie: negotiated.cookie };
	const topics = await subscribe(
		`${WS_URL}?id=${encodeURIComponent(id)}`,
		headers,
	);
	return `negotiate ok (${describe(negotiated)}); subscribed, reply topics: ${topics.join(", ")}`;
});

await route("2. WebSocket without negotiate", async () => {
	const topics = await subscribe(WS_URL, {});
	return `subscribed, reply topics: ${topics.join(", ")}`;
});

await route(`3. as a web page (Origin: ${BROWSER_ORIGIN})`, async () => {
	const negotiated = await negotiate(BROWSER_ORIGIN).then(
		(n) => `negotiate ok (${describe(n)})`,
		(error: unknown) => `negotiate failed (${String(error)})`,
	);
	const topics = await subscribe(WS_URL, { Origin: BROWSER_ORIGIN });
	return `${negotiated}; WebSocket without negotiate subscribed, reply topics: ${topics.join(", ")}`;
});
