export interface SseEvent {
	event: string;
	data: string;
	id?: string;
}

/** Incremental Server-Sent Events parser: feed it text chunks of any size. */
export class SseParser {
	private buffer = "";
	private data: string[] = [];
	private event = "";
	private id: string | undefined;
	private first = true;
	private pendingCr = false;

	push(chunk: string): SseEvent[] {
		let text = chunk;
		if (this.first && text.length > 0) {
			this.first = false;
			if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
		}
		// A "\r" at the end of the previous chunk may be the first half of "\r\n".
		if (this.pendingCr) {
			this.pendingCr = false;
			if (text.startsWith("\n")) text = text.slice(1);
		}
		this.buffer += text;
		const events: SseEvent[] = [];
		let start = 0;
		for (let i = 0; i < this.buffer.length; i++) {
			const ch = this.buffer[i];
			if (ch !== "\n" && ch !== "\r") continue;
			if (ch === "\r") {
				if (i + 1 === this.buffer.length) {
					this.pendingCr = true;
				} else if (this.buffer[i + 1] === "\n") {
					this.handleLine(this.buffer.slice(start, i), events);
					i++;
					start = i + 1;
					continue;
				}
			}
			this.handleLine(this.buffer.slice(start, i), events);
			start = i + 1;
		}
		this.buffer = this.buffer.slice(start);
		return events;
	}

	private handleLine(line: string, events: SseEvent[]): void {
		if (line === "") {
			if (this.data.length > 0) events.push({ event: this.event || "message", data: this.data.join("\n"), id: this.id });
			this.data = [];
			this.event = "";
			return;
		}
		if (line.startsWith(":")) return;
		const colon = line.indexOf(":");
		const field = colon === -1 ? line : line.slice(0, colon);
		let value = colon === -1 ? "" : line.slice(colon + 1);
		if (value.startsWith(" ")) value = value.slice(1);
		if (field === "data") this.data.push(value);
		else if (field === "event") this.event = value;
		else if (field === "id") this.id = value;
	}
}

export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
	const parser = new SseParser();
	const decoder = new TextDecoder();
	const reader = body.getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			for (const event of parser.push(decoder.decode(value, { stream: true }))) yield event;
		}
		for (const event of parser.push(decoder.decode())) yield event;
	} finally {
		reader.releaseLock();
	}
}
