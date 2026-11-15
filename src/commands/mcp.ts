import type { Command } from "commander";
import { createContext } from "../context";
import { CliError, UsageError } from "../errors";
import { CLIENT_LABELS, CLIENTS, defaultEnv, installClient, type Client } from "../mcp/install";
import { McpProxy, runProxy } from "../mcp/proxy";
import { select } from "../output/prompt";
import { examples } from "./help";

export function registerMcp(program: Command): void {
	const mcp = examples(
		program.command("mcp").description("Run a local MCP server for Instant (stdio), for clients that only start local servers"),
		["instant mcp                      # started by your AI client, not by hand", "instant mcp install claude-code", "instant mcp install --print cursor"],
	).action(async (_o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const discovery = await ctx.session.discovery();
		if (!(await ctx.session.source())) throw new CliError("You're not signed in. Run `instant login`, or set INSTANT_TOKEN.", { code: "unauthorized" });
		const log = (line: string) => process.stderr.write(`instant mcp: ${line}\n`);
		const proxy = new McpProxy({
			url: discovery.mcp,
			getToken: () => ctx.session.accessToken(),
			refresh: () => ctx.session.refresh().catch(() => false),
			organization: () => ctx.session.organizationHeader(),
			write: (line) => process.stdout.write(`${line}\n`),
			log,
			userAgent: ctx.session.userAgent,
		});
		await runProxy(proxy, process.stdin);
	});

	examples(
		mcp
			.command("install")
			.description("Connect an AI client to Instant's MCP server")
			.argument("[client]", CLIENTS.join(", "))
			.option("--print", "only print the command or snippet, change nothing"),
		["instant mcp install", "instant mcp install claude-code", "instant mcp install codex", "instant mcp install cursor --print"],
	).action(async (clientArg: string | undefined, opts: { print?: boolean }, cmd: Command) => {
		const ctx = await createContext(cmd);
		let client = clientArg as Client | undefined;
		if (client && !CLIENTS.includes(client)) throw new UsageError(`Unknown client "${client}". Choose one of: ${CLIENTS.join(", ")}.`);
		if (!client) {
			ctx.ui.requireInteractive("Choosing a client needs a terminal.", `a client name (${CLIENTS.join(", ")})`);
			client = await select("Which client?", CLIENTS.map((value) => ({ value, label: CLIENT_LABELS[value] })));
		}
		const url = (await ctx.session.discovery()).mcp;
		const result = await installClient(client, url, defaultEnv(), { print: opts.print });
		if (ctx.ui.json) return ctx.ui.data({ ...result, mcpUrl: url });
		for (const line of result.lines) ctx.ui.log(line);
	});
}
