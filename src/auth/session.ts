import { CliError } from "../errors";
import type { Discovery } from "../api/types";
import { DEFAULT_API_URL, VERSION } from "../version";
import { refreshTokens, type OAuthConfig } from "./oauth";
import { normalizeApiUrl, Store, type Credential } from "./store";

export interface SessionOptions {
	apiUrl?: string;
	store?: Store;
	env?: NodeJS.ProcessEnv;
	fetch?: typeof fetch;
	/** Organization from --org, the linked project or the saved default. */
	organization?: string;
	now?: () => number;
}

const EXPIRY_MARGIN_MS = 60_000;

export class Session {
	readonly apiUrl: string;
	readonly store: Store;
	readonly userAgent = `instant-cli/${VERSION}`;
	private readonly env: NodeJS.ProcessEnv;
	private readonly fetchFn: typeof fetch;
	private readonly now: () => number;
	private organization?: string;
	private credential?: Credential | null;
	private envToken?: string;
	private discoveryPromise?: Promise<Discovery>;
	private refreshing?: Promise<boolean>;

	constructor(opts: SessionOptions = {}) {
		this.env = opts.env ?? process.env;
		this.apiUrl = normalizeApiUrl(opts.apiUrl ?? this.env.INSTANT_API_URL ?? DEFAULT_API_URL);
		this.store = opts.store ?? new Store();
		this.fetchFn = opts.fetch ?? fetch;
		this.now = opts.now ?? Date.now;
		this.organization = opts.organization;
		this.envToken = this.env.INSTANT_TOKEN?.trim() || undefined;
	}

	setOrganization(org: string | undefined): void {
		this.organization = org;
	}

	/** Only user-level (OAuth) credentials choose an organization; API tokens are bound to one. */
	organizationHeader(): string | undefined {
		if (this.envToken) return undefined;
		if (this.credential?.type === "token") return undefined;
		return this.organization;
	}

	discovery(): Promise<Discovery> {
		this.discoveryPromise ??= this.fetchDiscovery();
		return this.discoveryPromise;
	}

	private async fetchDiscovery(): Promise<Discovery> {
		let res: Response;
		try {
			res = await this.fetchFn(`${this.apiUrl}/v1`, { headers: { accept: "application/json", "user-agent": this.userAgent }, signal: AbortSignal.timeout(15_000) });
		} catch (error) {
			const cause = (error as { cause?: { code?: string } }).cause;
			throw new CliError(`Can't reach ${this.apiUrl}: ${cause?.code ?? (error as Error).message}`, { code: "network" });
		}
		if (!res.ok) throw new CliError(`${this.apiUrl} didn't answer like an Instant API (${res.status}). Check --api-url.`);
		try {
			return (await res.json()) as Discovery;
		} catch {
			throw new CliError(`${this.apiUrl} didn't answer like an Instant API. Check --api-url.`);
		}
	}

	async oauthConfig(): Promise<OAuthConfig> {
		const d = await this.discovery();
		return { issuer: d.oauth.issuer, clientId: d.oauth.cliClientId, resource: d.oauth.apiResource };
	}

	async stored(): Promise<Credential | undefined> {
		if (this.credential === undefined) this.credential = (await this.store.getCredential(this.apiUrl)) ?? null;
		return this.credential ?? undefined;
	}

	forgetCached(): void {
		this.credential = undefined;
	}

	/** Where the credential in use comes from; null when signed out. */
	async source(): Promise<"env" | "oauth" | "token" | null> {
		if (this.envToken) return "env";
		return (await this.stored())?.type ?? null;
	}

	async accessToken(): Promise<string | null> {
		if (this.envToken) return this.envToken;
		const cred = await this.stored();
		if (!cred) return null;
		if (cred.type === "token") return cred.token;
		if (cred.expiresAt - this.now() < EXPIRY_MARGIN_MS) await this.refresh();
		const latest = await this.stored();
		return latest?.type === "oauth" ? latest.accessToken : null;
	}

	/** Refresh tokens rotate on every use, so concurrent callers share one refresh. */
	refresh(): Promise<boolean> {
		this.refreshing ??= this.doRefresh().finally(() => {
			this.refreshing = undefined;
		});
		return this.refreshing;
	}

	private async doRefresh(): Promise<boolean> {
		if (this.envToken) return false;
		// Another process may have rotated the token already.
		this.credential = undefined;
		const cred = await this.stored();
		if (cred?.type !== "oauth") return false;
		const tokens = await refreshTokens(await this.oauthConfig(), cred.refreshToken, this.fetchFn, this.now);
		const next: Credential = { type: "oauth", ...tokens, user: cred.user };
		await this.store.setCredential(this.apiUrl, next);
		this.credential = next;
		return true;
	}
}
