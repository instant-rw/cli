import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import openapi from "../src/api/openapi.json";

describe("openapi copy", () => {
	test("every route the CLI calls exists in src/api/openapi.json", async () => {
		const known = new Set<string>();
		for (const [path, item] of Object.entries(openapi.paths as Record<string, Record<string, unknown>>)) {
			for (const method of Object.keys(item)) known.add(`${method.toUpperCase()} ${path}`);
		}
		const used = new Set<string>();
		for await (const file of new Glob("src/**/*.ts").scan(".")) {
			const text = await Bun.file(file).text();
			for (const m of text.matchAll(/["'`](GET|POST|PUT|PATCH|DELETE) (\/[^"'`\s]*)["'`]/g)) used.add(`${m[1]} ${m[2]}`);
		}
		expect(used.size).toBeGreaterThan(25);
		const missing = [...used].filter((r) => !known.has(r));
		expect(missing).toEqual([]);
	});
});
