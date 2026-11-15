import { describe, expect, test } from "bun:test";
import { readSse, SseParser } from "../src/sse";

describe("SseParser", () => {
	test("parses data lines, event names and ignores comments", () => {
		const p = new SseParser();
		const events = p.push(': ping\n\ndata: {"a":1}\n\nevent: done\ndata: {"status":"active"}\n\n');
		expect(events).toEqual([
			{ event: "message", data: '{"a":1}', id: undefined },
			{ event: "done", data: '{"status":"active"}', id: undefined },
		]);
	});

	test("joins multi-line data with newlines", () => {
		const events = new SseParser().push("data: one\ndata: two\n\n");
		expect(events[0]?.data).toBe("one\ntwo");
	});

	test("handles chunk boundaries anywhere, including inside CRLF", () => {
		const text = 'data: {"x":"héllo"}\r\n\r\nevent: done\r\ndata: {}\r\n\r\n';
		for (let size = 1; size < text.length; size += 3) {
			const p = new SseParser();
			const out = [];
			for (let i = 0; i < text.length; i += size) out.push(...p.push(text.slice(i, i + size)));
			expect(out.map((e) => e.event)).toEqual(["message", "done"]);
			expect(out[0]?.data).toBe('{"x":"héllo"}');
		}
	});

	test("does not emit an event that was never terminated", () => {
		expect(new SseParser().push("data: partial")).toEqual([]);
	});

	test("readSse decodes a byte stream split mid character", async () => {
		const bytes = new TextEncoder().encode('data: "é"\n\n');
		const body = new ReadableStream<Uint8Array>({
			start(c) {
				c.enqueue(bytes.slice(0, 8));
				c.enqueue(bytes.slice(8));
				c.close();
			},
		});
		const out = [];
		for await (const e of readSse(body)) out.push(e.data);
		expect(out).toEqual(['"é"']);
	});
});
