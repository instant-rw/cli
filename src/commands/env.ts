import { readFile, stat, writeFile } from "node:fs/promises";
import type { Command } from "commander";
import type { Variable } from "../api/types";
import { createContext, type Context } from "../context";
import { parseDotenv, serializeDotenv } from "../dotenv";
import { CliError, UsageError } from "../errors";
import { c } from "../output/colors";
import { confirm } from "../output/prompt";
import { table } from "../output/table";
import { examples } from "./help";

const KEY_PATTERN = /^[A-Z_][A-Z0-9_]*$/;

function applyNote(ctx: Context): void {
	ctx.ui.hint("Variables apply on the next deploy. Run `instant deploy --git` to redeploy now (or `instant deploy` to upload your folder again).");
}

async function putVariables(ctx: Context, app: string, variables: Record<string, string>, secret: string[]): Promise<void> {
	await ctx.api.call("PUT /apps/{app}/variables", { params: { app }, body: { variables, secret: secret.length ? secret : undefined } });
}

export function registerEnv(program: Command): void {
	const env = examples(
		program.command("env").description("List an app's environment variables").argument("[app]").option("--reveal", "show secret values (needs full access)"),
		["instant env", "instant env my-site --reveal", "instant env set API_URL=https://x.test TOKEN=abc --secret", "instant env pull", "instant env push .env.production"],
	).action(async (appArg: string | undefined, opts: { reveal?: boolean }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const res = await ctx.api.call<{ items: Variable[] }>("GET /apps/{app}/variables", {
			params: { app: ctx.resolveApp(appArg) },
			query: { reveal: opts.reveal ? true : undefined },
		});
		if (ctx.ui.json) return ctx.ui.data(res);
		if (res.items.length === 0) return ctx.ui.log("No variables set. Add one with `instant env set KEY=value`.");
		ctx.ui.log(
			table(
				["Name", "Value"],
				res.items.map((v) => [v.key, v.value === null ? c.dim(v.secret ? "secret" : "hidden") : v.value]),
				{ maxCell: 80 },
			),
		);
	});

	examples(
		env
			.command("set")
			.description("Set one or more variables")
			.argument("<pairs...>", "KEY=VALUE")
			.option("--secret", "mark these variables as secrets (hidden in the dashboard and in `instant env`)"),
		["instant env set NODE_ENV=production", "instant env set STRIPE_KEY=sk_live_x --secret --app my-site"],
	).action(async (pairs: string[], opts: { secret?: boolean }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const variables: Record<string, string> = {};
		for (const pair of pairs) {
			const eq = pair.indexOf("=");
			if (eq < 1) throw new UsageError(`"${pair}" is not KEY=VALUE.`);
			const key = pair.slice(0, eq);
			const value = pair.slice(eq + 1);
			if (!KEY_PATTERN.test(key)) throw new UsageError(`"${key}" is not a valid name. Use capital letters, digits and underscores, like API_KEY.`);
			if (value === "") throw new UsageError(`${key} has no value. Use \`instant env unset ${key}\` to remove it.`);
			variables[key] = value;
		}
		const app = ctx.resolveApp();
		await putVariables(ctx, app, variables, opts.secret ? Object.keys(variables) : []);
		if (ctx.ui.json) return ctx.ui.data({ app, set: Object.keys(variables), secret: Boolean(opts.secret) });
		ctx.ui.log(`Set ${Object.keys(variables).join(", ")} on ${c.bold(app)}.`);
		applyNote(ctx);
	});

	examples(env.command("unset").description("Remove a variable").argument("<key>"), ["instant env unset OLD_KEY"]).action(async (key: string, _o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const app = ctx.resolveApp();
		await ctx.api.call("DELETE /apps/{app}/variables/{key}", { params: { app, key } });
		if (ctx.ui.json) return ctx.ui.data({ app, removed: key });
		ctx.ui.log(`Removed ${key} from ${c.bold(app)}.`);
		applyNote(ctx);
	});

	examples(env.command("pull").description("Write the app's variables to a dotenv file").argument("[file]", "file to write", ".env"), [
		"instant env pull",
		"instant env pull .env.local --yes",
	]).action(async (file: string, _o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const app = ctx.resolveApp();
		const res = await ctx.api.call<{ items: Variable[] }>("GET /apps/{app}/variables", { params: { app }, query: { reveal: true } });
		const readable = res.items.filter((v) => v.value !== null) as Array<Variable & { value: string }>;
		const hidden = res.items.length - readable.length;

		const exists = await stat(file).then(() => true, () => false);
		if (exists && !ctx.ui.yes) {
			ctx.ui.requireInteractive(`${file} already exists.`, "--yes to overwrite it");
			if (!(await confirm(`Overwrite ${file}?`))) throw new CliError("Left the file unchanged.", { exitCode: 1 });
		}
		await writeFile(file, serializeDotenv(readable.map((v) => [v.key, v.value])), { mode: 0o600 });
		if (ctx.ui.json) return ctx.ui.data({ file, written: readable.length, skipped: hidden });
		ctx.ui.log(`Wrote ${readable.length} variables to ${file}.`);
		if (hidden > 0) ctx.ui.warn(`${hidden} secret variables were not included. Revealing secrets needs full access.`);
		ctx.ui.hint("Keep this file out of git: `instant deploy` already skips .env files.");
	});

	examples(
		env
			.command("push")
			.description("Set every variable from a dotenv file")
			.argument("[file]", "file to read", ".env")
			.option("--secret", "mark all of them as secrets"),
		["instant env push", "instant env push .env.production --secret"],
	).action(async (file: string, opts: { secret?: boolean }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const app = ctx.resolveApp();
		let text: string;
		try {
			text = await readFile(file, "utf8");
		} catch {
			throw new UsageError(`Can't read ${file}.`);
		}
		const { values, order } = parseDotenv(text);
		const invalid = order.filter((k) => !KEY_PATTERN.test(k));
		if (invalid.length) throw new UsageError(`Invalid variable names in ${file}: ${invalid.join(", ")}. Use capital letters, digits and underscores.`);
		const empty = order.filter((k) => values[k] === "");
		const variables = Object.fromEntries(order.filter((k) => values[k] !== "").map((k) => [k, values[k] as string]));
		const keys = Object.keys(variables);
		if (keys.length === 0) throw new UsageError(`${file} has no variables with a value.`);
		if (empty.length) ctx.ui.warn(`Skipped ${empty.length} empty variables: ${empty.join(", ")}.`);
		await putVariables(ctx, app, variables, opts.secret ? keys : []);
		if (ctx.ui.json) return ctx.ui.data({ app, set: keys, skipped: empty });
		ctx.ui.log(`Set ${keys.length} variables on ${c.bold(app)}.`);
		applyNote(ctx);
	});
}
