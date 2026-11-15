import { describe, expect, test } from "bun:test";
import { formatUserCode, pollDeviceToken, refreshTokens, requestDeviceCode, revokeRefreshToken, type DeviceCode } from "../src/auth/oauth";

const cfg = { issuer: "https://api.test/api/auth", clientId: "instant-cli", resource: "https://api.test/v1" };
const device: DeviceCode = { device_code: "dc", user_code: "ABCD1234", verification_uri: "https://app.test/device", expires_in: 600, interval: 5 };

function scripted(responses: Array<{ status?: number; json: unknown }>) {
	const calls: Array<{ url: string; body: URLSearchParams }> = [];
	const fn = (async (url: string, init: RequestInit) => {
		calls.push({ url, body: new URLSearchParams(init.body as string) });
		const next = responses.shift();
		if (!next) throw new Error("unexpected extra request");
		return new Response(JSON.stringify(next.json), { status: next.status ?? 200, headers: { "content-type": "application/json" } });
	}) as unknown as typeof fetch;
	return { fn, calls };
}

describe("device login", () => {
	test("formats the user code", () => {
		expect(formatUserCode("abcd1234")).toBe("ABCD-1234");
	});

	test("requests a code with form encoding", async () => {
		const { fn, calls } = scripted([{ json: device }]);
		await requestDeviceCode(cfg, undefined, fn);
		expect(calls[0]?.url).toBe(`${cfg.issuer}/device/code`);
		expect(calls[0]?.body.get("client_id")).toBe("instant-cli");
		expect(calls[0]?.body.get("scope")).toContain("offline_access");
		expect(calls[0]?.body.get("resource")).toBe(cfg.resource);
	});

	test("keeps waiting on pending, adds 5 seconds on slow_down, then succeeds", async () => {
		const { fn, calls } = scripted([
			{ status: 400, json: { error: "authorization_pending" } },
			{ status: 400, json: { error: "slow_down" } },
			{ status: 400, json: { error: "authorization_pending" } },
			{ json: { access_token: "at", refresh_token: "rt", expires_in: 3600, token_type: "Bearer" } },
		]);
		const sleeps: number[] = [];
		const tokens = await pollDeviceToken(cfg, device, { fetch: fn, sleep: async (ms) => void sleeps.push(ms), now: () => 1_000 });
		expect(sleeps).toEqual([5000, 5000, 10000, 10000]);
		expect(tokens).toEqual({ accessToken: "at", refreshToken: "rt", expiresAt: 1_000 + 3_600_000 });
		expect(calls[0]?.body.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:device_code");
		expect(calls[0]?.body.get("device_code")).toBe("dc");
	});

	test("stops with a clear message on access_denied", async () => {
		const { fn } = scripted([{ status: 400, json: { error: "access_denied" } }]);
		await expect(pollDeviceToken(cfg, device, { fetch: fn, sleep: async () => {} })).rejects.toThrow("denied");
	});

	test("stops on expired_token and when the code's lifetime passes", async () => {
		const a = scripted([{ status: 400, json: { error: "expired_token" } }]);
		await expect(pollDeviceToken(cfg, device, { fetch: a.fn, sleep: async () => {} })).rejects.toThrow("expired");
		let t = 0;
		const b = scripted([]);
		await expect(pollDeviceToken(cfg, device, { fetch: b.fn, sleep: async () => void (t += 1_000_000), now: () => t })).rejects.toThrow("expired");
	});
});

describe("refresh and revoke", () => {
	test("refresh sends the refresh grant and returns the rotated token", async () => {
		const { fn, calls } = scripted([{ json: { access_token: "new", refresh_token: "rotated", expires_in: 100 } }]);
		const tokens = await refreshTokens(cfg, "old", fn, () => 0);
		expect(tokens).toEqual({ accessToken: "new", refreshToken: "rotated", expiresAt: 100_000 });
		expect(calls[0]?.body.get("grant_type")).toBe("refresh_token");
		expect(calls[0]?.body.get("refresh_token")).toBe("old");
	});

	test("a rejected refresh tells the user to log in again", async () => {
		const { fn } = scripted([{ status: 400, json: { error: "invalid_grant" } }]);
		await expect(refreshTokens(cfg, "old", fn)).rejects.toThrow("instant login");
	});

	test("revoke posts the refresh token", async () => {
		const { fn, calls } = scripted([{ json: {} }]);
		await revokeRefreshToken(cfg, "rt", fn);
		expect(calls[0]?.url).toBe(`${cfg.issuer}/oauth2/revoke`);
		expect(calls[0]?.body.get("token_type_hint")).toBe("refresh_token");
	});
});
