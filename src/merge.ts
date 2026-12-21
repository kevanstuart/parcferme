import { isJsonObject, type Json, type JsonObject } from "./json.ts";
import { childShape, type Shape } from "./shape.ts";

/**
 * Merges partial feed updates into the state (see "Payload quirks" in CLAUDE.md):
 *
 * - Object into object: merged key by key. A missing key is unchanged; `null` sets `null`.
 * - Index-keyed object (`{"0": ..., "3": ...}`) into an array: merged into those indexes.
 *   Writing past the end fills the gap with `null`, so an index always means the same slot.
 * - Anything else (array, string, number, boolean, null) replaces the old value.
 * - With a shape, an index-keyed object where the shape has a `list` always becomes an array,
 *   even when there is nothing to merge into yet.
 * - `_kf: true` at the top of a topic's update is a keyframe: it replaces the topic. The
 *   marker is dropped at any depth.
 * - `_deleted` lists keys to remove before the rest of the update is applied.
 *
 * Immutable: the inputs are never changed, and branches an update doesn't touch keep their
 * identity, so UIs can compare references to see what changed. Nothing from the update is
 * shared with the result. Feed data is untrusted: prototype keys are skipped, array indexes are
 * capped and malformed markers are ignored. Nothing throws.
 */

/** Each topic's merged state, keyed by topic name. */
export type FeedState = Readonly<Record<string, Json>>;

const KEYFRAME = "_kf";
const DELETED = "_deleted";
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const INDEX_KEY = /^(0|[1-9]\d*)$/;
/** Feed arrays stay in the hundreds. Anything higher is bad data. */
const MAX_ARRAY_INDEX = 10_000;

/**
 * Applies one topic's update and returns the new state. A keyframe replaces the topic. Pass the
 * topic's shape so lists stay arrays.
 */
export function mergeTopic(
	state: FeedState,
	topic: string,
	data: Json,
	shape?: Shape,
): FeedState {
	if (UNSAFE_KEYS.has(topic)) {
		return state;
	}
	const base = isKeyframe(data) ? undefined : ownValue(state, topic);
	return { ...state, [topic]: mergePatch(base, data, shape) };
}

/** True if a topic update is a keyframe (`_kf: true`): the topic's full state. */
export function isKeyframe(data: Json): boolean {
	return isJsonObject(data) && data[KEYFRAME] === true;
}

/** Merges `patch` into `base` and returns the result, without changing either. */
export function mergePatch(
	base: Json | undefined,
	patch: Json,
	shape?: Shape,
): Json {
	if (Array.isArray(patch)) {
		return patch.map((item) =>
			mergePatch(undefined, item, childShape(shape, "0")),
		);
	}
	if (!isJsonObject(patch)) {
		return patch;
	}
	if (Array.isArray(base) || shape?.kind === "list") {
		return mergeIntoArray(Array.isArray(base) ? base : [], patch, shape);
	}
	return mergeIntoObject(isJsonObject(base) ? base : {}, patch, shape);
}

function mergeIntoObject(
	base: JsonObject,
	patch: JsonObject,
	shape: Shape | undefined,
): JsonObject {
	const result: JsonObject = { ...base };
	for (const key of deletedKeys(patch[DELETED])) {
		delete result[key];
	}
	for (const [key, value] of Object.entries(patch)) {
		if (key === KEYFRAME || key === DELETED || UNSAFE_KEYS.has(key)) {
			continue;
		}
		result[key] = mergePatch(
			ownValue(result, key),
			value,
			childShape(shape, key),
		);
	}
	return result;
}

function mergeIntoArray(
	base: readonly Json[],
	patch: JsonObject,
	shape: Shape | undefined,
): Json[] {
	const result = base.slice();
	for (const [key, value] of Object.entries(patch)) {
		const index = INDEX_KEY.test(key) ? Number(key) : -1;
		if (index < 0 || index > MAX_ARRAY_INDEX) {
			continue;
		}
		while (result.length < index) {
			result.push(null);
		}
		result[index] = mergePatch(result[index], value, childShape(shape, key));
	}
	return result;
}

/** The keys listed in `_deleted`, or none unless it is an array of strings or numbers. */
function deletedKeys(deleted: Json | undefined): string[] {
	if (
		!Array.isArray(deleted) ||
		!deleted.every((key) => typeof key === "string" || typeof key === "number")
	) {
		return [];
	}
	return deleted.map(String).filter((key) => !UNSAFE_KEYS.has(key));
}

/** Reads only the object's own key, so names like `toString` never pick up inherited values. */
function ownValue(
	object: Readonly<Record<string, Json>>,
	key: string,
): Json | undefined {
	return Object.hasOwn(object, key) ? object[key] : undefined;
}
