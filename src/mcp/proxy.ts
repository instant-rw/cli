import { createInterface } from "node:readline";
import { SseParser } from "../sse";

type JsonRpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: unknown };

export interface ProxyOptions {
	url: string;
	getToken: () => Promise<string | null>;
	/** Called after a 401; returns true when a new token is available. */
	refresh: () => Promise<boolean>;
	organization?: () => string | undefined;
	write: (line: string) => void;
	log: (line: string) => void;
	fetch?: typeof fetch;
	userAgent?: string;
}

const NAMED_METHODS: Record<string, "name" | "uri"> = { "tools/call": "name", "prompts/get": "name", "resources/read": "uri" };

export class McpProxy {
	private protocolVersion?: string;
	private sessionId?: string;
	private readonly fetchFn: typeof fetch;

	constructor(private readonly opts: ProxyOptions) {
		this.fetchFn = opts.fetch ?? fetch;
	}

	/** Handles one stdin line. Never throws: failures become JSON-RPC errors or stderr logs. */
	async handleLine(line: string): Promise<void> {
		const trimmed = line.trim();
		if (!trimmed) return;
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			this.opts.log("Ignored a line that isn't JSON.");
			return;
		}
		const messages = Array.isArray(parsed) ? parsed : [parsed];
		await Promise.all(messages.map((m) => this.forward(m as JsonRpc)));
	}

	private headers(message: JsonRpc, token: string): Record<string, string> {
		const headers: Record<string, string> = {
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"user-agent": this.opts.userAgent ?? "instant-cli-mcp",
		};
		if (this.protocolVersion) headers["mcp-protocol-version"] = this.protocolVersion;
		if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
		const org = this.opts.organization?.();
		if (org) headers["x-instant-organization"] = org;
		if (message.method) {
			headers["mcp-method"] = message.method;
			const field = NAMED_METHODS[message.method];
			const value = field ? message.params?.[field] : undefined;
			if (typeof value === "string") headers["mcp-name"] = value;
		}
		return headers;
	}

	private async forward(message: JsonRpc): Promise<void> {
		const hasId = message.id !== undefined && message.id !== null;
		try {
			let res = await this.post(message);
			if (res.status === 401 && (await this.opts.refresh())) {
				await res.body?.cancel().catch(() => undefined);
				res = await this.post(message);
			}
			const session = res.headers.get("mcp-session-id");
			if (session) this.sessionId = session;
			if (res.status === 202 || res.status === 204) {
				await res.body?.cancel().catch(() => undefined);
				return;
			}
			const type = res.headers.get("content-type") ?? "";
			if (!res.ok && !type.includes("json") && !type.includes("event-stream")) {
				throw new Error(`The MCP server answered ${res.status}${res.status === 401 ? ". Run `instant login`" : ""}.`);
			}
			if (type.includes("event-stream")) await this.readStream(res);
			else this.emitText(await res.text());
		} catch (error) {
			const text = (error as Error).message;
			this.opts.log(text);
			if (hasId) this.opts.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: text } }));
		}
	}

	private async post(message: JsonRpc): Promise<Response> {
		const token = await this.opts.getToken();
		if (!token) throw new Error("Not signed in. Run `instant login`, or set INSTANT_TOKEN.");
		return this.fetchFn(this.opts.url, { method: "POST", headers: this.headers(message, token), body: JSON.stringify(message) });
	}

	private async readStream(res: Response): Promise<void> {
		if (!res.body) return;
		const parser = new SseParser();
		const decoder = new TextDecoder();
		const reader = res.body.getReader();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			for (const event of parser.push(decoder.decode(value, { stream: true }))) this.emitText(event.data);
		}
	}

	private emitText(text: string): void {
		const trimmed = text.trim();
		if (!trimmed) return;
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			this.opts.log("The MCP server sent something that isn't JSON.");
			return;
		}
		for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
			const m = message as JsonRpc;
			const version = m.result?.protocolVersion;
			if (typeof version === "string") this.protocolVersion = version;
			this.opts.write(JSON.stringify(message));
		}
	}
}

/** Reads newline-delimited JSON-RPC from `input` and answers concurrently; resolves when input ends and all requests finished. */
export async function runProxy(proxy: McpProxy, input: NodeJS.ReadableStream): Promise<void> {
	const pending = new Set<Promise<void>>();
	const rl = createInterface({ input, crlfDelay: Infinity });
	rl.on("line", (line) => {
		const p = proxy.handleLine(line).finally(() => pending.delete(p));
		pending.add(p);
	});
	await new Promise<void>((resolve) => rl.once("close", resolve));
	await Promise.all(pending);
}
