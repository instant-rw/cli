import { CliError } from "../errors";

export const DEVICE_SCOPE = "openid profile email offline_access instant:read instant:write";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

export interface OAuthConfig {
	issuer: string;
	clientId: string;
	resource: string;
}

export interface DeviceCode {
	device_code: string;
	user_code: string;
	verification_uri: string;
	verification_uri_complete?: string;
	expires_in: number;
	interval?: number;
}

export interface TokenSet {
	accessToken: string;
	refreshToken: string;
	expiresAt: number;
}

interface TokenResponse {
	access_token?: string;
	refresh_token?: string;
	expires_in?: number;
	error?: string;
	error_description?: string;
}

type FetchFn = typeof fetch;

function form(values: Record<string, string>): { body: string; headers: Record<string, string> } {
	return { body: new URLSearchParams(values).toString(), headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" } };
}

async function postForm<T>(fetchFn: FetchFn, url: string, values: Record<string, string>): Promise<{ status: number; json: T }> {
	let res: Response;
	try {
		res = await fetchFn(url, { method: "POST", ...form(values), signal: AbortSignal.timeout(30_000) });
	} catch (error) {
		throw new CliError(`Can't reach ${new URL(url).origin}: ${(error as Error).message}`);
	}
	const json = (await res.json().catch(() => ({}))) as T;
	return { status: res.status, json };
}

export function formatUserCode(code: string): string {
	const clean = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
	return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : code;
}

export async function requestDeviceCode(cfg: OAuthConfig, scope: string = DEVICE_SCOPE, fetchFn: FetchFn = fetch): Promise<DeviceCode> {
	const { status, json } = await postForm<DeviceCode & TokenResponse>(fetchFn, `${cfg.issuer}/device/code`, {
		client_id: cfg.clientId,
		scope,
		resource: cfg.resource,
	});
	if (status >= 400 || !json.device_code) {
		throw new CliError(`Couldn't start the sign-in${json.error_description ? `: ${json.error_description}` : ""}.`);
	}
	return json;
}

function toTokens(json: TokenResponse, now: number, previousRefresh?: string): TokenSet {
	if (!json.access_token) throw new CliError("The sign-in server returned no access token.");
	return {
		accessToken: json.access_token,
		refreshToken: json.refresh_token ?? previousRefresh ?? "",
		expiresAt: now + (json.expires_in ?? 3600) * 1000,
	};
}

export interface PollOptions {
	fetch?: FetchFn;
	sleep?: (ms: number) => Promise<void>;
	now?: () => number;
	signal?: AbortSignal;
}

export async function pollDeviceToken(cfg: OAuthConfig, device: DeviceCode, opts: PollOptions = {}): Promise<TokenSet> {
	const fetchFn = opts.fetch ?? fetch;
	const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
	const now = opts.now ?? Date.now;
	let intervalMs = Math.max(1, device.interval ?? 5) * 1000;
	const deadline = now() + device.expires_in * 1000;

	for (;;) {
		await sleep(intervalMs);
		if (opts.signal?.aborted) throw new CliError("Cancelled.", { exitCode: 130 });
		if (now() > deadline) throw new CliError("The sign-in code expired. Run `instant login` again.");
		const { json } = await postForm<TokenResponse>(fetchFn, `${cfg.issuer}/oauth2/token`, {
			grant_type: DEVICE_GRANT,
			device_code: device.device_code,
			client_id: cfg.clientId,
			resource: cfg.resource,
		});
		if (json.access_token) return toTokens(json, now());
		switch (json.error) {
			case "authorization_pending":
				break;
			case "slow_down":
				intervalMs += 5000;
				break;
			case "access_denied":
				throw new CliError("Sign-in was denied in the browser.");
			case "expired_token":
				throw new CliError("The sign-in code expired. Run `instant login` again.");
			default:
				throw new CliError(`Sign-in failed: ${json.error_description ?? json.error ?? "unexpected response"}.`);
		}
	}
}

export class RefreshError extends CliError {
	constructor(detail?: string) {
		super(`Your session has expired${detail ? ` (${detail})` : ""}. Run \`instant login\` to sign in again.`, { code: "unauthorized" });
	}
}

export async function refreshTokens(cfg: OAuthConfig, refreshToken: string, fetchFn: FetchFn = fetch, now: () => number = Date.now): Promise<TokenSet> {
	const { json } = await postForm<TokenResponse>(fetchFn, `${cfg.issuer}/oauth2/token`, {
		grant_type: "refresh_token",
		refresh_token: refreshToken,
		client_id: cfg.clientId,
		resource: cfg.resource,
	});
	if (!json.access_token) throw new RefreshError(json.error);
	return toTokens(json, now(), refreshToken);
}

export async function revokeRefreshToken(cfg: OAuthConfig, refreshToken: string, fetchFn: FetchFn = fetch): Promise<void> {
	await postForm(fetchFn, `${cfg.issuer}/oauth2/revoke`, {
		token: refreshToken,
		client_id: cfg.clientId,
		token_type_hint: "refresh_token",
	});
}
