// The server facet's side of hc-inbox: the same HTTP API over its Unix socket (or HC_INBOX_URL) that the TUI and CLI
// speak, plus the read-only bits a browser review needs (a file or folder, a git diff, the message's body document).

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type {
	Address,
	Answer,
	Counts,
	FileEntry,
	Health,
	Message,
	ReviewRequest,
	ReviewView,
	Snapshot,
} from "./types.ts";

const CONFIG_CACHE_MS = 5_000;
const TEXT_LIMIT = 400_000;
const DIFF_LIMIT = 500_000;
const LIST_LIMIT = 300;
const MAX_EXEC_BUFFER = 64 * 1024 * 1024;

type Endpoint =
	| { kind: "unix"; socketPath: string }
	| { kind: "tcp"; hostname: string; port: number; token: string | undefined };

type Config = { text: string; at: number };
let cachedConfig: Config | undefined;

function configDir(): string {
	const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
	return path.join(base, "hc-inbox");
}

async function serverConfigText(): Promise<string> {
	const now = Date.now();
	if (cachedConfig !== undefined && now - cachedConfig.at < CONFIG_CACHE_MS) return cachedConfig.text;
	let text = "";
	try {
		text = await readFile(path.join(configDir(), "server.toml"), "utf8");
	} catch {
		text = "";
	}
	cachedConfig = { text, at: now };
	return text;
}

function tomlString(text: string, key: string): string | undefined {
	const match = new RegExp(`^\\s*${key}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`, "m").exec(text);
	if (match === null) return undefined;
	try {
		return JSON.parse(`"${match[1]}"`) as string;
	} catch {
		return match[1];
	}
}

function expandHome(value: string): string {
	if (value === "~") return os.homedir();
	if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
	return value;
}

async function endpoint(): Promise<Endpoint> {
	const url = process.env.HC_INBOX_URL;
	if (url !== undefined && url !== "") {
		const parsed = new URL(url);
		return {
			kind: "tcp",
			hostname: parsed.hostname,
			port: Number(parsed.port || 80),
			token: process.env.HC_INBOX_TOKEN || undefined,
		};
	}
	const fromEnv = process.env.HC_INBOX_SOCKET;
	if (fromEnv !== undefined && fromEnv !== "") return { kind: "unix", socketPath: fromEnv };
	const config = await serverConfigText();
	const configured = tomlString(config, "socket");
	if (configured !== undefined && configured !== "") {
		return { kind: "unix", socketPath: expandHome(configured) };
	}
	const dir =
		process.env.XDG_RUNTIME_DIR && process.env.XDG_RUNTIME_DIR !== ""
			? process.env.XDG_RUNTIME_DIR
			: process.platform === "darwin"
				? path.join(os.homedir(), "Library", "Caches")
				: process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
	return { kind: "unix", socketPath: path.join(dir, "hc-inbox", "server.sock") };
}

type ApiReply = { status: number; body: unknown };

async function apiRequest(method: string, route: string, body?: unknown): Promise<ApiReply> {
	const target = await endpoint();
	const payload = body === undefined ? undefined : JSON.stringify(body);
	const headers: Record<string, string> = { accept: "application/json" };
	if (payload !== undefined) {
		headers["content-type"] = "application/json";
		headers["content-length"] = String(Buffer.byteLength(payload));
	}
	if (target.kind === "tcp" && target.token !== undefined) headers.authorization = `Bearer ${target.token}`;
	const options: http.RequestOptions =
		target.kind === "unix"
			? { socketPath: target.socketPath, path: route, method, headers }
			: { hostname: target.hostname, port: target.port, path: route, method, headers };
	return new Promise((resolve, reject) => {
		const request = http.request(options, (response) => {
			const chunks: Buffer[] = [];
			response.on("data", (chunk: Buffer) => chunks.push(chunk));
			response.on("end", () => {
				const text = Buffer.concat(chunks).toString("utf8");
				let parsed: unknown;
				if (text.trim() !== "") {
					try {
						parsed = JSON.parse(text);
					} catch {
						parsed = text;
					}
				}
				resolve({ status: response.statusCode ?? 0, body: parsed });
			});
		});
		request.setTimeout(30_000, () => request.destroy(new Error("hc-inbox did not answer within 30s")));
		request.on("error", (error) =>
			reject(
				new Error(
					`cannot reach hc-inbox: ${error.message}${target.kind === "tcp" ? ` (${target.hostname}:${target.port})` : ""}`,
				),
			),
		);
		if (payload !== undefined) request.write(payload);
		request.end();
	});
}

