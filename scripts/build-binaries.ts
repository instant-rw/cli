import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const TARGETS: Array<{ bun: string; name: string }> = [
	{ bun: "bun-darwin-arm64", name: "instant-darwin-arm64" },
	{ bun: "bun-darwin-x64", name: "instant-darwin-x64" },
	{ bun: "bun-linux-x64", name: "instant-linux-x64" },
	{ bun: "bun-linux-arm64", name: "instant-linux-arm64" },
	{ bun: "bun-linux-x64-musl", name: "instant-linux-x64-musl" },
	{ bun: "bun-linux-arm64-musl", name: "instant-linux-arm64-musl" },
	{ bun: "bun-windows-x64", name: "instant-windows-x64" },
];

const only = process.argv.slice(2);
const targets = only.length ? TARGETS.filter((t) => only.includes(t.bun)) : TARGETS;
const out = "dist/bin";
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const sums: string[] = [];
for (const target of targets) {
	const windows = target.bun.includes("windows");
	const dir = join(out, target.name);
	await mkdir(dir, { recursive: true });
	const exe = join(dir, windows ? "instant.exe" : "instant");
	const build = Bun.spawnSync(["bun", "build", "--compile", "--minify", `--target=${target.bun}`, "src/index.ts", "--outfile", exe], { stdio: ["inherit", "inherit", "inherit"] });
	if (build.exitCode !== 0) process.exit(build.exitCode ?? 1);

	const archive = `${target.name}${windows ? ".zip" : ".tar.gz"}`;
	const pack = windows
		? Bun.spawnSync(["zip", "-j", "-q", join("..", archive), "instant.exe"], { cwd: dir })
		: Bun.spawnSync(["tar", "-czf", join("..", archive), "instant"], { cwd: dir });
	if (pack.exitCode !== 0) process.exit(pack.exitCode ?? 1);
	await rm(dir, { recursive: true, force: true });
	const hash = createHash("sha256").update(await readFile(join(out, archive))).digest("hex");
	sums.push(`${hash}  ${archive}`);
	console.log(archive);
}
await writeFile(join(out, "checksums.txt"), `${sums.join("\n")}\n`);
