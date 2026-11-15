import { basename, resolve } from "node:path";
import type { Command } from "commander";
import type { App, Deployment, Me } from "../api/types";
import { createContext, type Context } from "../context";
import { CliError, UsageError } from "../errors";
import { c, status } from "../output/colors";
import { relativeTime, number } from "../output/format";
import { select, text } from "../output/prompt";
import { keyValues, table } from "../output/table";
import { removeProject, writeProject } from "../project";
import { examples } from "./help";
import { dashboardAppUrl, hasDisplay, openInBrowser } from "./shared";

export function describeSource(app: App): string {
	return app.repository ? app.repository.fullName : "upload";
}

export function deploymentLabel(d: Deployment): string {
	if (d.source === "upload") return d.commit?.message || "uploaded folder";
	const sha = d.commit?.sha?.slice(0, 7);
	const message = d.commit?.message?.split("\n")[0];
	return [sha, message].filter(Boolean).join(" ");
}

export async function createUploadApp(ctx: Context, name: string, region?: string): Promise<App> {
	const res = await ctx.api.call<{ app: App }>("POST /apps", { body: { name, source: "upload", region } });
	return res.app;
}

export async function linkFolder(ctx: Context, dir: string, app: App): Promise<{ gitignoreUpdated: boolean }> {
	const me = await ctx.api.call<Me>("GET /me");
	return writeProject(dir, {
		appId: app.id,
		appSlug: app.slug,
		organizationId: me.organization?.id ?? "",
		apiUrl: ctx.apiUrl,
	});
}

const NEW_APP = "__new__";

export async function pickOrCreateApp(ctx: Context, folder: string): Promise<App> {
	const apps = (await ctx.api.call<{ items: App[] }>("GET /apps")).items;
	const choice = await select(
		"Which app is this folder?",
		[
			...apps.map((a) => ({ value: a.slug, label: a.name, hint: describeSource(a) })),
			{ value: NEW_APP, label: "Create a new app", hint: "uploaded from this folder" },
		],
	);
	if (choice !== NEW_APP) return apps.find((a) => a.slug === choice) as App;
	const name = await text("Name for the new app", { initial: folder, validate: (v) => (v.trim() ? undefined : "Enter a name") });
	return createUploadApp(ctx, name.trim());
}

function printApp(ctx: Context, app: App): void {
	const d = app.latestDeployment;
	ctx.ui.log(`${c.bold(app.name)}  ${status(app.status)}`);
	ctx.ui.log(
		keyValues([
			["URL", app.url ?? undefined],
			["Source", app.repository ? `${app.repository.fullName} (${app.repository.branch})` : "uploaded from the CLI"],
			["Compute", `${number(app.compute.vcpu)} vCPU, ${app.compute.memoryMb} MB, ${app.compute.replicas} ${app.compute.replicas === 1 ? "replica" : "replicas"}`],
			["Region", app.region?.name],
		]),
	);
	if (!d) {
		ctx.ui.log(c.dim("\nNo deployments yet. Run `instant deploy`."));
		return;
	}
	ctx.ui.log();
	ctx.ui.log(`${c.dim("Latest deployment")}  ${status(d.status)}  ${c.dim(relativeTime(d.finishedAt ?? d.createdAt))}  ${c.dim(d.id)}`);
	ctx.ui.log(`  ${deploymentLabel(d)}`);
	if (d.failure) ctx.ui.log(`  ${c.red(d.failure.message)}`);
	if (d.status === "failed") ctx.ui.log(c.dim(`  instant logs --build ${d.id}`));
}

