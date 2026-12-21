import type { Json } from "./json.ts";
import { type FeedState, mergeTopic } from "./merge.ts";
import { checkPatch, type ShapeIssue } from "./shape.ts";
import { isTopic, type Topic, type TopicState, topicShapes } from "./topics.ts";

/**
 * The typed state: known topics have their types, other topics are plain JSON. Every value
 * in it has been checked against its topic's shape.
 */
export type TimingState = { readonly [T in Topic]?: TopicState<T> } & {
	readonly [topic: string]: unknown;
};

/** A field that doesn't match its topic's shape. See `ShapeIssue`. */
export type Drift = ShapeIssue & { topic: string };

/**
 * Checks one topic update and merges it into the state. Values with the wrong type are left
 * out and reported; unknown fields are kept and reported; unknown topics are merged unchecked.
 * Returns the new state (the same object if nothing could be applied), the update as merged,
 * and the drift. Never throws.
 */
export function applyUpdate(
	state: TimingState,
	topic: string,
	data: Json,
): { state: TimingState; patch: Json | undefined; drift: Drift[] } {
	if (!isTopic(topic)) {
		return { state: merge(state, topic, data), patch: data, drift: [] };
	}
	const shape = topicShapes[topic];
	const { value, issues } = checkPatch(shape, data);
	const drift = issues.map((issue) => ({ topic, ...issue }));
	if (value === undefined) {
		return { state, patch: undefined, drift };
	}
	return { state: merge(state, topic, value, shape), patch: value, drift };
}

function merge(
	state: TimingState,
	topic: string,
	data: Json,
	shape?: (typeof topicShapes)[Topic],
): TimingState {
	// The checked update only holds values its shape allows, so the merged state matches
	// TimingState. The merge itself works on plain JSON.
	return mergeTopic(state as FeedState, topic, data, shape) as TimingState;
}
