import { createHash } from "node:crypto";
import * as tar from "tar";
import { CliError } from "../errors";
import { bytes as formatBytes } from "../output/format";
import { listFiles, type PackFile } from "./walk";

export const MAX_ARCHIVE_BYTES = 104_857_600;

export interface Archive {
	data: Buffer;
	size: number;
	sha256: string;
	files: PackFile[];
}

export function largestFiles(files: PackFile[], count = 8): PackFile[] {
	return [...files].sort((a, b) => b.size - a.size).slice(0, count);
}

export function tooLargeError(size: number, files: PackFile[], limit = MAX_ARCHIVE_BYTES): CliError {
	const list = largestFiles(files)
		.map((f) => `  ${formatBytes(f.size).padStart(9)}  ${f.path}`)
		.join("\n");
	return new CliError(
		`The archive is ${formatBytes(size)}, over the ${formatBytes(limit)} limit.\nLargest files:\n${list}`,
		{ hint: "Add large files or folders to .instantignore (same syntax as .gitignore) and try again.", code: "too_large" },
	);
}

export async function packFolder(root: string, limit = MAX_ARCHIVE_BYTES): Promise<Archive> {
	const files = await listFiles(root);
	if (files.length === 0) throw new CliError("There are no files to upload in this folder (everything is ignored or the folder is empty).");

	const stream = tar.create({ gzip: { level: 6 }, cwd: root, portable: true, noDirRecurse: true }, files.map((f) => f.path));
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of stream as AsyncIterable<Buffer>) {
		chunks.push(chunk);
		size += chunk.length;
		// Stop early: compressing the rest of a huge folder only to refuse it wastes time.
		if (size > limit) throw tooLargeError(size, files, limit);
	}
	const data = Buffer.concat(chunks);
	return { data, size: data.length, sha256: createHash("sha256").update(data).digest("hex"), files };
}
