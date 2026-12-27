import { execFile } from "node:child_process";
import { posix, win32 } from "node:path";
import { promisify } from "node:util";
import type { Agent, Herdr, Pull } from "./contract.ts";
import { type Command, run } from "./sources.ts";

const address = /^(?:[a-z\d][a-z\d_.-]*\/)?t[a-z\d]+$/i;
const ticket = /^[a-z][a-z\d]*-[1-9]\d*$/i;
const statuses = new Set(["working", "done", "idle", "blocked", "error"]);
const statusOrder = ["blocked", "working", "error", "idle", "done"];
const agentPrograms = new Set([
	"antigravity",
	"claude",
	"claude-code",
	"codex",
	"grok",
	"oh-my-pi",
	"omp",
	"opencode",
	"pi",
]);

export interface Terminal {
	address: string;
	agent?: string;
	cwd?: string;
	name?: string;
	state?: string;
	status?: string;
}

function liveAgent(term: Terminal): Agent | null {
	if (term.state !== "live" || typeof term.agent !== "string" || !term.agent || !address.test(term.address))
		return null;
	const status = term.status && statuses.has(term.status) ? (term.status as Agent["status"]) : null;
	return status || agentPrograms.has(term.agent.toLowerCase())
		? { terminal: term.address, program: term.agent, name: term.name || null, status }
		: null;
}

function ordered(agents: Agent[]): Agent[] {
	return agents.sort(
		(a, b) =>
			(a.status ? statusOrder.indexOf(a.status) : 5) - (b.status ? statusOrder.indexOf(b.status) : 5) ||
			a.terminal.localeCompare(b.terminal),
	);
}

export function agentsFor(work: string, terminals: readonly Terminal[]): Agent[] {
	if (!ticket.test(work)) return [];
	const folder = new RegExp(`(?:^|[^a-z0-9])${work}(?=[^a-z0-9]|$)`, "i");
	return ordered(
		terminals.flatMap((term) => {
			const agent = typeof term.cwd === "string" && folder.test(term.cwd) && liveAgent(term);
			return agent ? [agent] : [];
		}),
	);
}

async function list(command: Command): Promise<Terminal[]> {
	const result = await command<{ terminals: Terminal[] }>("hc", ["ls"]);
	if (!Array.isArray(result.terminals)) throw new Error("Unexpected hc ls response");
	return result.terminals;
}

type AgentTarget = Pick<Pull, "bucket" | "number" | "repo" | "ticket">;
export const hasHerdrTarget = (pr: AgentTarget): boolean => pr.bucket === "review" || pr.ticket !== null;

function githubRepo(remote: string): string | null {
	const scp = /^(?:[^@/:]+@)?(github\.com|ssh\.github\.com):([^\s]+)$/i.exec(remote);
	let path = scp?.[2];
	if (!path) {
		try {
			const url = new URL(remote);
			if (!/^(https:|ssh:)$/.test(url.protocol) || !/^(github\.com|ssh\.github\.com)$/.test(url.hostname))
				return null;
			path = url.pathname.slice(1);
		} catch {
			return null;
		}
	}
	const repo = path.replace(/\/$/, "").replace(/\.git$/i, "");
	return /^[a-z\d-]+\/[a-z\d._-]+$/i.test(repo) ? repo.toLowerCase() : null;
}

function hasPathSegment(path: string | undefined, segment: string): boolean {
	return typeof path === "string" && path.split(/[/\\]/).includes(segment);
}

function matchesReview(term: Pick<Terminal, "name" | "cwd">, expected: string): boolean {
	return term.name === expected || hasPathSegment(term.cwd, expected);
}

