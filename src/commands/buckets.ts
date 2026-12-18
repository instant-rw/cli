import type { Command } from "commander";
import type { Bucket } from "../api/types";
import { createContext } from "../context";
import { c, status } from "../output/colors";
import { bytes } from "../output/format";
import { table } from "../output/table";
import { examples } from "./help";

export function registerBuckets(program: Command): void {
	const buckets = examples(program.command("buckets").description("List your storage buckets"), ["instant buckets"]).action(async (_o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const res = await ctx.api.call<{ items: Bucket[] }>("GET /buckets");
		if (ctx.ui.json) return ctx.ui.data(res);
		if (res.items.length === 0) return ctx.ui.log("No buckets yet. Create one with `instant buckets create <name>`.");
		ctx.ui.log(table(["Name", "Status", "Access", "Size", "Objects"], res.items.map((b) => [b.name, status(b.status), b.public ? "public" : "private", bytes(b.bytes), String(b.objects)])));
	});

	examples(
		buckets
			.command("create")
			.description("Create an S3-compatible bucket")
			.argument("<name>", "lowercase letters, digits and dashes; unique across Instant")
			.option("--public", "let anyone with the link read objects")
			.option("--region <code>", "region code (default: the default region)")
			.option("--connect <app>", "give this app S3_* variables for the bucket"),
		["instant buckets create my-uploads --connect my-site", "instant buckets create site-assets --public", "instant buckets create eu-files --region ams"],
	).action(async (name: string, opts: { public?: boolean; region?: string; connect?: string }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const res = await ctx.api.call<Bucket>("POST /buckets", { body: { name, public: Boolean(opts.public), region: opts.region, connect: opts.connect ? [opts.connect] : undefined } });
		if (ctx.ui.json) return ctx.ui.data(res);
		ctx.ui.log(`Created bucket ${c.bold(res.name ?? name)}${opts.public ? " (public)" : ""}.`);
		if (opts.connect) ctx.ui.hint(`${opts.connect} gets the S3_* variables and redeploys when the bucket is ready.`);
	});

	examples(
		buckets
			.command("connect")
			.description("Give an app S3_* variables for a bucket")
			.argument("<bucket>")
			.option("--permission <permission>", "read or readwrite", "readwrite")
			.option("--prefix <prefix>", "variable name prefix", "S3_")
			.option("--no-redeploy", "don't redeploy the app afterwards"),
		["instant buckets connect my-uploads --app my-site"],
	).action(async (bucket: string, opts: { permission: string; prefix: string; redeploy: boolean }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const app = ctx.resolveApp();
		const res = await ctx.api.call<unknown>("POST /buckets/{bucket}/connect", {
			params: { bucket },
			body: { app, permission: opts.permission, prefix: opts.prefix, redeploy: opts.redeploy },
		});
		if (ctx.ui.json) return ctx.ui.data(res);
		ctx.ui.log(`Connected ${c.bold(bucket)} to ${c.bold(app)} with ${opts.prefix}* variables.`);
		ctx.ui.hint(opts.redeploy ? "The app is redeploying with the new variables." : "Redeploy the app to use them: `instant deploy --git`.");
	});
}
