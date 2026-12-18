import { afterEach, describe, expect, test } from "bun:test";
import { connect } from "node:net";
import { localUrl } from "../src/commands/db";
import { startTunnel, type LocalTunnel, type TunnelSocket } from "../src/tunnel";

type Listener = (event: { data?: unknown }) => void;

class FakeSocket implements TunnelSocket {
	binaryType = "blob";
	sent: Buffer[] = [];
	closed = false;
	private listeners = new Map<string, Listener[]>();

	send(data: ArrayBufferLike | ArrayBufferView) {
		this.sent.push(Buffer.from(ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)));
	}
	close() {
		this.closed = true;
	}
	addEventListener(type: string, listener: Listener) {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
	}
	emit(type: string, event: { data?: unknown } = {}) {
		for (const listener of this.listeners.get(type) ?? []) listener(event);
	}
}

function until(check: () => boolean): Promise<void> {
	return new Promise((resolve, reject) => {
		const started = Date.now();
		const tick = () => (check() ? resolve() : Date.now() - started > 2000 ? reject(new Error("timed out")) : setTimeout(tick, 5));
		tick();
	});
}

describe("local tunnel", () => {
	let tunnel: LocalTunnel | undefined;
	afterEach(async () => {
		await tunnel?.close();
		tunnel = undefined;
	});

	test("carries bytes both ways and opens one socket per connection", async () => {
		const sockets: FakeSocket[] = [];
		tunnel = await startTunnel(async () => {
			const socket = new FakeSocket();
			sockets.push(socket);
			return socket;
		});

		const client = connect(tunnel.port, "127.0.0.1");
		const received: Buffer[] = [];
		client.on("data", (chunk: Buffer) => received.push(chunk));
		client.write("hello");
		await until(() => sockets[0]?.sent.length === 1);
		expect(sockets[0]?.binaryType).toBe("arraybuffer");
		expect(sockets[0]?.sent[0]?.toString()).toBe("hello");

		sockets[0]?.emit("message", { data: new TextEncoder().encode("world").buffer });
		await until(() => received.length === 1);
		expect(received[0]?.toString()).toBe("world");

		const second = connect(tunnel.port, "127.0.0.1");
		second.write("again");
		await until(() => sockets.length === 2);
		expect(sockets).toHaveLength(2);

		sockets[0]?.emit("close");
		await until(() => client.destroyed);
		client.destroy();
		second.destroy();
	});

	test("closing the local connection closes the remote one", async () => {
		const socket = new FakeSocket();
		tunnel = await startTunnel(async () => socket);
		const client = connect(tunnel.port, "127.0.0.1");
		client.write("x");
		await until(() => socket.sent.length === 1);
		client.destroy();
		await until(() => socket.closed);
	});
});

describe("localUrl", () => {
	test("points the private connection string at the local end", () => {
		expect(localUrl("postgresql://app:p%40ss@main.internal:5432/app", 50123)).toBe("postgresql://app:p%40ss@127.0.0.1:50123/app");
		expect(localUrl("redis://default:secret@cache.internal:6379", 50124)).toBe("redis://default:secret@127.0.0.1:50124");
	});
});
