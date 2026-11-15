import { ApiError, CliError } from "../errors";
import type { Session } from "../auth/session";

export interface CallOptions {
	params?: Record<string, string>;
	query?: Record<string, string | number | boolean | undefined>;
	body?: unknown;
	signal?: AbortSignal;
}

export interface ClientOptions {
	session: Session;
	fetch?: typeof fetch;
	debug?: boolean;
	log?: (line: string) => void;
}

const TOKEN_PATTERN = /(inst_[A-Za-z0-9]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g;

export function redact(text: string): string {
	return text.replace(TOKEN_PATTERN, "[redacted]");
}

export function fillPath(template: string, params: Record<string, string> = {}): string {
	return template.replace(/\{(\w+)\}/g, (_, key: string) => {
		const value = params[key];
		if (value === undefined) throw new Error(`Missing path parameter ${key} for ${template}`);
		return encodeURIComponent(value);
	});
}

export class ApiClient {
	private readonly session: Session;
	private readonly fetchFn: typeof fetch;
	private readonly debug: boolean;
	private readonly log: (line: string) => void;

	constructor(opts: ClientOptions) {
		this.session = opts.session;
		this.fetchFn = opts.fetch ?? fetch;
		this.debug = opts.debug ?? false;
		this.log = opts.log ?? ((line) => process.stderr.write(`${line}\n`));
	}

	get apiUrl(): string {
		return this.session.apiUrl;
	}

	/** `route` is "METHOD /path/{param}" exactly as in the OpenAPI document. */
	async call<T>(route: string, opts: CallOptions = {}): Promise<T> {
		const space = route.indexOf(" ");
		const method = route.slice(0, space);
		const path = fillPath(route.slice(space + 1), opts.params);
		const res = await this.send(method, path, opts, { accept: "application/json" });
		if (res.status === 204) return undefined as T;
		const text = await res.text();
		if (!text) return undefined as T;
		try {
			return JSON.parse(text) as T;
		} catch {
			throw new CliError(`Unexpected response from the API (${res.status}). Is --api-url right?`);
		}
	}

	/** Opens a streaming GET (Server-Sent Events); the caller reads and closes the body. */
	async stream(path: string, opts: CallOptions = {}): Promise<Response> {
		return this.send("GET", path, opts, { accept: "text/event-stream" }, false);
	}

	private async send(method: string, path: string, opts: CallOptions, headers: Record<string, string>, timeout = true): Promise<Response> {
		const url = new URL(`${this.session.apiUrl}/v1${path}`);
		for (const [key, value] of Object.entries(opts.query ?? {})) {
			if (value !== undefined) url.searchParams.set(key, String(value));
		}

		for (let attempt = 0; ; attempt++) {
			const token = await this.session.accessToken();
			if (!token) throw new CliError("You're not signed in. Run `instant login`, or set INSTANT_TOKEN for CI.", { code: "unauthorized" });
			const reqHeaders: Record<string, string> = { ...headers, "user-agent": this.session.userAgent };
			reqHeaders.authorization = `Bearer ${token}`;
			const org = this.session.organizationHeader();
			if (org) reqHeaders["x-instant-organization"] = org;
			let body: string | undefined;
			if (opts.body !== undefined) {
				body = JSON.stringify(opts.body);
				reqHeaders["content-type"] = "application/json";
			}

			const started = Date.now();
			let res: Response;
			try {
				res = await this.fetchFn(url, {
					method,
					headers: reqHeaders,
					body,
					signal: opts.signal ?? (timeout ? AbortSignal.timeout(60_000) : undefined),
				});
			} catch (error) {
				if ((error as Error).name === "AbortError" && opts.signal?.aborted) throw error;
				const cause = (error as { cause?: { code?: string; message?: string } }).cause;
				throw new CliError(`Can't reach ${url.origin}: ${cause?.code ?? cause?.message ?? (error as Error).message}`, { code: "network" });
			}
			if (this.debug) this.log(redact(`${method} ${url.pathname}${url.search} -> ${res.status} (${Date.now() - started}ms)`));

			if (res.status === 401 && attempt === 0 && (await this.session.refresh())) {
				await res.body?.cancel().catch(() => undefined);
				continue;
			}
			if (!res.ok) throw await toApiError(res);
			return res;
		}
	}
}

export async function toApiError(res: Response): Promise<ApiError> {
	let code = "internal";
	let message = `The API answered ${res.status}.`;
	let dashboardUrl: string | undefined;
	const text = await res.text().catch(() => "");
	try {
		const json = JSON.parse(text) as { error?: { code?: string; message?: string; dashboardUrl?: string } };
		if (json.error) {
			code = json.error.code ?? code;
			message = json.error.message ?? message;
			dashboardUrl = json.error.dashboardUrl;
		}
	} catch {
		if (res.status === 404) message = "Not found. Is --api-url pointing at an Instant API?";
	}
	if (res.status === 401 && code === "unauthorized" && !/instant login/.test(message)) {
		message = `${message} Run \`instant login\`.`;
	}
	return new ApiError(res.status, code, message, dashboardUrl);
}