export function registerApps(program: Command): void {
	const apps = examples(program.command("apps").description("List your apps"), ["instant apps", "instant apps --json"]).action(async (_o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const res = await ctx.api.call<{ items: App[] }>("GET /apps");
		if (ctx.ui.json) return ctx.ui.data(res);
		if (res.items.length === 0) return ctx.ui.log("No apps yet. Run `instant deploy` in a project folder to create one.");
		ctx.ui.log(
			table(
				["Name", "Status", "Source", "URL", "Updated"],
				res.items.map((a) => [a.slug, status(a.status), describeSource(a), a.url ?? "-", relativeTime(a.latestDeployment?.createdAt ?? a.updatedAt)]),
			),
		);
	});

	examples(
		apps
			.command("create")
			.description("Create an app. With --repo it builds from GitHub on every push; without it you deploy folders with `instant deploy`")
			.argument("[name]", "app name (default: the repository or folder name)")
			.option("--repo <owner/repo>", "GitHub repository to build")
			.option("--branch <branch>", "branch to deploy (default: the repository's default branch)")
			.option("--root-dir <dir>", "folder of the app inside the repository")
			.option("--region <code>", "region code")
			.option("--upload", "create an app you deploy from a local folder (the default without --repo)"),
		["instant apps create my-site", "instant apps create --repo acme/web --branch main", "instant apps create api --root-dir services/api --repo acme/mono"],
	).action(async (name: string | undefined, opts: { repo?: string; branch?: string; rootDir?: string; region?: string; upload?: boolean }, cmd: Command) => {
		const ctx = await createContext(cmd);
		if (opts.repo && opts.upload) throw new UsageError("Use either --repo or --upload, not both.");
		if (opts.repo && !/^[\w.-]+\/[\w.-]+$/.test(opts.repo)) throw new UsageError("--repo must look like owner/repo.");
		if (!opts.repo && opts.branch) throw new UsageError("--branch only applies with --repo.");
		const appName = name ?? (opts.repo ? (opts.repo.split("/")[1] as string) : basename(resolve(".")));
		const res = await ctx.api.call<{ app: App; deployment: Deployment | null }>("POST /apps", {
			body: opts.repo
				? { name: appName, source: "github", repository: opts.repo, branch: opts.branch, rootDirectory: opts.rootDir, region: opts.region }
				: { name: appName, source: "upload", rootDirectory: opts.rootDir, region: opts.region },
		});
		if (ctx.ui.json) return ctx.ui.data(res);
		ctx.ui.log(`Created ${c.bold(res.app.slug)}${res.app.url ? ` at ${res.app.url}` : ""}.`);
		if (res.app.source === "upload") ctx.ui.log(c.dim(`Next: cd into your project, run \`instant link ${res.app.slug}\`, then \`instant deploy\`.`));
		else if (res.deployment) ctx.ui.log(c.dim(`The first deployment started. Follow it with \`instant logs --build ${res.deployment.id} -f\`.`));
	});

	examples(program.command("status").description("Show an app and its latest deployment").argument("[app]"), ["instant status", "instant status my-site --json"]).action(
		async (app: string | undefined, _o, cmd: Command) => {
			const ctx = await createContext(cmd);
			const res = await ctx.api.call<App>("GET /apps/{app}", { params: { app: ctx.resolveApp(app) } });
			if (ctx.ui.json) return ctx.ui.data(res);
			printApp(ctx, res);
		},
	);

	examples(
		program
			.command("open")
			.description("Open an app's dashboard page, or its live site with --live")
			.argument("[app]")
			.option("--live", "open the live URL instead of the dashboard"),
		["instant open", "instant open --live"],
	).action(async (app: string | undefined, opts: { live?: boolean }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const res = await ctx.api.call<App>("GET /apps/{app}", { params: { app: ctx.resolveApp(app) } });
		const url = opts.live ? res.url : dashboardAppUrl(res, (await ctx.session.discovery()).dashboard);
		if (!url) throw new CliError("This app has no live URL yet. Deploy it first.");
		if (ctx.ui.json) ctx.ui.data({ url });
		else ctx.ui.raw(url);
		if (!ctx.ui.json && hasDisplay() && process.stdout.isTTY) openInBrowser(url);
	});

	examples(
		program.command("link").description("Link this folder to an app").argument("[app]", "app name; omit to choose from a list"),
		["instant link", "instant link my-site"],
	).action(async (appArg: string | undefined, _o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const dir = process.cwd();
		let app: App;
		const wanted = appArg ?? ctx.opts.app;
		if (wanted) app = await ctx.api.call<App>("GET /apps/{app}", { params: { app: wanted } });
		else {
			ctx.ui.requireInteractive("Choosing an app needs a terminal.", "an app name (`instant link <app>`)");
			app = await pickOrCreateApp(ctx, basename(dir));
		}
		const { gitignoreUpdated } = await linkFolder(ctx, dir, app);
		if (ctx.ui.json) return ctx.ui.data({ linked: true, appId: app.id, appSlug: app.slug, dir });
		ctx.ui.log(`Linked this folder to ${c.bold(app.slug)}.`);
		if (gitignoreUpdated) ctx.ui.log(c.dim("Added .instant to .gitignore."));
	});

	examples(program.command("unlink").description("Remove this folder's app link"), ["instant unlink"]).action(async (_o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const dir = ctx.project?.dir ?? process.cwd();
		const removed = await removeProject(dir);
		if (ctx.ui.json) return ctx.ui.data({ unlinked: removed });
		ctx.ui.log(removed ? "Unlinked this folder." : "This folder isn't linked to an app.");
	});

	examples(program.command("deployments").description("List an app's deployments").argument("[app]").option("-n, --limit <count>", "how many to show", "20"), [
		"instant deployments",
		"instant deployments my-site -n 5",
	]).action(async (app: string | undefined, opts: { limit: string }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const limit = Math.min(100, Math.max(1, Number.parseInt(opts.limit, 10) || 20));
		const res = await ctx.api.call<{ items: Deployment[] }>("GET /apps/{app}/deployments", { params: { app: ctx.resolveApp(app) }, query: { limit } });
		if (ctx.ui.json) return ctx.ui.data(res);
		if (res.items.length === 0) return ctx.ui.log("No deployments yet.");
		ctx.ui.log(
			table(
				["ID", "Status", "Source", "What", "When", ""],
				res.items.map((d) => [d.id, status(d.status), d.source, deploymentLabel(d), relativeTime(d.createdAt), d.serving ? c.green("live") : ""]),
				{ maxCell: 50 },
			),
		);
	});

	examples(program.command("rollback").description("Redeploy an earlier deployment").argument("<deployment>", "deployment id (see `instant deployments`)"), [
		"instant rollback cmwgbmp390000maq43h155iuf",
	]).action(async (deployment: string, _o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const res = await ctx.api.call<Deployment>("POST /apps/{app}/rollback", { params: { app: ctx.resolveApp() }, body: { deployment } });
		if (ctx.ui.json) return ctx.ui.data(res);
		ctx.ui.log(`Rolling back: deployment ${c.bold(res.id)} is ${status(res.status)}.`);
		ctx.ui.hint(`Follow it with \`instant logs --build ${res.id} -f\`.`);
	});

	examples(program.command("cancel").description("Cancel a running deployment").argument("<deployment>"), ["instant cancel cmwgboe7v0000s7q49qxtmvu4"]).action(
		async (deployment: string, _o, cmd: Command) => {
			const ctx = await createContext(cmd);
			const res = await ctx.api.call<Deployment>("POST /deployments/{deployment}/cancel", { params: { deployment } });
			if (ctx.ui.json) return ctx.ui.data(res);
			ctx.ui.log(`Deployment ${res.id} is ${status(res.status)}.`);
		},
	);
}
