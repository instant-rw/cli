import pc from "picocolors";

export const c = pc;

const STATUS_COLOR: Record<string, (s: string) => string> = {
	active: pc.green,
	running: pc.green,
	ready: pc.green,
	verified: pc.green,
	succeeded: pc.green,
	building: pc.yellow,
	deploying: pc.yellow,
	queued: pc.yellow,
	creating: pc.yellow,
	pending: pc.yellow,
	issuing: pc.yellow,
	starting: pc.yellow,
	unhealthy: pc.red,
	failed: pc.red,
	error: pc.red,
	cancelled: pc.dim,
	superseded: pc.dim,
	paused: pc.dim,
	stopped: pc.dim,
};

export function status(value: string | null | undefined): string {
	if (!value) return pc.dim("-");
	return (STATUS_COLOR[value] ?? ((s: string) => s))(value);
}
