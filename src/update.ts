import { createHash } from "node:crypto";
import { chmod, mkdtemp, rename, rm, writeFile, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { execFile } from "node:child_process";
import * as tar from "tar";
import type { Store } from "./auth/store";
import { CliError } from "./errors";
import { c } from "./output/colors";
import { GITHUB_REPO, NPM_PACKAGE, VERSION } from "./version";

const DAY_MS = 24 * 60 * 60 * 1000;

export function isStandalone(execPath: string = process.execPath): boolean {
	return !/^(node|bun)(\.exe)?$/i.test(basename(execPath));
}

export function compareVersions(a: string, b: string): number {
	const parse = (v: string) => v.replace(/^v/, "").split("-")[0]?.split(".").map((n) => Number.parseInt(n, 10) || 0) ?? [];
	const pa = parse(a);
	const pb = parse(b);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const d = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (d !== 0) return d < 0 ? -1 : 1;
	}
	return 0;
}

export function assetName(platform: string = process.platform, arch: string = process.arch, musl = false): string {
	const os = platform === "win32" ? "windows" : platform;
	const cpu = arch === "arm64" ? "arm64" : "x64";
	const base = `instant-${os}-${cpu}${os === "linux" && musl ? "-musl" : ""}`;
	return os === "windows" ? `${base}.zip` : `${base}.tar.gz`;
}

function isMusl(): boolean {
	if (process.platform !== "linux") return false;
	const report = process.report?.getReport?.() as { header?: { glibcVersionRuntime?: string } } | undefined;
	return !report?.header?.glibcVersionRuntime;
}

export function parseChecksums(text: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const m = /^([0-9a-fA-F]{64})\s+\*?(\S+)$/.exec(line.trim());
		if (m) out[m[2] as string] = (m[1] as string).toLowerCase();
	}
	return out;
}

export async function latestVersion(standalone: boolean, fetchFn: typeof fetch = fetch): Promise<string> {
	const url = standalone ? `https://api.github.com/repos/${GITHUB_REPO}/releases/latest` : `https://registry.npmjs.org/${NPM_PACKAGE}/latest`;
	const res = await fetchFn(url, { headers: { accept: "application/json", "user-agent": `instant-cli/${VERSION}` }, signal: AbortSignal.timeout(8000) });
	if (!res.ok) throw new CliError(`Couldn't check for updates (${res.status}).`);
	const json = (await res.json()) as { tag_name?: string; version?: string };
	const v = standalone ? json.tag_name : json.version;
	if (!v) throw new CliError("Couldn't read the latest version.");
	return v.replace(/^v/, "");
}

async function download(url: string): Promise<Buffer> {
	const res = await fetch(url, { headers: { "user-agent": `instant-cli/${VERSION}` }, signal: AbortSignal.timeout(120_000) });
	if (!res.ok) throw new CliError(`Download failed (${res.status}): ${url}`);
	return Buffer.from(await res.arrayBuffer());
}

function unzip(archive: string, dest: string): Promise<void> {
	return new Promise((resolve, reject) => {
		execFile("powershell", ["-NoProfile", "-Command", `Expand-Archive -Force -LiteralPath '${archive}' -DestinationPath '${dest}'`], (e) => (e ? reject(e) : resolve()));
	});
}

export async function upgradeStandalone(version: string, exePath: string = process.execPath): Promise<void> {
	const asset = assetName(process.platform, process.arch, isMusl());
	const base = `https://github.com/${GITHUB_REPO}/releases/download/v${version}`;
	const [archive, sums] = await Promise.all([download(`${base}/${asset}`), download(`${base}/checksums.txt`)]);
	const expected = parseChecksums(sums.toString("utf8"))[asset];
	const actual = createHash("sha256").update(archive).digest("hex");
	if (!expected || expected !== actual) throw new CliError(`The downloaded ${asset} failed its checksum check, so nothing was changed.`);

	const work = await mkdtemp(join(tmpdir(), "instant-upgrade-"));
	try {
		const archivePath = join(work, asset);
		await writeFile(archivePath, archive);
		if (asset.endsWith(".zip")) await unzip(archivePath, work);
		else await tar.extract({ file: archivePath, cwd: work });
		const binary = join(work, process.platform === "win32" ? "instant.exe" : "instant");
		// Staged next to the target so the final rename stays on one filesystem and is atomic.
		const staged = join(dirname(exePath), `.instant-new-${process.pid}`);
		await copyFile(binary, staged);
		await chmod(staged, 0o755);
		try {
			if (process.platform === "win32") await rename(exePath, `${exePath}.old`).catch(() => undefined);
			await rename(staged, exePath);
		} catch (error) {
			await rm(staged, { force: true });
			throw error;
		}
	} finally {
		await rm(work, { recursive: true, force: true });
	}
}

/** Prints a short notice when a newer version is known; refreshes the cached check at most once a day. */
export async function updateNotice(store: Store, write: (line: string) => void, opts: { enabled: boolean; now?: number }): Promise<void> {
	if (!opts.enabled) return;
	const now = opts.now ?? Date.now();
	const config = await store.readConfig();
	let latest = config.updateCheck?.latest;
	if (!config.updateCheck || now - config.updateCheck.checkedAt > DAY_MS) {
		try {
			latest = await Promise.race([
				latestVersion(isStandalone()),
				new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 600).unref?.()),
			]);
			await store.updateConfig((cfg) => {
				cfg.updateCheck = { checkedAt: now, latest: latest as string };
			});
		} catch {
			await store.updateConfig((cfg) => {
				cfg.updateCheck = { checkedAt: now, latest: latest ?? VERSION };
			}).catch(() => undefined);
		}
	}
	if (latest && compareVersions(VERSION, latest) < 0) {
		write(c.dim(`A newer version of instant is available (${VERSION} -> ${latest}). Run \`instant upgrade\`.`));
	}
}
