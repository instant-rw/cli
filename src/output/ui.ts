import { CliError } from "../errors";
import { c } from "./colors";

export interface UiOptions {
	json: boolean;
	yes: boolean;
	stdout?: NodeJS.WritableStream;
	stderr?: NodeJS.WritableStream;
	stdinIsTTY?: boolean;
	stdoutIsTTY?: boolean;
	env?: NodeJS.ProcessEnv;
}

export class Ui {
	readonly json: boolean;
	readonly yes: boolean;
	private readonly stdout: NodeJS.WritableStream;
	private readonly stderr: NodeJS.WritableStream;
	readonly interactive: boolean;

	constructor(opts: UiOptions) {
		this.json = opts.json;
		this.yes = opts.yes;
		this.stdout = opts.stdout ?? process.stdout;
		this.stderr = opts.stderr ?? process.stderr;
		const env = opts.env ?? process.env;
		const stdinTty = opts.stdinIsTTY ?? Boolean(process.stdin.isTTY);
		const stdoutTty = opts.stdoutIsTTY ?? Boolean(process.stdout.isTTY);
		this.interactive = stdinTty && stdoutTty && !opts.yes && !opts.json && !env.CI;
	}

	/** Machine-readable result: the only thing --json writes to stdout. */
	data(value: unknown): void {
		this.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
	}

	/** Raw value for scripts, such as a connection string. */
	raw(text: string): void {
		this.stdout.write(`${text}\n`);
	}

	/** Human text. With --json it moves to stderr so stdout stays parseable. */
	log(text = ""): void {
		(this.json ? this.stderr : this.stdout).write(`${text}\n`);
	}

	warn(text: string): void {
		this.stderr.write(`${c.yellow("warning:")} ${text}\n`);
	}

	hint(text: string): void {
		this.log(c.dim(text));
	}

	/** Throws when a prompt would be needed but cannot be shown. */
	requireInteractive(what: string, flag: string): void {
		if (this.interactive) return;
		throw new CliError(`${what} Pass ${flag} instead.`, { code: "needs_input" });
	}
}
