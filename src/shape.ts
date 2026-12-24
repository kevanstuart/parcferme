import {
	isJsonObject,
	type Json,
	type JsonObject,
	UNSAFE_KEYS,
} from "./json.ts";

/**
 * Tiny shape descriptions for feed topics. One description gives both the TypeScript types
 * (`Infer`, `Patch`) and the runtime check (`checkPatch`), so they can't disagree.
 *
 * Every field is optional in the types, because the feed can leave out any field. A `list`
 * may contain `null` where the feed skipped an index (see the merge).
 */

export type Shape =
	PrimitiveShape | ObjectShape<Fields> | RecordShape<Shape> | ListShape<Shape>;

// Interfaces rather than type aliases, so the recursive types are allowed.
export interface PrimitiveShape {
	readonly kind: "string" | "number" | "boolean";
}
export interface Fields {
	readonly [key: string]: Shape;
}
export interface ObjectShape<F extends Fields> {
	readonly kind: "object";
	readonly fields: F;
}
/** An object keyed by data, e.g. drivers keyed by racing number. */
export interface RecordShape<I extends Shape> {
	readonly kind: "record";
	readonly item: I;
}
/** An array. Updates may send it as an index-keyed object. */
export interface ListShape<I extends Shape> {
	readonly kind: "list";
	readonly item: I;
}

export const str = { kind: "string" } as const;
export const num = { kind: "number" } as const;
export const bool = { kind: "boolean" } as const;

export function obj<F extends Fields>(fields: F): ObjectShape<F> {
	return { kind: "object", fields };
}

export function record<I extends Shape>(item: I): RecordShape<I> {
	return { kind: "record", item };
}

export function list<I extends Shape>(item: I): ListShape<I> {
	return { kind: "list", item };
}

/** The merged state described by a shape. */
export type Infer<S> = S extends { kind: "string" }
	? string
	: S extends { kind: "number" }
		? number
		: S extends { kind: "boolean" }
			? boolean
			: S extends ObjectShape<infer F>
				? { [K in keyof F]?: Infer<F[K]> }
				: S extends RecordShape<infer I>
					? { [key: string]: Infer<I> }
					: S extends ListShape<infer I>
						? Array<Infer<I> | null>
						: never;

/** Markers an update can carry: `_kf` (keyframe) and `_deleted` (keys to remove). */
export type Markers = { _kf?: boolean; _deleted?: Array<string | number> };

/** An update for a shape: partial at any depth, lists as arrays or index-keyed objects. */
export type Patch<S> = S extends { kind: "string" }
	? string
	: S extends { kind: "number" }
		? number
		: S extends { kind: "boolean" }
			? boolean
			: S extends ObjectShape<infer F>
				? { [K in keyof F]?: Patch<F[K]> } & Markers
				: S extends RecordShape<infer I>
					? { [key: string]: Patch<I> } & Markers
					: S extends ListShape<infer I>
						? Array<Patch<I>> | { [index: string]: Patch<I> }
						: never;

/**
 * A difference between an update and its shape. `path` uses `*` for record keys and `[]` for
 * list indexes (e.g. `Lines.*.Sectors[].Value`), so the same drift has the same path for every
 * driver. Only type names are reported, never values.
 */
export type ShapeIssue = {
	path: string;
	/** `new`: a field the shape doesn't know (kept). `type`: the wrong type (dropped). */
	kind: "new" | "type";
	/** The type the shape expects, for `type` issues. */
	expected?: string;
	got: string;
};

const MARKERS = new Set(["_kf", "_deleted"]);
const INDEX_KEY = /^(0|[1-9]\d*)$/;

/**
 * Checks an update against its shape. Returns the update without the values that have the
 * wrong type (or `undefined` if the whole update has the wrong type), and lists the issues.
 * Unknown fields are kept. Never throws.
 */
export function checkPatch(
	shape: Shape,
	value: Json,
): { value: Json | undefined; issues: ShapeIssue[] } {
	const issues: ShapeIssue[] = [];
	return { value: clean(shape, value, "", issues), issues };
}

function clean(
	shape: Shape,
	value: Json,
	path: string,
	issues: ShapeIssue[],
): Json | undefined {
	const wrongType = (expected: string) => {
		issues.push({ path, kind: "type", expected, got: typeName(value) });
		return undefined;
	};

	switch (shape.kind) {
		case "string":
		case "number":
		case "boolean":
			return typeof value === shape.kind ? value : wrongType(shape.kind);

		case "object":
		case "record": {
			if (!isJsonObject(value)) {
				return wrongType("object");
			}
			const result: JsonObject = {};
			for (const [key, child] of Object.entries(value)) {
				// Skipped like the merge skips them (assigning `__proto__` would set the prototype).
				if (UNSAFE_KEYS.has(key)) {
					continue;
				}
				const childPath = join(path, shape.kind === "record" ? "*" : key);
				const childShape =
					shape.kind === "record"
						? shape.item
						: Object.hasOwn(shape.fields, key)
							? shape.fields[key]
							: undefined;
				if (MARKERS.has(key)) {
					result[key] = child;
				} else if (childShape === undefined) {
					issues.push({ path: childPath, kind: "new", got: typeName(child) });
					result[key] = child;
				} else {
					setIfDefined(
						result,
						key,
						clean(childShape, child, childPath, issues),
					);
				}
			}
			return result;
		}

		case "list": {
			const itemPath = `${path}[]`;
			if (Array.isArray(value)) {
				// Keep the indexes: an item with the wrong type becomes null.
				return value.map(
					(item) => clean(shape.item, item, itemPath, issues) ?? null,
				);
			}
			if (!isJsonObject(value)) {
				return wrongType("list");
			}
			const result: JsonObject = {};
			for (const [key, child] of Object.entries(value)) {
				// `_deleted` has only been seen on objects, and what it would mean for a list
				// (null the index, or shift the rest?) is unknown: report it instead of guessing.
				if (key === "_kf") {
					result[key] = child;
				} else if (!INDEX_KEY.test(key)) {
					issues.push({
						path: itemPath,
						kind: "type",
						expected: "list index",
						got: MARKERS.has(key) ? key : "key",
					});
				} else {
					setIfDefined(result, key, clean(shape.item, child, itemPath, issues));
				}
			}
			return result;
		}
	}
}

function setIfDefined(
	target: JsonObject,
	key: string,
	value: Json | undefined,
) {
	if (value !== undefined) {
		target[key] = value;
	}
}

function join(path: string, key: string): string {
	return path === "" ? key : `${path}.${key}`;
}

/** The JSON type of a value, for issue reports. */
function typeName(value: Json): string {
	if (value === null) {
		return "null";
	}
	return Array.isArray(value)
		? "array"
		: typeof value === "object"
			? "object"
			: typeof value;
}

/** The shape of a child: a field of an object, or the item of a record or list. */
export function childShape(
	shape: Shape | undefined,
	key: string,
): Shape | undefined {
	switch (shape?.kind) {
		case "object":
			return Object.hasOwn(shape.fields, key) ? shape.fields[key] : undefined;
		case "record":
		case "list":
			return shape.item;
		default:
			return undefined;
	}
}
