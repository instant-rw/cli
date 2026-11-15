import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as tar from "tar";
import { listFiles } from "../src/pack/walk";
import { packFolder } from "../src/pack/pack";
import { CliError } from "../src/errors";

const dirs: string[] = [];
async function project(files: Record<string, string>): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "instant-pack-"));
	dirs.push(root);
	for (const [path, content] of Object.entries(files)) {
		await mkdir(join(root, path, ".."), { recursive: true });
		await writeFile(join(root, path), content);
	}
	return root;
}
afterEach(async () => {
	for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

const names = async (root: string) => (await listFiles(root)).map((f) => f.path);

describe("ignore rules", () => {
	test("always skips .git, node_modules, .instant, .env*, .DS_Store but keeps .env.example", async () => {
		const root = await project({
			"index.js": "1",
			".git/config": "x",
			"node_modules/a/index.js": "x",
			"sub/node_modules/b.js": "x",
			".instant/project.json": "{}",
			".env": "S=1",
			".env.local": "S=1",
			".env.example": "S=",
			".DS_Store": "x",
			"sub/.DS_Store": "x",
		});
		expect(await names(root)).toEqual([".env.example", "index.js"]);
	});

	test("respects root and nested .gitignore and .instantignore", async () => {
		const root = await project({
			".gitignore": "dist/\n*.log\n",
			".instantignore": "secret.txt\n",
			"a.js": "1",
			"debug.log": "x",
			"dist/out.js": "x",
			"secret.txt": "x",
			"pkg/.gitignore": "generated/\n!keep.log\n",
			"pkg/index.js": "1",
			"pkg/generated/g.js": "x",
			"pkg/keep.log": "x",
			"pkg/other.log": "x",
		});
		const got = await names(root);
		expect(got).toContain("a.js");
		expect(got).toContain("pkg/index.js");
		expect(got).not.toContain("debug.log");
		expect(got).not.toContain("dist/out.js");
		expect(got).not.toContain("secret.txt");
		expect(got).not.toContain("pkg/generated/g.js");
		expect(got).not.toContain("pkg/other.log");
	});
});

describe("packFolder", () => {
	test("produces a gzipped tarball with relative paths and a matching sha256", async () => {
		const root = await project({ "index.js": "console.log(1)", "src/a.js": "export {}", ".env": "X=1" });
		const archive = await packFolder(root);
		expect(archive.size).toBe(archive.data.length);
		expect(archive.sha256).toBe(createHash("sha256").update(archive.data).digest("hex"));
		expect(archive.sha256).toMatch(/^[0-9a-f]{64}$/);
		const out = await mkdtemp(join(tmpdir(), "instant-unpack-"));
		dirs.push(out);
		await writeFile(join(out, "a.tgz"), archive.data);
		const listed: string[] = [];
		await tar.list({ file: join(out, "a.tgz"), onReadEntry: (e) => void listed.push(e.path) });
		expect(listed.sort()).toEqual(["index.js", "src/a.js"]);
	});

	test("refuses an archive over the limit and lists the largest files", async () => {
		const noise = Array.from({ length: 4000 }, (_, i) => `${i}:${Math.random()}`).join("\n");
		const root = await project({ "big.bin": noise, "small.txt": "x" });
		try {
			await packFolder(root, 1000);
			throw new Error("should have thrown");
		} catch (error) {
			expect(error).toBeInstanceOf(CliError);
			expect((error as CliError).message).toContain("Largest files");
			expect((error as CliError).message).toContain("big.bin");
		}
	});

	test("fails clearly when nothing is left to upload", async () => {
		const root = await project({ ".env": "x" });
		await expect(packFolder(root)).rejects.toThrow("no files");
	});
});
