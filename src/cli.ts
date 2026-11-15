import { Command, CommanderError } from "commander";
import { registerApps } from "./commands/apps";
import { registerAuth } from "./commands/auth";
import { registerBuckets } from "./commands/buckets";
import { registerDb } from "./commands/db";
import { registerDeploy } from "./commands/deploy";
import { registerDomains } from "./commands/domains";
import { registerEnv } from "./commands/env";
import { registerLogs } from "./commands/logs";
import { registerMcp } from "./commands/mcp";
import { registerMetrics } from "./commands/metrics";
import { registerUpgrade } from "./commands/upgrade";
import { CliError } from "./errors";
import { c } from "./output/colors";
import { Store } from "./auth/store";
import { updateNotice } from "./update";
import { VERSION } from "./version";

export function buildProgram(): Command {
	const program = new Command("instant")
		.description("Deploy and run apps on Instant Cloud")
		.version(VERSION, "-v, --version", "print the version")
		.helpOption("-h, --help", "show help")
		.option("-a, --app <app>", "app name or id (default: the linked app)")
		.option("--org <org>", "organization slug or id (browser sign-ins only)")
		.option("--json", "print machine-readable JSON on stdout")
		.option("-y, --yes", "never ask questions; assume yes")
		.option("--api-url <url>", "API address (env INSTANT_API_URL)")
		.showSuggestionAfterError()
		.addHelpText(
			"after",
			`
Getting started:
  instant login                 sign in with your browser
  instant deploy                upload this folder and deploy it
  instant mcp install           connect Claude Code, Cursor, Codex and other AI tools

For CI and scripts, set INSTANT_TOKEN to an API token from the dashboard. Every command accepts --json, and none asks a question without a terminal.
Exit codes: 0 success, 1 failure, 2 wrong usage.
`,
		);
	program.exitOverride();
	program.configureOutput({ writeErr: (s) => process.stderr.write(s) });

	registerAuth(program);
	registerApps(program);
	registerDeploy(program);
	registerLogs(program);
	registerEnv(program);
	registerDb(program);
	registerDomains(program);
	registerBuckets(program);
	registerMetrics(program);
	registerMcp(program);
	registerUpgrade(program);
	for (const sub of program.commands) applyExit(sub);
	return program;
}

function applyExit(cmd: Command): void {
	cmd.exitOverride();
	cmd.configureOutput({ writeErr: (s) => process.stderr.write(s) });
	for (const sub of cmd.commands) applyExit(sub);
}

export function reportError(error: unknown, json: boolean): number {
	if (error instanceof CommanderError) {
		if (["commander.helpDisplayed", "commander.help", "commander.version"].includes(error.code)) return 0;
		return 2;
	}
	const err = error instanceof CliError ? error : undefined;
	const message = err?.message ?? (error as Error)?.message ?? String(error);
	if (json) {
		process.stderr.write(`${JSON.stringify({ error: { code: err?.code ?? "error", message, hint: err?.hint, dashboardUrl: err?.dashboardUrl } })}\n`);
	} else {
		process.stderr.write(`${c.red("error:")} ${message}\n`);
		if (err?.hint) process.stderr.write(`${c.dim(err.hint)}\n`);
		if (err?.dashboardUrl) process.stderr.write(`${c.dim(err.dashboardUrl)}\n`);
		if (!err && process.env.INSTANT_DEBUG === "1") process.stderr.write(`${(error as Error)?.stack ?? ""}\n`);
	}
	return err?.exitCode ?? 1;
}

export async function main(argv: string[]): Promise<number> {
	const args = argv.slice(2);
	const program = buildProgram();
	if (args.length === 0) {
		program.outputHelp();
		return 0;
	}
	const json = args.includes("--json");
	let code = 0;
	try {
		await program.parseAsync(argv);
		code = typeof process.exitCode === "number" ? process.exitCode : 0;
	} catch (error) {
		code = reportError(error, json);
	}
	if (code === 0 && !json && process.stdout.isTTY && process.stdin.isTTY && !process.env.CI && !["upgrade", "mcp"].includes(args[0] ?? "")) {
		await updateNotice(new Store(), (line) => process.stderr.write(`\n${line}\n`), { enabled: true }).catch(() => undefined);
	}
	return code;
}
