import { execFile } from "node:child_process";
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { CliError } from "../errors";

export const CLIENTS = ["claude-code", "codex", "cursor", "vscode", "antigravity", "zed", "claude"] as const;
export type Client = (typeof CLIENTS)[number];

export const CLIENT_LABELS: Record<Client, string> = {
	"claude-code": "Claude Code",
	codex: "Codex",
	cursor: "Cursor",
	vscode: "VS Code",
	antigravity: "Antigravity CLI",
	zed: "Zed",
	claude: "Claude desktop and claude.ai",
};

export async function findOnPath(bin: string, env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
	const exts = process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];
	for (const dir of (env.PATH ?? "").split(delimiter)) {
		if (!dir) continue;
		for (const ext of exts) {
			const candidate = join(dir, bin + ext);
			try {
				await access(candidate, constants.X_OK);
				return candidate;
			} catch {
				// not here
			}
		}
	}
	return undefined;
}

export interface InstallEnv {
	home: string;
	which: (bin: string) => Promise<string | undefined>;
	run: (bin: string, args: string[]) => Promise<{ code: number; output: string }>;
}

export function defaultEnv(): InstallEnv {
	return {
		home: homedir(),
		which: (bin) => findOnPath(bin),
		run: (bin, args) =>
			new Promise((resolve) => {
				execFile(bin, args, { timeout: 60_000, shell: process.platform === "win32" }, (error, stdout, stderr) => {
					resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, output: `${stdout}${stderr}`.trim() });
				});
			}),
	};
}

export interface InstallResult {
	client: Client;
	changed: boolean;
	/** Plain lines describing exactly what was done or what to do. */
	lines: string[];
	backup?: string;
	file?: string;
	command?: string;
}

const quote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const shellLine = (bin: string, args: string[]) => [bin, ...args].map(quote).join(" ");

async function exists(file: string): Promise<boolean> {
	return access(file).then(() => true, () => false);
}

/** Adds `instant` under `servers[key]` in a JSON file, keeping everything else. Backs the file up first. */
export async function mergeJsonServer(file: string, key: string, entry: Record<string, unknown>): Promise<{ backup?: string; changed: boolean }> {
	let root: Record<string, unknown> = {};
	let backup: string | undefined;
	if (await exists(file)) {
		const text = await readFile(file, "utf8");
		if (text.trim()) {
			try {
				root = JSON.parse(text) as Record<string, unknown>;
			} catch {
				throw new CliError(`${file} isn't valid JSON, so it was left alone.`, { hint: "Fix the file or add the server by hand with --print." });
			}
		}
		backup = `${file}.bak`;
		await copyFile(file, backup);
	} else {
		await mkdir(dirname(file), { recursive: true });
	}
	const servers = (typeof root[key] === "object" && root[key] !== null ? root[key] : {}) as Record<string, unknown>;
	const same = JSON.stringify(servers.instant) === JSON.stringify(entry);
	servers.instant = entry;
	root[key] = servers;
	await writeFile(file, `${JSON.stringify(root, null, 2)}\n`);
	return { backup, changed: !same };
}

export async function appendCodexToml(file: string, url: string): Promise<boolean> {
	let current = "";
	if (await exists(file)) current = await readFile(file, "utf8");
	else await mkdir(dirname(file), { recursive: true });
	if (/^\s*\[mcp_servers\.instant\]/m.test(current)) return false;
	const sep = current === "" ? "" : current.endsWith("\n") ? "\n" : "\n\n";
	await writeFile(file, `${current}${sep}[mcp_servers.instant]\nurl = "${url}"\n`);
	return true;
}

export function snippet(client: Client, url: string): string {
	switch (client) {
		case "claude-code":
			return shellLine("claude", ["mcp", "add", "--transport", "http", "--scope", "user", "instant", url]);
		case "codex":
			return `${shellLine("codex", ["mcp", "add", "instant", "--url", url])}\n# or in ~/.codex/config.toml:\n[mcp_servers.instant]\nurl = "${url}"`;
		case "cursor":
			return JSON.stringify({ mcpServers: { instant: { url } } }, null, 2);
		case "vscode":
			return `${shellLine("code", ["--add-mcp", JSON.stringify({ name: "instant", type: "http", url })])}\n# or in .vscode/mcp.json:\n${JSON.stringify({ servers: { instant: { type: "http", url } } }, null, 2)}`;
		case "antigravity":
			return JSON.stringify({ mcpServers: { instant: { serverUrl: url } } }, null, 2);
		case "zed":
			return `"context_servers": { "instant": { "url": "${url}" } }`;
		case "claude":
			return `Name: Instant\nURL: ${url}`;
	}
}

