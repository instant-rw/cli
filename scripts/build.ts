import { chmod } from "node:fs/promises";

const result = await Bun.build({
	entrypoints: ["src/index.ts"],
	outdir: "dist",
	naming: "instant.js",
	target: "node",
	format: "esm",
	minify: false,
	banner: "#!/usr/bin/env node",
});
if (!result.success) {
	for (const log of result.logs) console.error(log);
	process.exit(1);
}
await chmod("dist/instant.js", 0o755);
console.log("dist/instant.js");
