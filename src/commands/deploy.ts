import { readFile, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { Command } from "commander";
import type { App, Deployment, Upload } from "../api/types";
import { createContext, type Context } from "../context";
import { CliError, UsageError } from "../errors";
import { c } from "../output/colors";
import { bytes } from "../output/format";
import { spinner } from "../output/prompt";
import { gitInfo } from "../pack/git";
import { packFolder, type Archive } from "../pack/pack";
import { examples } from "./help";
import { followDeployment, type FollowResult } from "./shared";
import { linkFolder, pickOrCreateApp } from "./apps";

async function suggestedName(dir: string): Promise<string> {
	try {
		const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as { name?: string };
		if (pkg.name) return pkg.name.replace(/^@[^/]+\//, "").toLowerCase();
	} catch {
		// no package.json
	}
	return basename(dir).toLowerCase();
}

async function resolveDeployApp(ctx: Context, dir: string): Promise<string> {
	const existing = ctx.opts.app ?? process.env.INSTANT_APP ?? ctx.project?.link.appSlug ?? ctx.project?.link.appId;
	if (existing) return existing;
	if (!ctx.ui.interactive) {
		throw new CliError("This folder isn't linked to an app.", { hint: "Run `instant link <app>` once, or pass --app <name>.", code: "needs_input" });
	}
	ctx.ui.log("This folder isn't linked to an app yet.");
	const app = await pickOrCreateApp(ctx, await suggestedName(dir));
	await linkFolder(ctx, dir, app);
	ctx.ui.log(`Linked to ${c.bold(app.slug)}.\n`);
	return app.slug;
}

async function upload(ctx: Context, app: string, archive: Archive): Promise<Upload> {
	const target = await ctx.api.call<Upload>("POST /apps/{app}/uploads", {
		params: { app },
		body: { bytes: archive.size, sha256: archive.sha256 },
	});
	let res: Response;
	try {
		res = await fetch(target.url, {
			method: target.method,
			headers: { ...target.headers, "content-length": String(archive.size) },
			body: archive.data,
		});
	} catch (error) {
		throw new CliError(`The upload failed: ${(error as Error).message}`);
	}
	if (!res.ok) {
		const detail = (await res.text().catch(() => "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
		throw new CliError(`The upload failed (${res.status})${detail ? `: ${detail}` : ""}.`);
	}
	return target;
}

export async function deployFolder(ctx: Context, dir: string, app: string, opts: { message?: string; detach?: boolean; git?: boolean }): Promise<FollowResult | { deployment: Deployment; url: null; exitCode: 0 }> {
	const { ui } = ctx;
	const info = await ctx.api.call<App>("GET /apps/{app}", { params: { app } });
	const slug = info.slug;

	let deployment: Deployment;
	if (opts.git) {
		deployment = await ctx.api.call<Deployment>("POST /apps/{app}/deployments", { params: { app: slug }, body: {} });
		ui.log(`Deploying ${c.bold(slug)} from ${info.repository ? `${info.repository.fullName} (${info.repository.branch})` : "its last upload"}.`);
	} else {
		const progress = ui.interactive ? spinner() : undefined;
		progress?.start("Packing files");
		if (!progress) ui.log("Packing files...");
		let archive: Archive;
		try {
			archive = await packFolder(dir);
		} catch (error) {
			progress?.stop("Packing failed");
			throw error;
		}
		const summary = `${archive.files.length} files, ${bytes(archive.size)}`;
		progress?.message(`Uploading ${summary}`);
		if (!progress) ui.log(`Uploading ${summary}...`);
		let target: Upload;
		try {
			target = await upload(ctx, slug, archive);
		} catch (error) {
			progress?.stop("Upload failed");
			throw error;
		}
		progress?.stop(`Uploaded ${summary}`);

		const git = await gitInfo(dir);
		deployment = await ctx.api.call<Deployment>("POST /apps/{app}/deployments", {
			params: { app: slug },
			body: { uploadId: target.id, message: opts.message, git },
		});
		if (info.source === "github" && info.repository) {
			ui.log(c.dim(`${slug} also deploys on every push to ${info.repository.branch} of ${info.repository.fullName}.`));
		}
	}
	return deploymentOutcome(ctx, slug, deployment, opts.detach ?? false);
}

async function deploymentOutcome(ctx: Context, slug: string, deployment: Deployment, detach: boolean) {
	const { ui } = ctx;
	ui.log(`Deployment ${c.bold(deployment.id)} started.`);
	if (detach) {
		ui.hint(`Follow it with \`instant logs --build ${deployment.id} -f\`, or open ${deployment.dashboardUrl}`);
		return { deployment, url: null, exitCode: 0 as const };
	}
	ui.log();
	const controller = new AbortController();
	const onSigint = () => controller.abort();
	process.once("SIGINT", onSigint);
	try {
		const result = await followDeployment(ctx, slug, deployment, controller.signal);
		if (controller.signal.aborted) {
			ui.log(c.dim(`\nStopped watching. The deployment continues: instant logs --build ${deployment.id} -f`));
			return { deployment, url: null, exitCode: 0 as const };
		}
		return result;
	} finally {
		process.removeListener("SIGINT", onSigint);
	}
}

export function registerDeploy(program: Command): void {
	examples(
		program
			.command("deploy")
			.description("Upload a folder and deploy it, then follow the build")
			.argument("[path]", "folder to deploy", ".")
			.option("-m, --message <text>", "note shown with the deployment")
			.option("--detach", "start the deployment and return without following the build")
			.option("--git", "deploy the app's source again without uploading: the branch head of a GitHub app, or the last upload"),
		[
			"instant deploy",
			"instant deploy ./site --app my-site",
			"instant deploy -m \"fix header\" --detach",
			"instant deploy --json    # prints { deployment, url }; build log goes to stderr",
		],
	).addHelpText(
		"after",
		"\nIgnored files: .gitignore and .instantignore (any folder), plus .git, node_modules, .instant, .env and .env.* (except .env.example).\nThe archive can be at most 100 MB.\n",
	).action(async (path: string, opts: { message?: string; detach?: boolean; git?: boolean }, cmd: Command) => {
		const dir = resolve(path);
		const info = await stat(dir).catch(() => undefined);
		if (!info?.isDirectory()) throw new UsageError(`${path} is not a folder.`);
		const ctx = await createContext(cmd, { dir });
		const app = await resolveDeployApp(ctx, dir);
		const result = await deployFolder(ctx, dir, app, opts);
		if (ctx.ui.json) ctx.ui.data({ deployment: result.deployment, url: result.url });
		if (result.exitCode !== 0) process.exitCode = result.exitCode;
	});
}