/** Verify a review terminal is actually inside a linked Git worktree, not merely a same-named folder. */
async function reviewRepo(term: Terminal, expected: string, command: Command): Promise<string | null> {
	try {
		const current = await command<{
			state?: string;
			name?: string | null;
			cwd?: string;
			foreground?: { cwd?: string };
		}>("hc", ["get", term.address]);
		if (current.state !== "live") return null;
		const cwd = current.foreground?.cwd ?? current.cwd ?? term.cwd;
		if (!cwd || cwd.includes("\0") || (!posix.isAbsolute(cwd) && !win32.isAbsolute(cwd))) return null;
		if (current.name !== expected && !hasPathSegment(cwd, expected)) return null;
		const machine = term.address.includes("/") ? (term.address.split("/")[0] ?? "") : "";
		const prefix = [
			"exec",
			"--json",
			"--timeout",
			"3",
			"--cwd",
			cwd,
			...(machine ? ["--on", machine] : []),
			"--",
			"git",
		];
		async function git(...args: string[]): Promise<string | null> {
			const result = await command<{ code: number; stdout: string; timed_out?: boolean; truncated?: boolean }>(
				"hc",
				[...prefix, ...args],
			);
			return result.code === 0 && !result.timed_out && !result.truncated && typeof result.stdout === "string"
				? Buffer.from(result.stdout, "base64").toString("utf8").trim()
				: null;
		}
		const [paths, origin] = await Promise.all([
			git("rev-parse", "--path-format=absolute", "--is-inside-work-tree", "--absolute-git-dir", "--git-common-dir"),
			git("config", "--local", "--get", "remote.origin.url"),
		]);
		const [inside, gitDir, commonDir] = (paths ?? "").split(/\r?\n/);
		return inside === "true" && gitDir && commonDir && gitDir !== commonDir && origin ? githubRepo(origin) : null;
	} catch {
		return null;
	}
}

async function matchedAgents(
	pr: AgentTarget,
	terminals: Terminal[],
	command: Command,
	worktrees: Map<string, Promise<string | null>>,
): Promise<Agent[]> {
	if (pr.bucket === "mine") return agentsFor(pr.ticket ?? "", terminals);
	const expected = `guided-review-pr-${pr.number}`;
	const matches = await Promise.all(
		terminals.flatMap((term) => {
			if (!matchesReview(term, expected)) return [];
			const agent = liveAgent(term);
			if (!agent) return [];
			const cacheKey = `${term.address}\0${expected}`;
			let check = worktrees.get(cacheKey);
			if (!check) {
				check = reviewRepo(term, expected, command);
				worktrees.set(cacheKey, check);
			}
			return [check.then((repo) => (repo === pr.repo.toLowerCase() ? agent : null))];
		}),
	);
	return ordered(matches.filter((match): match is Agent => match !== null));
}

export async function readHerdr(pulls: Pull[], command: Command = run): Promise<Herdr> {
	const targets = pulls.filter(hasHerdrTarget);
	if (!targets.length) return { available: true, rows: [] };
	try {
		const terminals = await list(command);
		const worktrees = new Map<string, Promise<string | null>>();
		return {
			available: true,
			rows: await Promise.all(
				targets.map(async (pr) => ({ id: pr.id, agents: await matchedAgents(pr, terminals, command, worktrees) })),
			),
		};
	} catch {
		return { available: false, rows: [] };
	}
}

/** agent.focus selects a pane; Launch Services brings its application forward on the Mac host. */
async function raiseHerdr(): Promise<void> {
	if (process.platform === "darwin") {
		await promisify(execFile)("/usr/bin/open", ["-b", "dev.herdr.app"], { timeout: 5_000 });
	}
}

/** Revalidate the terminal match before changing the owner's foreground window. */
export async function focusHerdr(
	pr: AgentTarget,
	terminal: string,
	command: Command = run,
	raise: () => Promise<void> = raiseHerdr,
): Promise<string | null> {
	try {
		const candidate = (await list(command)).filter((item) => item.address === terminal);
		const agents = await matchedAgents(pr, candidate, command, new Map());
		if (agents.length === 0) {
			return pr.bucket === "review"
				? "That agent is no longer on this PR’s review worktree. Refresh the queue to see live agents."
				: "That agent is no longer on this ticket. Refresh the queue to see live agents.";
		}
	} catch {
		return "Could not check live terminals on the Pi host.";
	}
	try {
		const output = await command<{ error?: unknown } | null>("herdr-app", [
			"do",
			"agent.focus",
			"--terminal",
			terminal,
		]);
		if (output?.error) return "Could not focus that agent. Check that Herdr is open on the Pi host.";
	} catch {
		return "Could not focus that agent. Check that Herdr is open on the Pi host.";
	}
	try {
		await raise();
		return null;
	} catch {
		return "The agent is focused in Herdr, but Herdr could not be brought to the front on the Pi host.";
	}
}