async function api(method: string, route: string, body?: unknown): Promise<unknown> {
	const reply = await apiRequest(method, route, body);
	if (reply.status >= 400) {
		const errorBody = reply.body as { error?: string; current?: Message } | undefined;
		const base = errorBody?.error ?? `hc-inbox answered ${reply.status}`;
		const current = errorBody?.current;
		throw new Error(current?.version !== undefined ? `${base} (now version ${current.version})` : base);
	}
	return reply.body;
}

function messagePath(id: string, suffix = ""): string {
	return `/v1/messages/${encodeURIComponent(id)}${suffix}`;
}

export async function snapshot(): Promise<Snapshot> {
	try {
		const [health, pending, triage, fresh, done] = await Promise.all([
			api("GET", "/v1/health"),
			api("GET", `/v1/messages?status=pending&limit=${LIST_LIMIT}`),
			api("GET", `/v1/messages?status=triage&limit=${LIST_LIMIT}`),
			api("GET", `/v1/messages?status=new&limit=${LIST_LIMIT}`),
			api("GET", `/v1/messages?status=done&limit=100`),
		]);
		const lists = [pending, triage, fresh, done] as { messages?: Message[] }[];
		return {
			ok: true,
			health: health as Health,
			pending: lists[0]?.messages ?? [],
			triage: [...(lists[2]?.messages ?? []), ...(lists[1]?.messages ?? [])],
			done: lists[3]?.messages ?? [],
			suggestions: await suggestions(),
			at: Date.now(),
		};
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
}

export async function getMessage(id: string): Promise<Message> {
	return (await api("GET", messagePath(id))) as Message;
}

function cleanAnswer(answer: Answer): Answer {
	const out: Answer = {
		question: answer.question,
		selected: Array.isArray(answer.selected) ? answer.selected.filter((choice) => choice !== "") : [],
	};
	if (answer.other != null && answer.other.trim() !== "") out.other = answer.other;
	if (answer.note != null && answer.note.trim() !== "") out.note = answer.note;
	return out;
}

export async function answerMessage(args: {
	id: string;
	if_version?: number;
	answers: Answer[];
	done?: boolean;
	dismiss?: boolean;
}): Promise<Message> {
	const body: Record<string, unknown> = { answers: (args.answers ?? []).map(cleanAnswer) };
	if (args.if_version !== undefined) body.if_version = args.if_version;
	if (args.done === true) body.done = true;
	if (args.dismiss === true) body.dismiss = true;
	return (await api("POST", messagePath(args.id, "/answers"), body)) as Message;
}

export async function replyMessage(args: {
	id: string;
	text: string;
	if_version?: number;
	finish?: boolean;
}): Promise<Message> {
	if (args.text.trim() === "") throw new Error("a reply needs some text");
	const checkedVersion = args.if_version;
	if (checkedVersion !== undefined) {
		const current = await getMessage(args.id);
		if (current.version !== checkedVersion) {
			throw new Error(
				`the message changed (you saw version ${checkedVersion}, now ${current.version}); reload and try again`,
			);
		}
	}
	const replied = (await api("POST", messagePath(args.id, "/replies"), { text: args.text })) as Message;
	if (args.finish !== true) return replied;
	return answerMessage({ id: args.id, if_version: replied.version, answers: [], done: true });
}

export async function finishMessage(id: string, if_version: number): Promise<Message> {
	return answerMessage({ id, if_version, answers: [], done: true });
}

export async function dismissMessage(id: string, if_version: number): Promise<Message> {
	return answerMessage({ id, if_version, answers: [], dismiss: true });
}

function parseAddress(text: string): Address {
	const trimmed = text.trim();
	if (trimmed === "user") return { kind: "user" };
	const match = /^(hc|bot|http):(.+)$/.exec(trimmed);
	if (match === null) throw new Error(`"${trimmed}" is not an address; use bot:name, hc:t12 or http:https://…`);
	return { kind: match[1]!, address: match[2]! };
}

export async function forwardMessage(args: {
	id: string;
	if_version: number;
	to: string;
	note?: string;
}): Promise<Message> {
	const address = parseAddress(args.to);
	const forward: Record<string, unknown> = { to: [address] };
	if (args.note !== undefined && args.note.trim() !== "") forward.note = args.note;
	return (await api("PATCH", messagePath(args.id), {
		if_version: args.if_version,
		ops: [{ forward }],
	})) as Message;
}

export async function trackLinear(args: { id: string; if_version: number; project?: string }): Promise<Message> {
	const body: Record<string, unknown> = { if_version: args.if_version };
	if (args.project !== undefined) body.project = args.project;
	return (await api("POST", messagePath(args.id, "/linear"), body)) as Message;
}

export async function unlinkLinear(args: { id: string; if_version: number }): Promise<Message> {
	return (await api(
		"DELETE",
		messagePath(args.id, `/linear?if_version=${encodeURIComponent(String(args.if_version))}`),
	)) as Message;
}

async function suggestions(): Promise<string[]> {
	const set = new Set<string>();
	try {
		const bots = path.join(configDir(), "bots");
		for (const entry of await readdir(bots, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const folder = path.join(bots, entry.name);
			if (existsSync(path.join(folder, "bot.toml")) && existsSync(path.join(folder, "SOUL.md"))) {
				set.add(`bot:${entry.name}`);
			}
		}
	} catch {
		// no bots folder
	}
	const config = await serverConfigText();
	for (const match of config.matchAll(/\b(?:bot|hc):[A-Za-z0-9._/-]+/g)) set.add(match[0]);
	return [...set].sort();
}

// ---- reviews -----------------------------------------------------------------------------------------------------

function isMarkdown(file: string): boolean {
	return [".md", ".markdown", ".mdx"].includes(path.extname(file).toLowerCase());
}

function truncateText(text: string, limit: number): { text: string; truncated: boolean } {
	if (text.length <= limit) return { text, truncated: false };
	return { text: text.slice(0, limit), truncated: true };
}

function resolveExisting(raw: string): string {
	const expanded = expandHome(raw);
	if (path.isAbsolute(expanded)) return expanded;
	const fromCwd = path.resolve(process.cwd(), expanded);
	if (existsSync(fromCwd)) return fromCwd;
	const fromHome = path.resolve(os.homedir(), expanded);
	if (existsSync(fromHome)) return fromHome;
	return fromCwd;
}

async function listDir(root: string, rel: string, dirPath: string): Promise<ReviewView> {
	const entries: FileEntry[] = [];
	const skipped = new Set([".git", "node_modules", "target", ".DS_Store"]);
	for (const entry of await readdir(dirPath, { withFileTypes: true })) {
		if (skipped.has(entry.name)) continue;
		const full = path.join(dirPath, entry.name);
		let size: number | undefined;
		if (entry.isFile()) {
			try {
				size = (await stat(full)).size;
			} catch {
				size = undefined;
			}
		}
		entries.push({ name: entry.name, dir: entry.isDirectory(), size });
	}
	entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
	return { kind: "dir", root, rel, entries: entries.slice(0, 400) };
}

async function readFileAt(root: string, rel: string, full: string, name: string): Promise<ReviewView> {
	const info = await stat(full);
	const buffer = await readFile(full);
	const binary = buffer.subarray(0, 8192).includes(0);
	const decoded = binary ? "" : buffer.toString("utf8");
	const cut = truncateText(decoded, TEXT_LIMIT);
	return {
		kind: "file",
		root,
		rel,
		name,
		text: cut.text,
		truncated: cut.truncated,
		markdown: !binary && isMarkdown(name),
		binary,
		size: info.size,
	};
}

async function openPath(rawPath: string): Promise<ReviewView> {
	const resolved = resolveExisting(rawPath);
	const info = await stat(resolved);
	if (info.isDirectory()) return listDir(resolved, "", resolved);
	return readFileAt(path.dirname(resolved), path.basename(resolved), resolved, path.basename(resolved));
}

export async function readPath(id: string, rel: string): Promise<ReviewView> {
	const message = await getMessage(id);
	if (message.review?.kind !== "file") throw new Error("this message has no file review");
	const reviewPath = resolveExisting(message.review.path);
	if (!(await stat(reviewPath)).isDirectory()) throw new Error("this review is a single file, not a folder");
	const root = await realpath(reviewPath);
	const candidate = path.resolve(root, rel);
	const target = await realpath(candidate).catch(() => {
		throw new Error("no such file or folder in the reviewed folder");
	});
	if (target !== root && !target.startsWith(root + path.sep)) {
		throw new Error("that path is outside the review folder");
	}
	const info = await stat(target);
	if (info.isDirectory()) return listDir(root, rel, target);
	return readFileAt(root, rel, target, path.basename(target));
}

function prettyPayload(payload: unknown): string {
	let value = payload;
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
			try {
				value = JSON.parse(trimmed);
			} catch {
				value = payload;
			}
		}
	}
	try {
		const pretty = JSON.stringify(value, null, 2);
		if (pretty === undefined) return String(value);
		const compact = JSON.stringify(value);
		if (compact !== undefined && pretty.length > compact.length * 8) return compact;
		return pretty;
	} catch {
		return String(payload);
	}
}

