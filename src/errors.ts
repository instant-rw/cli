export class CliError extends Error {
	readonly exitCode: number;
	readonly hint?: string;
	readonly dashboardUrl?: string;
	readonly code?: string;

	constructor(message: string, opts: { exitCode?: number; hint?: string; dashboardUrl?: string; code?: string } = {}) {
		super(message);
		this.name = "CliError";
		this.exitCode = opts.exitCode ?? 1;
		this.hint = opts.hint;
		this.dashboardUrl = opts.dashboardUrl;
		this.code = opts.code;
	}
}

export class UsageError extends CliError {
	constructor(message: string, hint?: string) {
		super(message, { exitCode: 2, hint, code: "usage" });
		this.name = "UsageError";
	}
}

export class ApiError extends CliError {
	readonly status: number;

	constructor(status: number, code: string, message: string, dashboardUrl?: string) {
		super(message, { code, dashboardUrl });
		this.name = "ApiError";
		this.status = status;
	}
}
