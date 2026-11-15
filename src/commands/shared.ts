import { spawn } from "node:child_process";
import type { ApiClient } from "../api/client";
import type { App, Deployment, FixSuggestion, LogLine } from "../api/types";
import type { Context } from "../context";
import { c, status } from "../output/colors";
import { printLogLine } from "../output/logs";
import { readSse } from "../sse";

export const TERMINAL_STATUSES = new Set(["active", "failed", "cancelled", "superseded", "unhealthy"]);

export function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export function openInBrowser(url: string): void {
	const [cmd, args]: [string, string[]] =
		process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
	try {
		const child = spawn(cmd, args, { stdio: "ignore", detached: true });
		child.on("error", () => undefined);
		child.unref();
	} catch {
		// the URL is printed anyway
	}
}

export function hasDisplay(env: NodeJS.ProcessEnv = process.env): boolean {
	if (env.CI || env.SSH_CONNECTION || env.SSH_TTY) return false;
	if (process.platform === "linux") return Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
	return true;
}

export function dashboardAppUrl(app: App, dashboard: string): string {
	return app.dashboardUrl ?? `${dashboard.replace(/\/+$/, "")}/dashboard/applications/${app.id}`;
}

/** Reads SSE log lines from `path` until the stream ends, `done` arrives or `signal` aborts. Returns the final status from `done`, if any. */
export async function streamLogs(
	api: ApiClient,
	path: string,
	onLine: (line: LogLine) => void,
	signal?: AbortSignal,
): Promise<{ done: boolean; status?: string }> {
	const res = await api.stream(path, { signal });
	if (!res.body) return { done: false };
	try {
		for await (const event of readSse(res.body)) {
			if (event.event === "done") {
				let finalStatus: string | undefined;
				try {
					finalStatus = (JSON.parse(event.data) as { status?: string }).status;
				} catch {
					// ignore malformed done payload
				}
				return { done: true, status: finalStatus };
			}
			try {
				onLine(JSON.parse(event.data) as LogLine);
			} catch {
				// skip a line that isn't JSON
			}
		}
	} catch (error) {
		if (signal?.aborted) return { done: false };
		if ((error as Error).name !== "AbortError" && !(error instanceof TypeError)) throw error;
	}
	return { done: false };
}

export function printFixSuggestions(ctx: Context, suggestions: FixSuggestion[]): void {
	if (suggestions.length === 0) return;
	ctx.ui.log();
	ctx.ui.log(c.bold("Suggested fixes"));
	for (const s of suggestions) {
		ctx.ui.log(`  ${s.title}${s.alreadyApplied ? c.dim(" (already applied)") : ""}`);
		ctx.ui.log(c.dim(`  ${s.description}`));
		for (const step of s.steps) ctx.ui.log(`    - ${step}`);
		if (s.action) {
			for (const v of s.action.variables) {
				ctx.ui.log(`    - set ${v.key}${v.value ? `=${v.value}` : ""}${v.hint ? c.dim(` (${v.hint})`) : ""}`);
			}
		}
	}
}

export interface FollowResult {
	deployment: Deployment;
	url: string | null;
	exitCode: number;
}

/** Streams a deployment's build log, then reports how it ended. */
export async function followDeployment(ctx: Context, app: string, initial: Deployment, signal?: AbortSignal): Promise<FollowResult> {
	const { api, ui } = ctx;
	const seen = new Set<string>();
	const onLine = (line: LogLine) => {
		const key = line.id ?? `${line.timestamp}|${line.message}`;
		if (seen.has(key)) return;
		seen.add(key);
		printLogLine(ui, line);
	};

	const path = `/deployments/${encodeURIComponent(initial.id)}/logs/stream`;
	// One reconnect: the stream replays from the start and `seen` drops what was already printed.
	if (!(await streamLogs(api, path, onLine, signal)).done && !signal?.aborted) await streamLogs(api, path, onLine, signal);

	let deployment = await api.call<Deployment>("GET /deployments/{deployment}", { params: { deployment: initial.id } });
	const giveUp = Date.now() + 120_000;
	while (!TERMINAL_STATUSES.has(deployment.status) && Date.now() < giveUp && !signal?.aborted) {
		await sleep(3000);
		deployment = await api.call<Deployment>("GET /deployments/{deployment}", { params: { deployment: initial.id } });
	}

	if (deployment.status === "active") {
		const appInfo = await api.call<App>("GET /apps/{app}", { params: { app } });
		ui.log();
		ui.log(`${c.green("Live")} ${appInfo.url ?? ""}`.trimEnd());
		return { deployment, url: appInfo.url, exitCode: 0 };
	}

	ui.log();
	if (deployment.status === "failed" || deployment.status === "unhealthy") {
		ui.log(`${c.red("Deployment failed.")} ${deployment.failure?.message ?? ""}`.trimEnd());
		ui.log(c.dim(`Full log: instant logs --build ${deployment.id}`));
		ui.log(c.dim(`Dashboard: ${deployment.dashboardUrl}`));
		try {
			const fix = await api.call<{ suggestions: FixSuggestion[] }>("GET /deployments/{deployment}/fix", { params: { deployment: deployment.id } });
			printFixSuggestions(ctx, fix.suggestions ?? []);
		} catch {
			// suggestions are a bonus
		}
	} else {
		ui.log(`Deployment ${status(deployment.status)}.`);
		ui.log(c.dim(`Dashboard: ${deployment.dashboardUrl}`));
	}
	return { deployment, url: null, exitCode: 1 };
}
