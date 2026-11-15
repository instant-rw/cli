import { spawn } from "node:child_process";
import type { Command } from "commander";
import type { Database, DatabaseCredentials, QueryResult } from "../api/types";
import { createContext, type Context } from "../context";
import { CliError, UsageError } from "../errors";
import { c, status } from "../output/colors";
import { relativeTime } from "../output/format";
import { table } from "../output/table";
import { examples } from "./help";
import { findOnPath } from "../mcp/install";

const ENGINES = ["postgres", "mysql", "redis"];

async function credentials(ctx: Context, name: string): Promise<DatabaseCredentials> {
	return ctx.api.call<DatabaseCredentials>("GET /databases/{database}/credentials", { params: { database: name } });
}

function cell(value: unknown): string {
	if (value === null || value === undefined) return c.dim("NULL");
	if (typeof value === "object") return JSON.stringify(value);
	return String(value).replace(/\s+/g, " ");
}

export function shellCommand(engine: string, url: string): { bin: string; args: string[]; env?: Record<string, string> } {
	if (engine === "redis") return { bin: "redis-cli", args: ["-u", url] };
	if (engine === "mysql") {
		const u = new URL(url);
		return {
			bin: "mysql",
			args: ["-h", u.hostname, "-P", u.port || "3306", "-u", decodeURIComponent(u.username), u.pathname.slice(1) || ""].filter((a) => a !== ""),
			env: { MYSQL_PWD: decodeURIComponent(u.password) },
		};
	}
	return { bin: "psql", args: [url] };
}