function fencedJson(json: string): string {
	const longest = Math.max(0, ...json.split(/[^`]+/).map((run) => run.length));
	const fence = "`".repeat(Math.max(2, longest) + 1);
	return `${fence}json\n${json}\n${fence}\n`;
}

function bodyDocument(message: Message): string {
	const title = message.title
		.split(/[\n\r]/)
		.map((line) => line.trim())
		.filter((line) => line !== "")
		.join(" ");
	let document = `# ${title}\n`;
	const body = message.body.trimEnd();
	const hasBody = body.trim() !== "";
	if (message.payload !== undefined && message.payload !== null) {
		document += `\n## Payload\n\n${fencedJson(prettyPayload(message.payload))}`;
		if (hasBody) document += "\n## Body\n";
	}
	if (hasBody) {
		document += "\n";
		const trimmed = body.trim();
		if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
			try {
				document += fencedJson(JSON.stringify(JSON.parse(trimmed), null, 2));
				return document;
			} catch {
				// not JSON after all: keep the prose as written
			}
		}
		document += `${body}\n`;
	}
	return document;
}

function run(program: string, args: string[], cwd?: string): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(
			program,
			args,
			{ cwd, maxBuffer: MAX_EXEC_BUFFER, timeout: 45_000, env: { ...process.env } },
			(error, stdout, stderr) => {
				if (error !== null) {
					const detail = String(stderr || "").trim() || error.message;
					reject(new Error(detail));
					return;
				}
				resolve(String(stdout));
			},
		);
	});
}

