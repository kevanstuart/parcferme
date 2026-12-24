/** Any value `JSON.parse` can produce. Feed data is narrowed to this before it is used. */
export type Json = string | number | boolean | null | Json[] | JsonObject;

export type JsonObject = { [key: string]: Json };

/**
 * Keys that are never copied from feed data. Assigning `__proto__` would set an object's
 * prototype instead of adding a key; the others are skipped to be safe.
 */
export const UNSAFE_KEYS: ReadonlySet<string> = new Set([
	"__proto__",
	"constructor",
	"prototype",
]);

/** True for a plain JSON object (not an array, not null). */
export function isJsonObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
