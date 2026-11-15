import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { McpProxy, runProxy } from "../src/mcp/proxy";

interface Seen {
	headers: Record<string, string>;
	body: Record<string, unknown>;
}
const seen: Seen[] = [];
let server: ReturnType<typeof Bun.serve>;
let rejectFirst = false;

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		async fetch(req) {
			const body = (await req.json()) as Record<string, unknown>;
			seen.push({ headers: Object.fromEntries(req.headers), body });
			if (rejectFirst && req.headers.get("authorization") === "Bearer stale") return new Response("no", { status: 401, headers: { "content-type": "application/json" } });
			switch (body.method) {
				case "initialize":
					return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-11-25", capabilities: {} } });
				case "notifications/initialized":
					return new Response(null, { status: 202 });
				case "tools/list":
					return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: {} })}\n\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: [] } })}\n\n`, { headers: { "content-type": "text/event-stream" } });
				case "slow":
					await Bun.sleep(150);
					return Response.json({ jsonrpc: "2.0", id: body.id, result: { which: "slow" } });
				default:
					return Response.json({ jsonrpc: "2.0", id: body.id, result: { which: body.method } });
			}
		},
	});
});
afterAll(() => server.stop(true));

function setup(opts: { token?: string; refresh?: () => Promise<boolean> } = {}) {
	const out: string[] = [];
	const logs: string[] = [];
	let token = opts.token ?? "tok";
	const proxy = new McpProxy({
		url: `http://localhost:${server.port}/mcp`,
		getToken: async () => token,
		refresh: opts.refresh ? async () => ((token = "fresh"), true) : async () => false,
		write: (l) => out.push(l),
		log: (l) => logs.push(l),
	});
	return { proxy, out, logs };
}

async function feed(proxy: McpProxy, lines: string[]) {
	const input = new PassThrough();
	const done = runProxy(proxy, input);
	for (const l of lines) input.write(`${l}\n`);
	input.end();
	await done;
}

describe("mcp proxy", () => {
	test("forwards JSON responses, copies the negotiated protocol version, sets Mcp-Method/Mcp-Name, ignores notification 202", async () => {
		seen.length = 0;
		const { proxy, out } = setup();
		await proxy.handleLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }));
		await proxy.handleLine(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
		await proxy.handleLine(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_apps", arguments: {} } }));
		expect(out.map((l) => JSON.parse(l).id)).toEqual([1, 2]);
		expect(seen[0]?.headers["mcp-protocol-version"]).toBeUndefined();
		expect(seen[0]?.headers["mcp-method"]).toBe("initialize");
		expect(seen[0]?.headers.authorization).toBe("Bearer tok");
		expect(seen[0]?.headers.accept).toBe("application/json, text/event-stream");
		expect(seen[1]?.headers["mcp-protocol-version"]).toBe("2025-11-25");
		expect(seen[2]?.headers["mcp-name"]).toBe("list_apps");
		expect(seen[2]?.headers["mcp-protocol-version"]).toBe("2025-11-25");
	});

	test("writes every message of an SSE response as its own line", async () => {
		const { proxy, out } = setup();
		await proxy.handleLine(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }));
		expect(out).toHaveLength(2);
		expect(JSON.parse(out[0] as string).method).toBe("notifications/progress");
		expect(JSON.parse(out[1] as string).id).toBe(7);
		expect(out.every((l) => !l.includes("\n"))).toBe(true);
	});

	test("does not serialize concurrent requests", async () => {
		const { proxy, out } = setup();
		const started = Date.now();
		await feed(proxy, [
			JSON.stringify({ jsonrpc: "2.0", id: "a", method: "slow" }),
			JSON.stringify({ jsonrpc: "2.0", id: "b", method: "fast" }),
			JSON.stringify({ jsonrpc: "2.0", id: "c", method: "slow" }),
		]);
		expect(Date.now() - started).toBeLessThan(290);
		expect(JSON.parse(out[0] as string).id).toBe("b");
		expect(out.map((l) => JSON.parse(l).id).sort()).toEqual(["a", "b", "c"]);
	});

	test("refreshes on 401 and retries once", async () => {
		rejectFirst = true;
		seen.length = 0;
		const { proxy, out } = setup({ token: "stale", refresh: async () => true });
		await proxy.handleLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }));
		rejectFirst = false;
		expect(seen.map((s) => s.headers.authorization)).toEqual(["Bearer stale", "Bearer fresh"]);
		expect(JSON.parse(out[0] as string).result.which).toBe("ping");
	});

	test("turns an unreachable server into a JSON-RPC error and logs to the side channel", async () => {
		const out: string[] = [];
		const logs: string[] = [];
		const proxy = new McpProxy({ url: "http://127.0.0.1:1/mcp", getToken: async () => "t", refresh: async () => false, write: (l) => out.push(l), log: (l) => logs.push(l) });
		await proxy.handleLine(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ping" }));
		expect(JSON.parse(out[0] as string).error.code).toBe(-32603);
		expect(logs.length).toBe(1);
		await proxy.handleLine(JSON.stringify({ jsonrpc: "2.0", method: "notifications/x" }));
		expect(out).toHaveLength(1);
	});

	test("ignores blank and non-JSON lines", async () => {
		const { proxy, out, logs } = setup();
		await proxy.handleLine("");
		await proxy.handleLine("not json");
		expect(out).toEqual([]);
		expect(logs).toHaveLength(1);
	});
});
