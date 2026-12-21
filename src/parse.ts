/**
 * Parsers for the feed's raw strings. The state keeps values exactly as the feed sent them;
 * call these when you need numbers. Each returns `undefined` for anything it can't parse,
 * including `undefined` and `""`, and never throws.
 */

const LAP_TIME = /^(?:(\d+):)?(\d{1,2})\.(\d{3})$/;
const DURATION = /^(\d{2}):(\d{2}):(\d{2})$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d+))?Z$/;
const LAPS_BEHIND = /^\+?(\d+) ?L(?:APS?)?$/;
const LEADER = /^LAP (\d+)$/;
const POSITION = /^[1-9]\d*$/;
const HEX_COLOUR = /^#?([0-9A-Fa-f]{6})$/;

/** A lap or sector time to milliseconds: `"1:31.285"` → 91285, `"30.100"` → 30100. */
export function parseLapTime(text: string | undefined): number | undefined {
	const match = text === undefined ? null : LAP_TIME.exec(text);
	if (match === null) {
		return undefined;
	}
	const minutes = Number(match[1] ?? 0);
	const seconds = Number(match[2]);
	if (match[1] !== undefined && seconds >= 60) {
		return undefined;
	}
	return (minutes * 60 + seconds) * 1000 + Number(match[3]);
}

/** A gap or interval, e.g. `TimingData.Lines[n].GapToLeader`. */
export type Gap =
	/** `"+0.412"`: a time gap. */
	| { kind: "time"; ms: number }
	/** `"1L"`: laps behind. */
	| { kind: "laps"; laps: number }
	/** `"LAP 23"`: the leader, on that lap. */
	| { kind: "leader"; lap: number };

/** A gap or interval: `"+0.412"`, `"1L"` or `"LAP 23"`. Empty (`""`) gives `undefined`. */
export function parseGap(text: string | undefined): Gap | undefined {
	if (text === undefined) {
		return undefined;
	}
	const leader = LEADER.exec(text);
	if (leader !== null) {
		return { kind: "leader", lap: Number(leader[1]) };
	}
	const laps = LAPS_BEHIND.exec(text);
	if (laps !== null) {
		return { kind: "laps", laps: Number(laps[1]) };
	}
	const ms = parseLapTime(text.startsWith("+") ? text.slice(1) : text);
	return ms === undefined ? undefined : { kind: "time", ms };
}

/** A position to a number: `"3"` → 3. */
export function parsePosition(text: string | undefined): number | undefined {
	return text !== undefined && POSITION.test(text) ? Number(text) : undefined;
}

/** A clock duration to milliseconds: `"00:15:00"` → 900000 (`ExtrapolatedClock.Remaining`). */
export function parseDuration(text: string | undefined): number | undefined {
	const match = text === undefined ? null : DURATION.exec(text);
	if (match === null) {
		return undefined;
	}
	const [hours = 0, minutes = 0, seconds = 0] = match.slice(1).map(Number);
	return minutes >= 60 || seconds >= 60
		? undefined
		: ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

/**
 * A feed timestamp to epoch milliseconds. The feed sends up to 7 fractional digits
 * (`"2026-01-01T12:00:00.1234567Z"`), so the fraction is cut to milliseconds first.
 */
export function parseUtc(text: string | undefined): number | undefined {
	const match = text === undefined ? null : UTC.exec(text);
	if (text === undefined || match === null) {
		return undefined;
	}
	const fraction = `${match[1] ?? ""}000`.slice(0, 3);
	const ms = Date.parse(text.replace(/(\.\d+)?Z$/, `.${fraction}Z`));
	return Number.isNaN(ms) ? undefined : ms;
}

/** A team colour as CSS: `"3671C6"` → `"#3671C6"` (`DriverList[n].TeamColour`). */
export function teamColour(text: string | undefined): string | undefined {
	const match = text === undefined ? null : HEX_COLOUR.exec(text);
	return match === null ? undefined : `#${match[1]}`;
}
