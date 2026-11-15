import type { LogLine } from "../api/types";
import { c } from "./colors";
import { clock } from "./format";
import type { Ui } from "./ui";

export function formatLogLine(line: LogLine): string {
	const message = line.message.replace(/\s+$/, "");
	const text = line.level === "error" ? c.red(message) : message;
	return `${c.dim(clock(line.timestamp))}  ${text}`;
}

export function printLogLine(ui: Ui, line: LogLine): void {
	ui.log(formatLogLine(line));
}