const fileFor = (client: Client, home: string): string | undefined =>
	({ cursor: join(home, ".cursor", "mcp.json"), antigravity: join(home, ".gemini", "config", "mcp_config.json") })[client as "cursor" | "antigravity"];

export async function installClient(client: Client, url: string, env: InstallEnv, opts: { print?: boolean } = {}): Promise<InstallResult> {
	const printed = snippet(client, url);
	if (opts.print) return { client, changed: false, lines: [printed] };

	switch (client) {
		case "claude-code": {
			const args = ["mcp", "add", "--transport", "http", "--scope", "user", "instant", url];
			if (!(await env.which("claude"))) return { client, changed: false, lines: ["`claude` isn't on your PATH. Run this where Claude Code is installed:", printed], command: printed };
			const res = await env.run("claude", args);
			if (res.code !== 0) throw new CliError(`claude mcp add failed: ${res.output.split("\n")[0] ?? ""}`, { hint: `Run it yourself: ${printed}` });
			return { client, changed: true, lines: [`Ran: ${printed}`, "Claude Code asks you to sign in the first time it uses Instant (run /mcp in Claude Code)."], command: printed };
		}
		case "codex": {
			const login = "Then sign in: codex mcp login instant";
			if (await env.which("codex")) {
				const res = await env.run("codex", ["mcp", "add", "instant", "--url", url]);
				if (res.code !== 0) throw new CliError(`codex mcp add failed: ${res.output.split("\n")[0] ?? ""}`);
				return { client, changed: true, lines: [`Ran: ${shellLine("codex", ["mcp", "add", "instant", "--url", url])}`, login] };
			}
			const file = join(env.home, ".codex", "config.toml");
			const changed = await appendCodexToml(file, url);
			return { client, changed, file, lines: [changed ? `Added [mcp_servers.instant] to ${file}.` : `${file} already has [mcp_servers.instant]; left it unchanged.`, login] };
		}
		case "vscode": {
			const json = JSON.stringify({ name: "instant", type: "http", url });
			if (!(await env.which("code"))) return { client, changed: false, lines: ["`code` isn't on your PATH. Add this to .vscode/mcp.json, or run the command above where VS Code is available:", printed] };
			const res = await env.run("code", ["--add-mcp", json]);
			if (res.code !== 0) throw new CliError(`code --add-mcp failed: ${res.output.split("\n")[0] ?? ""}`, { hint: printed });
			return { client, changed: true, lines: [`Ran: code --add-mcp '${json}'`, "VS Code asks you to sign in the first time it uses Instant."] };
		}
		case "cursor":
		case "antigravity": {
			const file = fileFor(client, env.home) as string;
			const entry = client === "cursor" ? { url } : { serverUrl: url };
			const { backup, changed } = await mergeJsonServer(file, "mcpServers", entry);
			const lines = [`${changed ? "Added" : "Kept"} mcpServers.instant in ${file}.`];
			if (backup) lines.push(`Backed up the previous file to ${backup}.`);
			lines.push(client === "cursor" ? "Cursor asks you to sign in the first time it uses Instant." : "Open /mcp in `agy` to sign in the first time.");
			return { client, changed, file, backup, lines };
		}
		case "zed":
			return { client, changed: false, lines: ["Zed's settings.json can contain comments, so it isn't edited for you. Add this under Settings > AI > MCP Servers > Add Server, or in settings.json:", printed, "Zed asks you to sign in the first time it uses Instant."] };
		case "claude":
			return { client, changed: false, lines: ["In Claude, open Customize > Connectors > Add custom connector, and enter:", printed, 'Keep "Use Claude\'s published identity" on. Free plans allow one custom connector.'] };
	}
}
