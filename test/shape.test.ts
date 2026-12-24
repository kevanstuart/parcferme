import { describe, expect, expectTypeOf, it } from "vitest";
import {
	bool,
	checkPatch,
	type Infer,
	list,
	num,
	obj,
	type Patch,
	record,
	str,
} from "../src/shape.ts";

// Synthetic data modelled on the feed's shapes. Not real F1 data.

const line = obj({
	Position: str,
	InPit: bool,
	Sectors: list(obj({ Value: str, Segments: list(obj({ Status: num })) })),
});
const timing = obj({ Lines: record(line), NoEntries: list(num) });

describe("checkPatch", () => {
	it("passes a matching update through unchanged", () => {
		const update = {
			Lines: { "7": { Position: "1", Sectors: { "0": { Value: "30.100" } } } },
			NoEntries: [20, 15, 10],
		};
		expect(checkPatch(timing, update)).toEqual({ value: update, issues: [] });
	});

	it("drops a value with the wrong type and reports it", () => {
		const update = { Lines: { "7": { Position: 1, InPit: true } } };
		expect(checkPatch(timing, update)).toEqual({
			value: { Lines: { "7": { InPit: true } } },
			issues: [
				{
					path: "Lines.*.Position",
					kind: "type",
					expected: "string",
					got: "number",
				},
			],
		});
	});

	it("keeps an unknown field and reports it", () => {
		const update = { Lines: { "7": { NewThing: { a: 1 } } }, Extra: "x" };
		expect(checkPatch(timing, update)).toEqual({
			value: update,
			issues: [
				{ path: "Lines.*.NewThing", kind: "new", got: "object" },
				{ path: "Extra", kind: "new", got: "string" },
			],
		});
	});

	it("treats inherited names as unknown fields", () => {
		expect(checkPatch(obj({ a: str }), { toString: "x" }).issues).toEqual([
			{ path: "toString", kind: "new", got: "string" },
		]);
	});

	it("keeps _kf and _deleted markers", () => {
		const update = { _kf: true, Lines: { "7": { _deleted: ["InPit"] } } };
		expect(checkPatch(timing, update)).toEqual({ value: update, issues: [] });
	});

	it("skips unsafe keys, so __proto__ can't become the patch's prototype", () => {
		// JSON.parse keeps "__proto__" as a plain key, as the feed would send it.
		const update = JSON.parse(
			'{"Lines":{"__proto__":{"Position":"1"},"constructor":{},"44":{"Position":"2"}}}',
		);
		const { value, issues } = checkPatch(timing, update);
		const lines = (value as { Lines: Record<string, unknown> }).Lines;
		expect(Object.keys(lines)).toEqual(["44"]);
		expect(Object.getPrototypeOf(lines)).toBe(Object.prototype);
		expect(lines.Position).toBeUndefined();
		expect(issues).toEqual([]);
	});

	it("drops _deleted on a list and reports it, since its meaning there is unknown", () => {
		const { value, issues } = checkPatch(timing, {
			Lines: {
				"7": { Sectors: { "0": { Value: "" }, _deleted: ["1"], _kf: true } },
			},
		});
		expect(value).toEqual({
			Lines: { "7": { Sectors: { "0": { Value: "" }, _kf: true } } },
		});
		expect(issues).toEqual([
			{
				path: "Lines.*.Sectors[]",
				kind: "type",
				expected: "list index",
				got: "_deleted",
			},
		]);
	});

	it("reports null as the wrong type", () => {
		expect(checkPatch(obj({ a: str }), { a: null })).toEqual({
			value: {},
			issues: [{ path: "a", kind: "type", expected: "string", got: "null" }],
		});
	});

	it("turns a wrong item in a real array into null, keeping the indexes", () => {
		expect(checkPatch(timing, { NoEntries: [20, "15", 10] })).toEqual({
			value: { NoEntries: [20, null, 10] },
			issues: [
				{
					path: "NoEntries[]",
					kind: "type",
					expected: "number",
					got: "string",
				},
			],
		});
	});

	it("checks the items of an index-keyed list and drops non-index keys", () => {
		const update = {
			Lines: {
				"7": {
					Sectors: { "1": { Segments: { "0": { Status: "x" } } }, foo: {} },
				},
			},
		};
		expect(checkPatch(timing, update)).toEqual({
			value: {
				Lines: { "7": { Sectors: { "1": { Segments: { "0": {} } } } } },
			},
			issues: [
				{
					path: "Lines.*.Sectors[].Segments[].Status",
					kind: "type",
					expected: "number",
					got: "string",
				},
				{
					path: "Lines.*.Sectors[]",
					kind: "type",
					expected: "list index",
					got: "key",
				},
			],
		});
	});

	it("drops a whole update with the wrong type", () => {
		expect(checkPatch(timing, "oops")).toEqual({
			value: undefined,
			issues: [{ path: "", kind: "type", expected: "object", got: "string" }],
		});
		expect(checkPatch(timing, { Lines: [] }).issues).toEqual([
			{ path: "Lines", kind: "type", expected: "object", got: "array" },
		]);
		expect(checkPatch(timing, { NoEntries: 3 }).issues).toEqual([
			{ path: "NoEntries", kind: "type", expected: "list", got: "number" },
		]);
	});
});

describe("types", () => {
	it("infers an all-optional state", () => {
		type State = Infer<typeof timing>;
		expectTypeOf<State>().toEqualTypeOf<{
			Lines?: {
				[key: string]: {
					Position?: string;
					InPit?: boolean;
					Sectors?: Array<{
						Value?: string;
						Segments?: Array<{ Status?: number } | null>;
					} | null>;
				};
			};
			NoEntries?: Array<number | null>;
		}>();
	});

	it("accepts index-keyed lists and markers in a patch", () => {
		type Update = Patch<typeof timing>;
		expectTypeOf({
			_kf: true,
			Lines: {
				"7": { Sectors: { "0": { Value: "30.100" } }, _deleted: ["InPit"] },
			},
		}).toExtend<Update>();
		expectTypeOf({ Lines: { "7": { Position: 1 } } }).not.toExtend<Update>();
	});
});
