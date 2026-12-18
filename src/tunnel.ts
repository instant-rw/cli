import { createServer, type Server, type Socket } from "node:net";
import { CliError } from "./errors";

/** The part of the WebSocket API the tunnel uses, so tests can pass a stand-in. */
export interface TunnelSocket {
	binaryType: string;
	send(data: ArrayBufferLike | ArrayBufferView): void;
	close(): void;
	addEventListener(type: "open" | "message" | "close" | "error", listener: (event: { data?: unknown }) => void): void;
}

export interface LocalTunnel {
	port: number;
	close(): Promise<void>;
}

/**
 * Listens on 127.0.0.1 and pipes every connection through a new WebSocket from `open`.
 * Each tunnel carries one connection, so `open` asks the API for a fresh one every time.
 */
export async function startTunnel(open: () => Promise<TunnelSocket>): Promise<LocalTunnel> {
	const sockets = new Set<Socket>();
	const server: Server = createServer((local) => {
		sockets.add(local);
		local.on("close", () => sockets.delete(local));
		pipe(local, open).catch(() => local.destroy());
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve());
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new CliError("Couldn't open a local port for the connection.");
	return {
		port: address.port,
		close: () =>
			new Promise<void>((resolve) => {
				for (const local of sockets) local.destroy();
				server.close(() => resolve());
			}),
	};
}

async function pipe(local: Socket, open: () => Promise<TunnelSocket>): Promise<void> {
	// Bytes the client sends before the tunnel is open wait here.
	local.pause();
	const remote = await open();
	remote.binaryType = "arraybuffer";
	const closed = () => local.destroy();
	remote.addEventListener("message", (event) => {
		const data = event.data;
		if (data instanceof ArrayBuffer) local.write(new Uint8Array(data));
		else if (ArrayBuffer.isView(data)) local.write(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
	});
	remote.addEventListener("close", closed);
	remote.addEventListener("error", closed);
	local.on("data", (chunk: Buffer) => remote.send(chunk));
	local.on("close", () => remote.close());
	local.on("error", () => remote.close());
	local.resume();
}

/** Opens the WebSocket at `url`; the address is a single-use link, so it needs no headers. */
export function openWebSocket(url: string): Promise<TunnelSocket> {
	const Ctor = (globalThis as { WebSocket?: new (url: string) => TunnelSocket }).WebSocket;
	if (!Ctor) {
		throw new CliError("This version of Node can't open the connection.", {
			hint: "Install the CLI with the install script (it bundles what it needs), or use Node 22 or newer. Or turn on public access with `instant db public <name> on`.",
		});
	}
	const socket = new Ctor(url);
	return new Promise((resolve, reject) => {
		socket.addEventListener("open", () => resolve(socket));
		socket.addEventListener("error", () => reject(new CliError("Couldn't reach the database. Check that it is running with `instant db`.")));
	});
}
