// A stand-in hc-inbox server on a Unix socket of its own, as 0.8 or 0.7 answers.

import { once } from "node:events";
import { rm } from "node:fs/promises";
import http from "node:http";
import type { Counts, HistoryEntry, Message } from "../types.ts";

export type Version = "0.7.0" | "0.8.0";

export class HcServer {
	readonly socket: string;
	readonly version: Version;
	messages: Message[] = [];
	/** The requests so far, by path and query. */
	requests: string[] = [];
	readonly streams = new Set<http.ServerResponse>();
	/** Holds the lists back until it resolves. */
	gate: Promise<void> | undefined;
	#events: { readonly seq: number; readonly text: string }[] = [];
	#server: http.Server | undefined;

	constructor(socket: string, version: Version) {
		this.socket = socket;
		this.version = version;
	}

	get seq(): number {
		return this.#events.at(-1)?.seq ?? 0;
	}

	async listen(): Promise<void> {
		this.#server = http.createServer((request, response) => void this.#answer(request, response));
		this.#server.listen(this.socket);
		await once(this.#server, "listening");
	}

	async stop(): Promise<void> {
		const server = this.#server;
		if (server === undefined) return;
		this.#server = undefined;
		const closed = once(server, "close");
		server.close();
		server.closeAllConnections();
		await closed;
		await rm(this.socket, { force: true });
	}

	dropStreams(): void {
		for (const stream of this.streams) stream.end();
	}

	/** Stores `message` after `change`, and streams it. */
	put(message: Message, change: Partial<HistoryEntry> = {}): void {
		const entry = { at: message.updated, version: message.version, event: "updated", ...change };
		const before = this.messages.find(({ id }) => id === message.id);
		const stored = { ...message, history: [...(before?.history ?? []), entry] };
		this.messages = [stored, ...this.messages.filter(({ id }) => id !== message.id)];
		const more = { kind: "message", counts: this.#counts(), previous_status: before?.status };
		this.#stream("message", { ...(this.version === "0.8.0" ? more : {}), change: entry, message: stored });
	}

	/** Deletes messages for good, of which 0.7 tells nothing. */
	purge(...ids: string[]): void {
		this.messages = this.messages.filter(({ id }) => !ids.includes(id));
		if (this.version === "0.7.0") return;
		this.#stream("purged", { kind: "purged", counts: this.#counts(), at: new Date().toISOString(), ids });
	}

	#counts(): Counts {
		const of = (status: string) => this.messages.filter((message) => message.status === status);
		const counts = {
			new: of("new").length,
			triage: of("triage").length,
			pending: of("pending").length,
			done: of("done").length,
		};
		if (this.version === "0.7.0") return counts;
		return { ...counts, waiting: of("pending").filter((message) => !message.linear?.linked).length };
	}

	#stream(event: string, data: object): void {
		const seq = this.seq + 1;
		const text = `event: ${event}\nid: ${seq}\ndata: ${JSON.stringify({ seq, ...data })}\n\n`;
		this.#events.push({ seq, text });
		for (const stream of this.streams) stream.write(text);
	}

	async #answer(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
		this.requests.push(request.url!);
		const { pathname, searchParams } = new URL(request.url!, "http://hc");
		const json = (status: number, body: unknown) => {
			response.writeHead(status, { "content-type": "application/json" });
			response.end(JSON.stringify(body));
		};
		if (this.version === "0.7.0" && searchParams.has("omit_payload")) {
			json(400, { error: "unknown field `omit_payload`" });
			return;
		}
		if (pathname === "/v1/health") {
			json(200, {
				version: this.version,
				last_seq: this.seq,
				counts: this.#counts(),
				linear: true,
				linear_projects: [],
			});
		} else if (pathname === "/v1/messages") {
			await this.gate;
			json(200, { messages: this.messages.filter(({ status }) => status === searchParams.get("status")) });
		} else if (pathname === "/v1/events") {
			response.writeHead(200, { "content-type": "text/event-stream" });
			response.write(": keepalive\n\n");
			for (const { seq, text } of this.#events) if (seq > Number(searchParams.get("after"))) response.write(text);
			this.streams.add(response);
			response.on("close", () => this.streams.delete(response));
		} else {
			const id = decodeURIComponent(pathname.slice("/v1/messages/".length));
			const message = this.messages.find((entry) => entry.id === id);
			json(message === undefined ? 404 : 200, message ?? { error: "no such message" });
		}
	}
}
