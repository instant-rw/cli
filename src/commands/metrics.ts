import type { Command } from "commander";
import type { MetricSeries, Metrics } from "../api/types";
import { createContext } from "../context";
import { UsageError } from "../errors";
import { c } from "../output/colors";
import { bytes, number } from "../output/format";
import { table } from "../output/table";
import { examples } from "./help";

const WINDOWS = ["1h", "6h", "24h", "7d", "30d"];

const LABELS: Record<string, { label: string; fmt: (n: number) => string }> = {
	cpuCores: { label: "CPU", fmt: (n) => `${number(n, 3)} cores` },
	memoryMb: { label: "Memory", fmt: (n) => `${number(n, 1)} MB` },
	networkInBytesPerSecond: { label: "Network in", fmt: (n) => `${bytes(n)}/s` },
	networkOutBytesPerSecond: { label: "Network out", fmt: (n) => `${bytes(n)}/s` },
	restarts: { label: "Restarts", fmt: (n) => number(n, 0) },
};

function isSeries(v: unknown): v is MetricSeries {
	return typeof v === "object" && v !== null && "latest" in v && "peak" in v;
}

export function registerMetrics(program: Command): void {
	examples(program.command("metrics").description("Show CPU, memory and network use").argument("[app]").option("--window <window>", `time range: ${WINDOWS.join(", ")}`, "1h"), [
		"instant metrics",
		"instant metrics my-site --window 24h",
	]).action(async (app: string | undefined, opts: { window: string }, cmd: Command) => {
		const ctx = await createContext(cmd);
		if (!WINDOWS.includes(opts.window)) throw new UsageError(`--window must be one of ${WINDOWS.join(", ")}.`);
		const res = await ctx.api.call<Metrics>("GET /apps/{app}/metrics", { params: { app: ctx.resolveApp(app) }, query: { window: opts.window } });
		if (ctx.ui.json) return ctx.ui.data(res);
		if (!res.running) ctx.ui.log(c.dim("The app isn't running, so these numbers may be empty."));
		const rows = Object.entries(res)
			.filter((entry): entry is [string, MetricSeries] => isSeries(entry[1]))
			.map(([key, s]) => {
				const meta = LABELS[key] ?? { label: key, fmt: (n: number) => number(n) };
				return [meta.label, meta.fmt(s.latest), meta.fmt(s.average), meta.fmt(s.peak)];
			});
		ctx.ui.log(table([`Last ${opts.window}`, "Latest", "Average", "Peak"], rows));
		if (res.limits) ctx.ui.log(c.dim(`\nLimits: ${number(res.limits.cpuCores)} vCPU, ${res.limits.memoryMb} MB, ${res.limits.replicas} replica(s)`));
	});
}
