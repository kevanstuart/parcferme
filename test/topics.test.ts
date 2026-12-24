import { describe, expect, it } from "vitest";
import { isTopic, topicShapes } from "../src/topics.ts";

describe("isTopic", () => {
	it("is true for the known topics only", () => {
		expect(Object.keys(topicShapes)).toHaveLength(10);
		for (const topic of Object.keys(topicShapes)) {
			expect(isTopic(topic), topic).toBe(true);
		}
		for (const name of [
			"WeatherData",
			"timingdata",
			"",
			"toString",
			"__proto__",
			"constructor",
		]) {
			expect(isTopic(name), name).toBe(false);
		}
	});
});
