import { basename } from "node:path";
import type { Command } from "commander";
import { ApiClient } from "./api/client";
import { Session } from "./auth/session";
import { normalizeApiUrl, Store } from "./auth/store";
import { CliError, UsageError } from "./errors";
import { Ui } from "./output/ui";
import { findProject, type ProjectLink } from "./project";
import { DEFAULT_API_URL } from "./version";

export interface GlobalOptions {
	app?: string;
	org?: string;
	json?: boolean;
	yes?: boolean;
	apiUrl?: string;
}

export interface Context {
	opts: GlobalOptions;
	ui: Ui;
	session: Session;
	api: ApiClient;
	store: Store;
	apiUrl: string;
	project?: { dir: string; link: ProjectLink };
	/** App from the argument, --app, INSTANT_APP or the linked project. */
	resolveApp(arg?: string): string;
}

export interface ContextOptions {
	/** Where to look for a linked project; defaults to the current folder. */
	dir?: string;
	env?: NodeJS.ProcessEnv;
	store?: Store;
	fetch?: typeof fetch;
}

export async function createContext(cmd: Command, extra: ContextOptions = {}): Promise<Context> {
	const opts = cmd.optsWithGlobals<GlobalOptions>();
	return buildContext(opts, extra);
}

export async function buildContext(opts: GlobalOptions, extra: ContextOptions = {}): Promise<Context> {
	const env = extra.env ?? process.env;
	const store = extra.store ?? new Store();
	const ui = new Ui({ json: Boolean(opts.json), yes: Boolean(opts.yes), env });

	const found = await findProject(extra.dir ?? process.cwd());
	const apiUrl = normalizeApiUrl(opts.apiUrl ?? env.INSTANT_API_URL ?? found?.link.apiUrl ?? DEFAULT_API_URL);
	const project = found && normalizeApiUrl(found.link.apiUrl ?? apiUrl) === apiUrl ? found : undefined;

	const config = await store.readConfig();
	const organization = opts.org ?? env.INSTANT_ORG ?? project?.link.organizationId ?? config.defaultOrg?.[apiUrl];

	const session = new Session({ apiUrl, store, env, organization, fetch: extra.fetch });
	await session.stored();
	const api = new ApiClient({ session, fetch: extra.fetch, debug: env.INSTANT_DEBUG === "1" });

	return {
		opts,
		ui,
		session,
		api,
		store,
		apiUrl,
		project,
		resolveApp(arg) {
			const app = arg ?? opts.app ?? env.INSTANT_APP ?? project?.link.appSlug ?? project?.link.appId;
			if (!app) {
				throw new UsageError("Which app? Pass its name, use --app <name>, or run `instant link` in your project folder.");
			}
			return app;
		},
	};
}

export function folderName(dir: string): string {
	return basename(dir) || "app";
}

export { CliError };
