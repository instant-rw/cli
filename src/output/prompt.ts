import * as clack from "@clack/prompts";
import { CliError } from "../errors";

const io = { output: process.stderr };

function unwrap<T>(value: unknown): T {
	if (clack.isCancel(value)) {
		clack.cancel("Cancelled.");
		throw new CliError("Cancelled.", { exitCode: 130 });
	}
	return value as T;
}

export async function select<T extends string>(message: string, options: Array<{ value: T; label: string; hint?: string }>): Promise<T> {
	return unwrap(await clack.select<T>({ message, options: options as never, ...io }));
}

export async function confirm(message: string, initial = false): Promise<boolean> {
	return unwrap(await clack.confirm({ message, initialValue: initial, ...io }));
}

export async function text(message: string, opts: { placeholder?: string; initial?: string; validate?: (v: string) => string | undefined } = {}): Promise<string> {
	return unwrap(
		await clack.text({
			message,
			placeholder: opts.placeholder,
			initialValue: opts.initial,
			validate: opts.validate ? (v) => opts.validate?.(v ?? "") : undefined,
			...io,
		}),
	);
}

export function spinner() {
	return clack.spinner({ output: process.stderr });
}
