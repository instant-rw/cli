import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiClient, fillPath, redact } from "../src/api/client";
import { Session } from "../src/auth/session";
import { Store } from "../src/auth/store";
import { ApiError } from "../src/errors";

const dirs: string[] = [];
async function tempStore() {
	const dir = await mkdtemp(join(tmpdir(), "instant-store-"));
	dirs.push(dir);
	return new Store(join(dir, "instant"));
}
afterEach(async () => {
	for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

const API = "http://api.test";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("store", () => {
	test("credentials file is mode 0600, keyed by API URL, and survives a second URL", async () => {
		const store = await tempStore();
		await store.setCredential("https://api.instant.rw/", { type: "token", token: "inst_abc" });
		await store.setCredential("http://localhost:8080", { type: "token", token: "inst_dev" });
		if (process.platform !== "win32") expect((await stat(store.authFile)).mode & 0o777).toBe(0o600);
		expect((await store.getCredential("https://api.instant.rw"))?.type).toBe("token");
		expect(Object.keys(await store.readAuth()).sort()).toEqual(["http://localhost:8080", "https://api.instant.rw"]);
		await store.removeCredential("http://localhost:8080");
		expect(await store.getCredential("http://localhost:8080")).toBeUndefined();
		expect(await store.getCredential("https://api.instant.rw")).toBeDefined();
	});
});

describe("api client", () => {
	test("fills and encodes path parameters", () => {
		expect(fillPath("/apps/{app}/variables/{key}", { app: "a b", key: "K" })).toBe("/apps/a%20b/variables/K");
		expect(() => fillPath("/apps/{app}", {})).toThrow();
	});

	test("redacts tokens", () => {
		expect(redact("Bearer inst_AbC123 and eyJhbGciOi.eyJzdWIiOi.sig_n-1")).toBe("Bearer [redacted] and [redacted]");
	});

	test("an expired access token is refreshed up front and the rotated refresh token is stored", async () => {
		const store = await tempStore();
		await store.setCredential(API, { type: "oauth", accessToken: "old", refreshToken: "rt1", expiresAt: 0 });
		const seen: string[] = [];
		const fetchFn = (async (url: URL | string, init?: RequestInit) => {
			const u = String(url);
			if (u.endsWith("/v1")) return json({ oauth: { issuer: `${API}/api/auth`, cliClientId: "instant-cli", apiResource: `${API}/v1` } });
			if (u.endsWith("/oauth2/token")) return json({ access_token: "fresh", refresh_token: "rt2", expires_in: 3600 });
			seen.push((init?.headers as Record<string, string>).authorization as string);
			return json({ ok: true });
		}) as unknown as typeof fetch;
		const session = new Session({ apiUrl: API, store, env: {}, fetch: fetchFn });
		await new ApiClient({ session, fetch: fetchFn }).call("GET /me");
		expect(seen).toEqual(["Bearer fresh"]);
		const saved = await store.getCredential(API);
		expect(saved?.type === "oauth" && saved.refreshToken).toBe("rt2");
	});

	test("a 401 refreshes once and retries; a second 401 surfaces", async () => {
		const store = await tempStore();
		await store.setCredential(API, { type: "oauth", accessToken: "stale", refreshToken: "rt1", expiresAt: Date.now() + 3_600_000 });
		let refreshes = 0;
		const apiAuths: string[] = [];
		const fetchFn = (async (url: URL | string, init?: RequestInit) => {
			const u = String(url);
			if (u.endsWith("/v1")) return json({ oauth: { issuer: `${API}/api/auth`, cliClientId: "instant-cli", apiResource: `${API}/v1` } });
			if (u.endsWith("/oauth2/token")) {
				refreshes++;
				return json({ access_token: "good", refresh_token: "rt2", expires_in: 3600 });
			}
			const auth = (init?.headers as Record<string, string>).authorization as string;
			apiAuths.push(auth);
			return auth === "Bearer good" ? json({ user: 1 }) : json({ error: { code: "unauthorized", message: "expired" } }, 401);
		}) as unknown as typeof fetch;
		const session = new Session({ apiUrl: API, store, env: {}, fetch: fetchFn });
		const result = await new ApiClient({ session, fetch: fetchFn }).call<{ user: number }>("GET /me");
		expect(result.user).toBe(1);
		expect(apiAuths).toEqual(["Bearer stale", "Bearer good"]);
		expect(refreshes).toBe(1);
	});

	test("API tokens are never refreshed; errors carry code, message and dashboard link", async () => {
		const fetchFn = (async () =>
			json({ error: { code: "plan_limit", message: "Upgrade to add more apps.", dashboardUrl: "https://app.test/billing" } }, 403)) as unknown as typeof fetch;
		const session = new Session({ apiUrl: API, store: await tempStore(), env: { INSTANT_TOKEN: "inst_x" }, fetch: fetchFn });
		const error = (await new ApiClient({ session, fetch: fetchFn }).call("POST /apps", { body: {} }).catch((e: unknown) => e)) as ApiError;
		expect(error).toBeInstanceOf(ApiError);
		expect(error.code).toBe("plan_limit");
		expect(error.dashboardUrl).toBe("https://app.test/billing");
	});

	test("sends the organization header for browser sign-ins only", async () => {
		const store = await tempStore();
		await store.setCredential(API, { type: "oauth", accessToken: "t", refreshToken: "r", expiresAt: Date.now() + 3_600_000 });
		const headers: Array<Record<string, string>> = [];
		const fetchFn = (async (_u: URL | string, init?: RequestInit) => {
			headers.push(init?.headers as Record<string, string>);
			return json({});
		}) as unknown as typeof fetch;
		const oauth = new Session({ apiUrl: API, store, env: {}, fetch: fetchFn, organization: "acme" });
		await oauth.stored();
		await new ApiClient({ session: oauth, fetch: fetchFn }).call("GET /me");
		const token = new Session({ apiUrl: API, store, env: { INSTANT_TOKEN: "inst_x" }, fetch: fetchFn, organization: "acme" });
		await new ApiClient({ session: token, fetch: fetchFn }).call("GET /me");
		expect(headers[0]?.["x-instant-organization"]).toBe("acme");
		expect(headers[1]?.["x-instant-organization"]).toBeUndefined();
	});

	test("without credentials it asks the user to log in", async () => {
		const session = new Session({ apiUrl: API, store: await tempStore(), env: {}, fetch: (async () => json({})) as unknown as typeof fetch });
		await expect(new ApiClient({ session }).call("GET /me")).rejects.toThrow("instant login");
	});
});
