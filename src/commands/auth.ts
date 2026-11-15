import type { Command } from "commander";
import { ApiClient } from "../api/client";
import type { Me, Organization } from "../api/types";
import { formatUserCode, pollDeviceToken, requestDeviceCode, revokeRefreshToken } from "../auth/oauth";
import { Session } from "../auth/session";
import type { Credential } from "../auth/store";
import { createContext, type Context } from "../context";
import { CliError, UsageError } from "../errors";
import { c } from "../output/colors";
import { select } from "../output/prompt";
import { keyValues, table } from "../output/table";
import { examples } from "./help";
import { hasDisplay, openInBrowser } from "./shared";

function cleanEnv(env: NodeJS.ProcessEnv, token?: string): NodeJS.ProcessEnv {
	const copy = { ...env };
	delete copy.INSTANT_TOKEN;
	if (token) copy.INSTANT_TOKEN = token;
	return copy;
}

async function fetchMe(ctx: Context, token: string): Promise<Me> {
	const session = new Session({ apiUrl: ctx.apiUrl, store: ctx.store, env: cleanEnv(process.env, token) });
	return new ApiClient({ session }).call<Me>("GET /me");
}

function describeMe(me: Me, apiUrl: string): string {
	return keyValues([
		["Signed in as", `${me.user.name} <${me.user.email}>`],
		["Organization", me.organization ? `${me.organization.name} (${me.organization.slug})` : undefined],
		["Access", me.access === "write" ? "full access" : "read-only"],
		["Credential", me.credential.type === "token" ? (me.credential.client ?? "API token") : "browser sign-in"],
		["API", apiUrl],
	]);
}

async function chooseDefaultOrg(ctx: Context): Promise<void> {
	const orgs = (await ctx.api.call<{ items: Organization[] }>("GET /organizations")).items;
	let chosen: Organization | undefined = orgs[0];
	if (orgs.length > 1) {
		if (!ctx.ui.interactive) {
			ctx.ui.log(c.dim(`You belong to ${orgs.length} organizations. Run \`instant switch <org>\` to choose the default.`));
			return;
		}
		const slug = await select("Which organization should be the default?", orgs.map((o) => ({ value: o.slug, label: o.name, hint: o.slug })));
		chosen = orgs.find((o) => o.slug === slug);
	}
	if (chosen) await saveDefaultOrg(ctx, chosen.slug);
}

export async function saveDefaultOrg(ctx: Context, slug: string): Promise<void> {
	await ctx.store.updateConfig((config) => {
		config.defaultOrg = { ...config.defaultOrg, [ctx.apiUrl]: slug };
	});
	ctx.session.setOrganization(slug);
}