export function registerDb(program: Command): void {
	const db = examples(program.command("db").description("List your databases"), ["instant db", "instant db create app-db --engine postgres --connect my-site"]).action(
		async (_o, cmd: Command) => {
			const ctx = await createContext(cmd);
			const res = await ctx.api.call<{ items: Database[] }>("GET /databases");
			if (ctx.ui.json) return ctx.ui.data(res);
			if (res.items.length === 0) return ctx.ui.log("No databases yet. Create one with `instant db create <name> --engine postgres`.");
			ctx.ui.log(
				table(
					["Name", "Engine", "Status", "Size", "Created"],
					res.items.map((d) => [d.name, `${d.engine}${d.version ? ` ${d.version}` : ""}`, status(d.status), `${d.size.memoryMb} MB, ${Math.round(d.size.storageMb / 1024)} GB disk`, relativeTime(d.createdAt)]),
				),
			);
		},
	);

	examples(
		db
			.command("create")
			.description("Create a database")
			.argument("<name>")
			.requiredOption("--engine <engine>", "postgres, mysql or redis")
			.option("--db-version <version>", "engine version (default: current)")
			.option("--region <code>", "region code")
			.option("--connect <app>", "put the connection string into this app's variables"),
		["instant db create app-db --engine postgres", "instant db create cache --engine redis --connect my-site"],
	).action(async (name: string, opts: { engine: string; dbVersion?: string; region?: string; connect?: string }, cmd: Command) => {
		const ctx = await createContext(cmd);
		if (!ENGINES.includes(opts.engine)) throw new UsageError(`--engine must be one of ${ENGINES.join(", ")}.`);
		const res = await ctx.api.call<Database>("POST /databases", {
			body: { name, engine: opts.engine, version: opts.dbVersion, region: opts.region, connect: opts.connect ? [opts.connect] : undefined },
		});
		if (ctx.ui.json) return ctx.ui.data(res);
		ctx.ui.log(`Creating ${c.bold(res.name)} (${res.engine}). It is usually ready within a minute.`);
		ctx.ui.hint(`Check it with \`instant db\`.${opts.connect ? ` ${opts.connect} gets the connection string and redeploys when it is ready.` : ""}`);
	});

	examples(
		db.command("url").description("Print a database's connection string").argument("<name>").option("--public", "the address reachable from your computer"),
		["instant db url app-db --public", "psql \"$(instant db url app-db --public)\""],
	).action(async (name: string, opts: { public?: boolean }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const creds = await credentials(ctx, name);
		const url = opts.public ? creds.DATABASE_PUBLIC_URL : creds.DATABASE_URL;
		if (!url) throw new CliError("This database has no public address yet.", { hint: "Check `instant db` for its status." });
		if (ctx.ui.json) return ctx.ui.data({ database: name, public: Boolean(opts.public), url });
		ctx.ui.raw(url);
	});

	examples(
		db
			.command("connect")
			.description("Add a database's connection string to an app's variables")
			.argument("<name>")
			.option("--variable <name>", "variable to write (default DATABASE_URL, or REDIS_URL for Redis)")
			.option("--no-redeploy", "don't redeploy the app afterwards"),
		["instant db connect app-db --app my-site"],
	).action(async (name: string, opts: { variable?: string; redeploy: boolean }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const app = ctx.resolveApp();
		const res = await ctx.api.call<{ variable?: string }>("POST /databases/{database}/connect", {
			params: { database: name },
			body: { app, variable: opts.variable, redeploy: opts.redeploy },
		});
		if (ctx.ui.json) return ctx.ui.data(res);
		ctx.ui.log(`Connected ${c.bold(name)} to ${c.bold(app)}${res.variable ? ` as ${res.variable}` : ""}.`);
		ctx.ui.hint(opts.redeploy ? "The app is redeploying with the new variable." : "Redeploy the app to use it: `instant deploy --git`.");
	});

	examples(db.command("query").description("Run a read-only SQL query (PostgreSQL and MySQL)").argument("<name>").argument("<sql>"), [
		'instant db query app-db "select id, email from users limit 10"',
		'instant db query app-db "select count(*) from orders" --json',
	]).action(async (name: string, sql: string, _o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const res = await ctx.api.call<QueryResult>("POST /databases/{database}/query", { params: { database: name }, body: { sql } });
		if (ctx.ui.json) return ctx.ui.data(res);
		const rows = res.rows.map((r) => (Array.isArray(r) ? r : res.columns.map((col) => (r as Record<string, unknown>)[col])));
		if (res.columns.length === 0) return ctx.ui.log("Done.");
		ctx.ui.log(table(res.columns, rows.map((r) => r.map(cell)), { maxCell: 80 }));
		ctx.ui.log(c.dim(`\n${res.rowCount} ${res.rowCount === 1 ? "row" : "rows"}${res.truncated ? " (more rows were cut off; add a limit or a where clause)" : ""}`));
	});

	examples(db.command("shell").description("Open psql, mysql or redis-cli connected to a database").argument("<name>"), ["instant db shell app-db"]).action(
		async (name: string, _o, cmd: Command) => {
			const ctx = await createContext(cmd);
			ctx.ui.requireInteractive("A database shell needs a terminal.", "`instant db query <name> \"<sql>\"` for scripted queries");
			const database = await ctx.api.call<Database>("GET /databases/{database}", { params: { database: name } });
			const creds = await credentials(ctx, name);
			if (!creds.DATABASE_PUBLIC_URL) throw new CliError("This database has no public address yet.", { hint: "Check `instant db` for its status." });
			const plan = shellCommand(database.engine, creds.DATABASE_PUBLIC_URL);
			if (!(await findOnPath(plan.bin))) {
				const install: Record<string, string> = { psql: "Install the PostgreSQL client (brew install libpq, or apt install postgresql-client)", mysql: "Install the MySQL client (brew install mysql-client, or apt install mysql-client)", "redis-cli": "Install redis-cli (brew install redis, or apt install redis-tools)" };
				throw new CliError(`${plan.bin} isn't installed.`, { hint: `${install[plan.bin]}, then run this again. Or print the address with \`instant db url ${name} --public\`.` });
			}
			const child = spawn(plan.bin, plan.args, { stdio: "inherit", env: { ...process.env, ...plan.env } });
			process.exitCode = await new Promise<number>((resolve) => {
				child.on("exit", (code) => resolve(code ?? 0));
				child.on("error", () => resolve(1));
			});
		},
	);
}
