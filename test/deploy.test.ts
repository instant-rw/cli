import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/auth/store";
import { deployFolder } from "../src/commands/deploy";
import { buildContext } from "../src/context";

let server: ReturnType<typeof Bun.serve>;
let finalStatus = "active";
const put: { len: number; sha: string; headers: Record<string, string> }[] = [];
const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
let streamCalls = 0;
let dropFirstStream = false;

const deployment = (status: string) => ({
	id: "dep1",
	appId: "app1",
	status,
	source: "upload",
	commit: null,
	createdAt: new Date().toISOString(),
	finishedAt: null,
	failure: status === "failed" ? { reason: "build_failed", message: "npm run build exited with 1" } : null,
	dashboardUrl: "http://dash/d/dep1",
});

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			const origin = `http://localhost:${server.port}`;
			if (url.pathname === "/put/up1") {
				const buf = Buffer.from(await req.arrayBuffer());
				put.push({ len: buf.length, sha: createHash("sha256").update(buf).digest("hex"), headers: Object.fromEntries(req.headers) });
				return new Response(null, { status: 200 });
			}
			if (req.method === "POST") posts.push({ path: url.pathname, body: (await req.json().catch(() => ({}))) as Record<string, unknown> });
			switch (`${req.method} ${url.pathname}`) {
				case "GET /v1/apps/my-app":
					return Response.json({ id: "app1", slug: "my-app", name: "my-app", url: "https://my-app.test", source: "upload", repository: null });
				case "POST /v1/apps/my-app/uploads":
					return Response.json({ id: "up1", url: `${origin}/put/up1`, method: "PUT", headers: { "x-amz-meta-x": "1" }, expiresAt: "" });
				case "POST /v1/apps/my-app/deployments":
					return Response.json(deployment("queued"));
				case "GET /v1/deployments/dep1/logs/stream": {
					streamCalls++;
					const line = (id: string, level = "info") => `data: ${JSON.stringify({ id, message: `line ${id}`, source: "build", level, timestamp: "2026-11-15T10:00:00Z" })}\n\n`;
					const drop = dropFirstStream && streamCalls === 1;
					const text = `: ping\n\n${line("1")}${line("2", "error")}${drop ? "" : `event: done\ndata: {"status":"${finalStatus}"}\n\n`}`;
					return new Response(text, { headers: { "content-type": "text/event-stream" } });
				}
				case "GET /v1/deployments/dep1":
					return Response.json(deployment(finalStatus));
				case "GET /v1/deployments/dep1/fix":
					return Response.json({ suggestions: [{ pluginId: "p", title: "Set NODE_ENV", description: "d", kind: "manual", steps: ["do x"], action: null }] });
			}
			return Response.json({ error: { code: "not_found", message: "nope" } }, { status: 404 });
		},
	});
});
afterAll(() => server.stop(true));

async function run(dir: string, opts: { detach?: boolean } = {}) {
	const out: string[] = [];
	const ctx = await buildContext(
		{ json: true, yes: true, apiUrl: `http://localhost:${server.port}` },
		{ dir, env: { INSTANT_TOKEN: "inst_test", CI: "1" }, store: new Store(join(dir, ".cfg")) },
	);
	const origErr = process.stderr.write.bind(process.stderr);
	process.stderr.write = ((chunk: string) => (out.push(String(chunk)), true)) as typeof process.stderr.write;
	try {
		const result = await deployFolder(ctx, dir, "my-app", opts);
		// CI turns colours on (picocolors honours CI); compare the text people read.
		return { result, log: out.join("").replace(/\x1b\[[0-9;]*m/g, "") };
	} finally {
		process.stderr.write = origErr;
	}
}

describe("deploy", () => {
	test("uploads the exact archive with signed headers, then streams the build and ends active", async () => {
		const dir = await mkdtemp(join(tmpdir(), "instant-deploy-"));
		await mkdir(join(dir, "src"));
		await writeFile(join(dir, "index.js"), "console.log('hi')");
		await writeFile(join(dir, ".env"), "SECRET=1");
		finalStatus = "active";
		const { result, log } = await run(dir);
		await rm(dir, { recursive: true, force: true });

		expect(put).toHaveLength(1);
		const body = posts.find((p) => p.path === "/v1/apps/my-app/uploads")?.body as { bytes: number; sha256: string };
		expect(body.bytes).toBe(put[0]?.len as number);
		expect(body.sha256).toBe(put[0]?.sha as string);
		expect(put[0]?.headers["x-amz-meta-x"]).toBe("1");
		expect(put[0]?.headers.authorization).toBeUndefined();
		const dep = posts.find((p) => p.path === "/v1/apps/my-app/deployments")?.body as Record<string, unknown>;
		expect(dep.uploadId).toBe("up1");
		expect(log).toContain("line 1");
		expect(log).toContain("Live https://my-app.test");
		expect(result.exitCode).toBe(0);
		expect(result.url).toBe("https://my-app.test");
	});

	test("a failed build exits 1, names the log command and prints fix suggestions", async () => {
		const dir = await mkdtemp(join(tmpdir(), "instant-deploy-"));
		await writeFile(join(dir, "index.js"), "x");
		finalStatus = "failed";
		const { result, log } = await run(dir);
		await rm(dir, { recursive: true, force: true });
		expect(result.exitCode).toBe(1);
		expect(log).toContain("npm run build exited with 1");
		expect(log).toContain("instant logs --build dep1");
		expect(log).toContain("http://dash/d/dep1");
		expect(log).toContain("Set NODE_ENV");
	});

	test("reconnects once when the stream drops before done, without repeating lines", async () => {
		const dir = await mkdtemp(join(tmpdir(), "instant-deploy-"));
		await writeFile(join(dir, "index.js"), "x");
		finalStatus = "active";
		dropFirstStream = true;
		streamCalls = 0;
		const { result, log } = await run(dir);
		dropFirstStream = false;
		await rm(dir, { recursive: true, force: true });
		expect(streamCalls).toBe(2);
		expect(log.match(/line 1/g)).toHaveLength(1);
		expect(result.exitCode).toBe(0);
	});

	test("--detach returns right after starting", async () => {
		const dir = await mkdtemp(join(tmpdir(), "instant-deploy-"));
		await writeFile(join(dir, "index.js"), "x");
		streamCalls = 0;
		const { result } = await run(dir, { detach: true });
		await rm(dir, { recursive: true, force: true });
		expect(streamCalls).toBe(0);
		expect(result.exitCode).toBe(0);
	});
});
