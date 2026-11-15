import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, parse, resolve } from "node:path";
import { isGitRepo, isIgnoredByGit } from "./pack/git";

export interface ProjectLink {
	appId: string;
	appSlug: string;
	organizationId: string;
	apiUrl: string;
}

const LINK_PATH = join(".instant", "project.json");

export async function findProject(from: string): Promise<{ dir: string; link: ProjectLink } | undefined> {
	let dir = resolve(from);
	const root = parse(dir).root;
	for (;;) {
		try {
			const link = JSON.parse(await readFile(join(dir, LINK_PATH), "utf8")) as ProjectLink;
			if (link.appSlug || link.appId) return { dir, link };
		} catch {
			// no link here, keep walking up
		}
		if (dir === root) return undefined;
		dir = dirname(dir);
	}
}

export async function writeProject(dir: string, link: ProjectLink): Promise<{ gitignoreUpdated: boolean }> {
	const file = join(dir, LINK_PATH);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, `${JSON.stringify(link, null, 2)}\n`);
	return { gitignoreUpdated: await ensureGitignored(dir) };
}

async function ensureGitignored(dir: string): Promise<boolean> {
	if (!(await isGitRepo(dir))) return false;
	if (await isIgnoredByGit(dir, ".instant")) return false;
	const file = join(dir, ".gitignore");
	let current = "";
	try {
		current = await readFile(file, "utf8");
	} catch {
		// created below
	}
	const prefix = current === "" || current.endsWith("\n") ? "" : "\n";
	await writeFile(file, `${current}${prefix}.instant\n`);
	return true;
}

export async function removeProject(dir: string): Promise<boolean> {
	const { rm } = await import("node:fs/promises");
	const file = join(dir, LINK_PATH);
	try {
		await readFile(file);
	} catch {
		return false;
	}
	await rm(file);
	return true;
}