export function registerAuth(program: Command): void {
	examples(
		program
			.command("login")
			.description("Sign in with your browser, or store an API token")
			.option("--token <token>", "an API token (inst_...) created in the dashboard, for CI and agents")
			.option("--no-browser", "print the sign-in link instead of opening it"),
		["instant login", "instant login --no-browser", "instant login --token inst_xxx", "INSTANT_TOKEN=inst_xxx instant deploy   # no login needed in CI"],
	).action(async (opts: { token?: string; browser: boolean }, cmd: Command) => {
		const ctx = await createContext(cmd);
		const { ui } = ctx;
		if (process.env.INSTANT_TOKEN) ui.warn("INSTANT_TOKEN is set and takes priority over a stored sign-in.");

		let credential: Credential;
		let me: Me;
		if (opts.token) {
			const token = opts.token.trim();
			me = await fetchMe(ctx, token);
			credential = { type: "token", token, user: me.user };
		} else {
			const oauth = await ctx.session.oauthConfig();
			const device = await requestDeviceCode(oauth);
			const link = device.verification_uri_complete ?? device.verification_uri;
			ui.log(`Your sign-in code is ${c.bold(formatUserCode(device.user_code))}`);
			ui.log(`Confirm it at ${c.cyan(link)}`);
			if (opts.browser && hasDisplay()) openInBrowser(link);
			ui.log(c.dim("Waiting for you to approve in the browser..."));
			const tokens = await pollDeviceToken(oauth, device);
			me = await fetchMe(ctx, tokens.accessToken);
			credential = { type: "oauth", ...tokens, user: me.user };
		}

		await ctx.store.setCredential(ctx.apiUrl, credential);
		ctx.session.forgetCached();
		if (credential.type === "oauth") await chooseDefaultOrg(ctx);

		if (ui.json) ui.data(me);
		else {
			ui.log();
			ui.log(describeMe(me, ctx.apiUrl));
		}
	});

	examples(program.command("logout").description("Sign out and delete the stored credentials"), ["instant logout"]).action(async (_o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const stored = await ctx.session.stored();
		if (stored?.type === "oauth") {
			try {
				await revokeRefreshToken(await ctx.session.oauthConfig(), stored.refreshToken);
			} catch {
				// the local credentials are removed either way
			}
		}
		const removed = await ctx.store.removeCredential(ctx.apiUrl);
		if (ctx.ui.json) ctx.ui.data({ signedOut: removed, apiUrl: ctx.apiUrl });
		else ctx.ui.log(removed ? `Signed out of ${ctx.apiUrl}.` : `You weren't signed in to ${ctx.apiUrl}.`);
		if (process.env.INSTANT_TOKEN) ctx.ui.warn("INSTANT_TOKEN is still set in your environment.");
	});

	examples(program.command("whoami").description("Show who you are signed in as"), ["instant whoami", "instant whoami --json"]).action(async (_o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const me = await ctx.api.call<Me>("GET /me");
		if (ctx.ui.json) ctx.ui.data(me);
		else ctx.ui.log(describeMe(me, ctx.apiUrl));
	});

	examples(program.command("orgs").description("List your organizations"), ["instant orgs"]).action(async (_o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const res = await ctx.api.call<{ items: Organization[] }>("GET /organizations");
		if (ctx.ui.json) return ctx.ui.data(res);
		const saved = (await ctx.store.readConfig()).defaultOrg?.[ctx.apiUrl];
		ctx.ui.log(
			table(
				["Name", "Slug", "Role", ""],
				res.items.map((o) => [o.name, o.slug, o.role, o.current || o.slug === saved ? c.green("current") : ""]),
			),
		);
	});

	examples(
		program.command("switch").description("Choose the default organization for browser sign-ins").argument("[org]", "organization slug, name or id"),
		["instant switch", "instant switch acme"],
	).action(async (org: string | undefined, _o, cmd: Command) => {
		const ctx = await createContext(cmd);
		if ((await ctx.session.source()) !== "oauth") {
			throw new CliError("API tokens belong to one organization, so there is nothing to switch.", { hint: "Sign in with `instant login` to switch between organizations." });
		}
		const orgs = (await ctx.api.call<{ items: Organization[] }>("GET /organizations")).items;
		let chosen: Organization | undefined;
		if (org) {
			chosen = orgs.find((o) => o.slug === org || o.id === org || o.name.toLowerCase() === org.toLowerCase());
			if (!chosen) throw new UsageError(`No organization "${org}". You belong to: ${orgs.map((o) => o.slug).join(", ")}.`);
		} else {
			ctx.ui.requireInteractive("Choosing an organization needs a terminal.", "the organization slug (`instant switch <org>`)");
			const slug = await select("Switch to which organization?", orgs.map((o) => ({ value: o.slug, label: o.name, hint: o.slug })));
			chosen = orgs.find((o) => o.slug === slug);
		}
		if (!chosen) return;
		await saveDefaultOrg(ctx, chosen.slug);
		if (ctx.ui.json) ctx.ui.data({ organization: chosen });
		else ctx.ui.log(`Now using ${c.bold(chosen.name)} (${chosen.slug}).`);
	});
}
