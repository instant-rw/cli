import { readdir, readFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import ignore, { type Ignore } from "ignore";

export const IGNORE_FILES = [".gitignore", ".instantignore"];
const ALWAYS_SKIP_DIRS = new Set([".git", "node_modules", ".instant"]);
const ALWAYS_SKIP_FILES = new Set([".DS_Store"]);

export interface PackFile {
	path: string;
	size: number;
}

interface Scope {
	prefix: string;
	matcher: Ignore;
}

function alwaysSkipped(name: string, isDir: boolean): boolean {
	if (isDir) return ALWAYS_SKIP_DIRS.has(name);
	if (ALWAYS_SKIP_FILES.has(name)) return true;
	return name === ".env" || (name.startsWith(".env.") && name !== ".env.example");
}

async function loadScope(dir: string, prefix: string): Promise<Scope | undefined> {
	const matcher = ignore();
	let found = false;
	for (const name of IGNORE_FILES) {
		try {
			matcher.add(await readFile(join(dir, name), "utf8"));
			found = true;
		} catch {
			// file absent
		}
	}
	return found ? { prefix, matcher } : undefined;
}

function isIgnored(scopes: Scope[], relPath: string, isDir: boolean): boolean {
	for (const scope of scopes) {
		const local = relPath.slice(scope.prefix.length);
		if (scope.matcher.ignores(isDir ? `${local}/` : local)) return true;
	}
	return false;
}

/**
 * Lists the files to upload, relative to `root` with forward slashes. Each directory's own
 * .gitignore and .instantignore apply to everything below it, like git does. Symlinks are skipped.
 */
export async function listFiles(root: string): Promise<PackFile[]> {
	const files: PackFile[] = [];

	async function visit(dir: string, prefix: string, parents: Scope[]): Promise<void> {
		const own = await loadScope(dir, prefix);
		const scopes = own ? [...parents, own] : parents;
		const entries = await readdir(dir, { withFileTypes: true });
		entries.sort((a, b) => (a.name < b.name ? -1 : 1));
		for (const entry of entries) {
			const rel = `${prefix}${entry.name}`;
			if (entry.isDirectory()) {
				if (alwaysSkipped(entry.name, true) || isIgnored(scopes, rel, true)) continue;
				await visit(join(dir, entry.name), `${rel}/`, scopes);
			} else if (entry.isFile()) {
				if (alwaysSkipped(entry.name, false) || isIgnored(scopes, rel, false)) continue;
				const stat = await lstat(join(dir, entry.name));
				files.push({ path: rel, size: stat.size });
			}
		}
	}

	await visit(root, "", []);
	return files;
}
