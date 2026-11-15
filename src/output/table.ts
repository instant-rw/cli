import { c } from "./colors";

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

export function visibleLength(s: string): number {
	return s.replace(ANSI, "").length;
}

function truncate(s: string, max: number): string {
	if (visibleLength(s) <= max) return s;
	const plain = s.replace(ANSI, "");
	return `${plain.slice(0, Math.max(1, max - 1))}…`;
}

export interface TableOptions {
	maxCell?: number;
}

export function table(headers: string[], rows: string[][], opts: TableOptions = {}): string {
	const maxCell = opts.maxCell ?? 60;
	const cells = rows.map((row) => row.map((cell) => truncate(cell, maxCell)));
	const widths = headers.map((h, i) => Math.max(visibleLength(h), ...cells.map((r) => visibleLength(r[i] ?? ""))));
	const line = (row: string[], style: (s: string) => string = (s) => s) =>
		row
			.map((cell, i) => {
				const pad = " ".repeat(Math.max(0, (widths[i] ?? 0) - visibleLength(cell)));
				return i === row.length - 1 ? style(cell) : style(cell) + pad;
			})
			.join("  ")
			.trimEnd();
	const headerLine = headers
		.map((h, i) => (i === headers.length - 1 ? c.dim(h) : c.dim(h) + " ".repeat((widths[i] ?? 0) - h.length)))
		.join("  ")
		.trimEnd();
	return [headerLine, ...cells.map((r) => line(r))].join("\n");
}

export function keyValues(pairs: Array<[string, string | null | undefined]>): string {
	const shown = pairs.filter((p): p is [string, string] => p[1] !== null && p[1] !== undefined && p[1] !== "");
	const width = Math.max(0, ...shown.map(([k]) => k.length));
	return shown.map(([k, v]) => `${c.dim(k.padEnd(width))}  ${v}`).join("\n");
}
