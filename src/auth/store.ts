import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { configDir } from "./paths";

export interface StoredUser {
	id?: string;
	name?: string;
	email?: string;
}

export type Credential =
	| { type: "oauth"; accessToken: string; refreshToken: string; expiresAt: number; user?: StoredUser }
	| { type: "token"; token: string; user?: StoredUser };

export type AuthFile = Record<string, Credential>;

export interface Config {
	defaultOrg?: Record<string, string>;
	updateCheck?: { checkedAt: number; latest: string };
}

export function normalizeApiUrl(url: string): string {
	return url.trim().replace(/\/+$/, "");
}

async function readJson<T>(file: string): Promise<T | undefined> {
	try {
		return JSON.parse(await readFile(file, "utf8")) as T;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		if (error instanceof SyntaxError) return undefined;
		throw error;
	}
}

// Written through a temp file so a crash never leaves a half-written credentials file.
async function writeSecret(file: string, value: unknown): Promise<void> {
	await mkdir(dirname(file), { recursive: true, mode: 0o700 });
	const tmp = `${file}.${process.pid}.tmp`;
	await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
	await chmod(tmp, 0o600).catch(() => undefined);
	await rename(tmp, file);
}

export class Store {
	readonly authFile: string;
	readonly configFile: string;

	constructor(dir: string = configDir()) {
		this.authFile = join(dir, "auth.json");
		this.configFile = join(dir, "config.json");
	}

	async readAuth(): Promise<AuthFile> {
		return (await readJson<AuthFile>(this.authFile)) ?? {};
	}

	async getCredential(apiUrl: string): Promise<Credential | undefined> {
		return (await this.readAuth())[normalizeApiUrl(apiUrl)];
	}

	async setCredential(apiUrl: string, credential: Credential): Promise<void> {
		const all = await this.readAuth();
		all[normalizeApiUrl(apiUrl)] = credential;
		await writeSecret(this.authFile, all);
	}

	async removeCredential(apiUrl: string): Promise<boolean> {
		const all = await this.readAuth();
		const key = normalizeApiUrl(apiUrl);
		if (!(key in all)) return false;
		delete all[key];
		if (Object.keys(all).length === 0) await rm(this.authFile, { force: true });
		else await writeSecret(this.authFile, all);
		return true;
	}

	async readConfig(): Promise<Config> {
		return (await readJson<Config>(this.configFile)) ?? {};
	}

	async updateConfig(change: (config: Config) => void): Promise<void> {
		const config = await this.readConfig();
		change(config);
		await mkdir(dirname(this.configFile), { recursive: true });
		await writeFile(this.configFile, `${JSON.stringify(config, null, 2)}\n`);
	}
}
