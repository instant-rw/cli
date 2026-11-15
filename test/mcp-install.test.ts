import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLIENTS, installClient, snippet, type InstallEnv } from "../src/mcp/install";

const URL_ = "https://mcp.instant.rw/mcp";
const dirs: string[] = [];
async function home() {
	const d = await mkdtemp(join(tmpdir(), "instant-home-"));
	dirs.push(d);
	return d;
}
afterEach(async () => {
	for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

function env(h: string, bins: string[] = []): InstallEnv & { ran: string[][] } {
	const ran: string[][] = [];
	return {
		home: h,
		ran,
		which: async (b) => (bins.includes(b) ? `/usr/bin/${b}` : undefined),
		run: async (b, args) => {
			ran.push([b, ...args]);
			return { code: 0, output: "" };
		},
	};
}

describe("mcp install", () => {
	test("the supported clients", () => {
		expect([...CLIENTS]).toEqual(["claude-code", "codex", "cursor", "vscode", "antigravity", "zed", "claude"]);
	});

	test("cursor: merges, keeps other servers, backs up", async () => {
		const h = await home();
		await mkdir(join(h, ".cursor"));
		const file = join(h, ".cursor", "mcp.json");
		await writeFile(file, JSON.stringify({ mcpServers: { other: { url: "https://x" } }, theme: 1 }));
		const res = await installClient("cursor", URL_, env(h));
		const after = JSON.parse(await readFile(file, "utf8"));
		expect(after.mcpServers.other).toEqual({ url: "https://x" });
		expect(after.mcpServers.instant).toEqual({ url: URL_ });
		expect(after.theme).toBe(1);
		expect(JSON.parse(await readFile(`${file}.bak`, "utf8")).mcpServers.instant).toBeUndefined();
		expect(res.backup).toBe(`${file}.bak`);
	});

	test("antigravity: creates the file with serverUrl", async () => {
		const h = await home();
		await installClient("antigravity", URL_, env(h));
		const after = JSON.parse(await readFile(join(h, ".gemini", "config", "mcp_config.json"), "utf8"));
		expect(after).toEqual({ mcpServers: { instant: { serverUrl: URL_ } } });
	});

	test("refuses to overwrite a file that isn't valid JSON", async () => {
		const h = await home();
		await mkdir(join(h, ".cursor"));
		const file = join(h, ".cursor", "mcp.json");
		await writeFile(file, "{ // comment");
		await expect(installClient("cursor", URL_, env(h))).rejects.toThrow("valid JSON");
		expect(await readFile(file, "utf8")).toBe("{ // comment");
	});

	test("claude-code and vscode run their CLIs when present, otherwise print", async () => {
		const h = await home();
		const e = env(h, ["claude", "code"]);
		await installClient("claude-code", URL_, e);
		await installClient("vscode", URL_, e);
		expect(e.ran[0]).toEqual(["claude", "mcp", "add", "--transport", "http", "--scope", "user", "instant", URL_]);
		expect(e.ran[1]).toEqual(["code", "--add-mcp", JSON.stringify({ name: "instant", type: "http", url: URL_ })]);
		const none = env(h);
		const res = await installClient("claude-code", URL_, none);
		expect(none.ran).toEqual([]);
		expect(res.lines.join("\n")).toContain("claude mcp add --transport http --scope user instant");
	});

	test("codex: CLI when present, else appends TOML once", async () => {
		const h = await home();
		const e = env(h, ["codex"]);
		await installClient("codex", URL_, e);
		expect(e.ran[0]).toEqual(["codex", "mcp", "add", "instant", "--url", URL_]);

		const file = join(h, ".codex", "config.toml");
		await mkdir(join(h, ".codex"));
		await writeFile(file, 'model = "x"\n');
		await installClient("codex", URL_, env(h));
		const second = await installClient("codex", URL_, env(h));
		const text = await readFile(file, "utf8");
		expect(text.match(/\[mcp_servers\.instant\]/g)).toHaveLength(1);
		expect(text).toContain(`url = "${URL_}"`);
		expect(text.startsWith('model = "x"')).toBe(true);
		expect(second.changed).toBe(false);
		expect(second.lines.join(" ")).toContain("codex mcp login instant");
	});

	test("zed and claude are print-only; --print changes nothing", async () => {
		const h = await home();
		expect((await installClient("zed", URL_, env(h))).lines.join("\n")).toContain('"context_servers"');
		expect((await installClient("claude", URL_, env(h))).lines.join("\n")).toContain("Add custom connector");
		await installClient("cursor", URL_, env(h), { print: true });
		await expect(readFile(join(h, ".cursor", "mcp.json"))).rejects.toThrow();
		expect(snippet("vscode", URL_)).toContain('"servers"');
	});
});
