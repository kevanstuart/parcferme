import { describe, expect, it } from "vitest";
import { isJsonObject, UNSAFE_KEYS } from "../src/json.ts";

describe("isJsonObject", () => {
	it("is true only for plain objects", () => {
		expect(isJsonObject({})).toBe(true);
		expect(isJsonObject({ A: 1 })).toBe(true);
		for (const value of [null, [], "x", 1, true, undefined]) {
			expect(isJsonObject(value), String(value)).toBe(false);
		}
	});
});

describe("UNSAFE_KEYS", () => {
	it("lists the keys that could reach a prototype", () => {
		expect([...UNSAFE_KEYS].sort()).toEqual([
			"__proto__",
			"constructor",
			"prototype",
		]);
	});
});
