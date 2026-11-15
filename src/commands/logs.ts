import type { Command } from "commander";
import type { LogLine } from "../api/types";
import { createContext, type Context } from "../context";
import { c } from "../output/colors";
import { formatLogLine } from "../output/logs";
import { examples } from "./help";
import { sleep, streamLogs } from "./shared";

const lineKey = (l: LogLine) => l.id ?? `${l.timestamp}|${l.message}`;

function emit(ctx: Context, line: LogLine): void {
	if (ctx.ui.json) ctx.ui.raw(JSON.stringify(line));
	else ctx.ui.log(formatLogLine(line));
}

async function follow(ctx: Context, path: string, seen: Set<string>, untilDone: boolean): Promise<void> {
	const controller = new AbortController();
	process.once("SIGINT", () => controller.abort());
	const onLine = (line: LogLine) => {
		const key = lineKey(line);
		if (seen.has(key)) return;
		seen.add(key);
		if (seen.size > 5000) seen.delete(seen.values().next().value as string);
		emit(ctx, line);
	};
	while (!controller.signal.aborted) {
		const result = await streamLogs(ctx.api, path, onLine, controller.signal);
		if (result.done || untilDone || controller.signal.aborted) break;
		await sleep(1000);
	}
}

export function registerLogs(program: Command): void {
	examples(
		program
			.command("logs")
			.description("Show an app's runtime logs, or a deployment's build log")
			.argument("[app]")
			.option("-f, --follow", "keep streaming new lines (Ctrl-C to stop)")
			.option("-n, --lines <count>", "how many lines to show", "100")
			.option("--build <deployment>", "show the build log of a deployment instead"),
		["instant logs", "instant logs my-site -f", "instant logs --build cmwgboe7v0000s7q49qxtmvu4", "instant logs -n 500 --json"],
	).action(async (appArg: string | undefined, opts: { follow?: boolean; lines: string; build?: string }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const requested = Number.parseInt(opts.lines, 10) || 100;
		const seen = new Set<string>();

		if (opts.build) {
			const deployment = opts.build;
			if (opts.follow) {
				await follow(ctx, `/deployments/${encodeURIComponent(deployment)}/logs/stream`, seen, true);
				return;
			}
			const res = await ctx.api.call<{ lines: LogLine[]; truncated?: boolean }>("GET /deployments/{deployment}/logs", {
				params: { deployment },
				query: { limit: Math.min(2000, Math.max(1, requested)) },
			});
			if (ctx.ui.json) return ctx.ui.data(res);
			if (res.truncated) ctx.ui.log(c.dim("Showing the last lines only. Use -n for more."));
			for (const line of res.lines) emit(ctx, line);
			if (res.lines.length === 0) ctx.ui.log("No log lines yet.");
			return;
		}

		const app = ctx.resolveApp(appArg);
		const res = await ctx.api.call<{ lines: LogLine[]; more?: boolean }>("GET /apps/{app}/logs", {
			params: { app },
			query: { limit: Math.min(500, Math.max(1, requested)) },
		});
		if (!opts.follow && ctx.ui.json) return ctx.ui.data(res);
		for (const line of res.lines) {
			seen.add(lineKey(line));
			seen.add(`${line.timestamp}|${line.message}`);
			emit(ctx, line);
		}
		if (!opts.follow) {
			if (res.lines.length === 0) ctx.ui.log("No log lines yet.");
			return;
		}
		await follow(ctx, `/apps/${encodeURIComponent(app)}/logs/stream`, seen, false);
	});
}
