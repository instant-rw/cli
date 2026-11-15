import { execFile } from "node:child_process";

function git(cwd: string, args: string[]): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile("git", args, { cwd, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
			resolve(error ? undefined : stdout.toString());
		});
	});
}

export async function isGitRepo(dir: string): Promise<boolean> {
	return (await git(dir, ["rev-parse", "--is-inside-work-tree"]))?.trim() === "true";
}

export async function isIgnoredByGit(dir: string, path: string): Promise<boolean> {
	return new Promise((resolve) => {
		execFile("git", ["check-ignore", "-q", path], { cwd: dir }, (error) => resolve(!error));
	});
}

export interface GitInfo {
	sha: string;
	branch: string;
	dirty: boolean;
}

export async function gitInfo(dir: string): Promise<GitInfo | undefined> {
	if (!(await isGitRepo(dir))) return undefined;
	const sha = (await git(dir, ["rev-parse", "HEAD"]))?.trim();
	if (!sha) return undefined;
	const branch = (await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]))?.trim() ?? "";
	const status = (await git(dir, ["status", "--porcelain"])) ?? "";
	return { sha, branch, dirty: status.trim().length > 0 };
}