async function hcBinary(): Promise<string> {
	const config = await serverConfigText();
	return process.env.HC_INBOX_HC || tomlString(config, "hc") || "hc";
}

async function terminalCwd(terminal: string): Promise<string> {
	const hc = await hcBinary();
	const output = await run(hc, ["get", "--json", "--", terminal], os.homedir());
	const info = JSON.parse(output) as { cwd?: string; foreground?: { cwd?: string } };
	const cwd = info.foreground?.cwd ?? info.cwd;
	if (cwd === undefined || cwd === "") throw new Error(`terminal ${terminal} reported no working directory`);
	return cwd;
}

async function git(repo: string, args: string[]): Promise<string> {
	return run("git", ["-C", repo, ...args]);
}

async function diffOf(review: Extract<ReviewRequest, { kind: "diff" }>): Promise<ReviewView> {
	let repo: string;
	if (review.repo != null && review.repo.trim() !== "") repo = resolveExisting(review.repo);
	else if (review.terminal != null && review.terminal !== "") repo = await terminalCwd(review.terminal);
	else throw new Error("this diff review names no repository");

	const noColor = ["--no-color", "--no-ext-diff"];
	let diff = "";
	let scope = "";
	if (review.base != null) {
		scope = `Changes since ${review.base}`;
		const mergeBase = (await git(repo, ["merge-base", review.base, "HEAD"])).trim();
		diff = await git(repo, ["diff", ...noColor, mergeBase]);
	} else if (review.commit != null) {
		scope = `Commit ${review.commit}`;
		diff = await git(repo, ["show", "--format=", "--patch", "--no-color", "--no-ext-diff", review.commit]);
	} else if (review.pr != null) {
		scope = `Pull request #${review.pr}`;
		diff = await run("gh", ["pr", "diff", String(review.pr)], repo);
	} else if (review.staged === true) {
		scope = "Staged changes";
		diff = await git(repo, ["diff", ...noColor, "--cached", "HEAD"]).catch(() =>
			git(repo, ["diff", ...noColor, "--cached"]),
		);
	} else if (review.unstaged === true) {
		scope = "Unstaged changes";
		diff = await git(repo, ["diff", ...noColor]);
	} else {
		scope = "Uncommitted changes";
		diff = await git(repo, ["diff", ...noColor, "HEAD"]).catch(() => git(repo, ["diff", ...noColor, "--cached"]));
	}
	const cut = truncateText(diff, DIFF_LIMIT);
	return { kind: "diff", repo, scope, diff: cut.text, empty: cut.text.trim() === "", truncated: cut.truncated };
}

export async function reviewMessage(id: string): Promise<ReviewView> {
	const message = await getMessage(id);
	if (message.review?.kind === "file") return openPath(message.review.path);
	if (message.review?.kind === "diff") return diffOf(message.review);
	return { kind: "document", title: message.title, text: bodyDocument(message) };
}

export type { Counts };
