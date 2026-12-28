// The Pi's one sing-box: its program, config and process, all in one private folder. Changes run one at a time in the
// order they were asked. The process is a child of the server and ends with it; whether it should run is kept, so it
// runs again when the server does.

import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { bool, int, map, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { checkValue } from "@earendil-works/pi-roam/v1/server";
import { readSelected, select } from "./clash.ts";
import { type Config, ConfigError, type Controller, hasOwnController, readConfig, runnable } from "./config.ts";
import type { ProxyView } from "./contract.ts";
import { downloadLatest } from "./release.ts";
import { run } from "./run.ts";

/** A refusal for the person, in its message. */
export class Refused extends Error {}

/** What is kept beside the config. */
const Saved = obj({
	/** Whether the proxy should run. */
	run: bool(),
	name: str(),
	/** The server picked per group, by the groups' tags. */
	selected: map(str()),
	/** The process started last. */
	pid: opt(int()),
});
type Saved = Static<typeof Saved>;

type Running = {
	readonly child: ChildProcess;
	readonly controller: Controller;
	/** What sing-box printed last. */
	readonly tail: string[];
	readonly exited: Promise<void>;
	phase: "starting" | "running" | "ending";
};

const READY_POLL_MS = 150;
const FOLLOW_MS = 5_000;
const KILL_AFTER_MS = 5_000;
const TAIL_LINES = 20;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ProxySupervisor {
	readonly #folder: () => string;
	readonly #publish: (view: ProxyView) => void;
	readonly #download: typeof downloadLatest;
	readonly #closing = new AbortController();
	#queue: Promise<unknown> = Promise.resolve();
	#saved: Saved = { run: false, name: "", selected: {} };
	#version: string | null = null;
	#installing = false;
	#config: Config | undefined;
	#running: Running | undefined;
	#problem: string | null = null;

	constructor(folder: () => string, publish: (view: ProxyView) => void, download = downloadLatest) {
		this.#folder = folder;
		this.#publish = publish;
		this.#download = download;
	}

	/** Reads what is there and starts the proxy if it was running. */
	open(): Promise<void> {
		return this.#next(async () => {
			await mkdir(this.#path("work"), { recursive: true, mode: 0o700 });
			await this.#readFiles();
			this.#version = await this.#installedVersion();
			await this.#endLeftover();
			if (this.#saved.run && this.#version !== null && this.#config !== undefined) await this.#launch();
		});
	}

	/** Ends the process with its server; it is started again by the next `open`. */
	async close(): Promise<void> {
		this.#closing.abort();
		await this.#next(() => this.#end());
	}

	async install(): Promise<void> {
		if (this.#installing) throw new Refused("sing-box is being installed already.");
		this.#installing = true;
		this.#tell();
		let scratch: string | undefined;
		try {
			scratch = await mkdtemp(this.#path("install-"));
			const program = join(scratch, "program");
			await this.#download(program, scratch, this.#closing.signal);
			const { code } = await run(program, ["version"], this.#closing.signal);
			if (code !== 0) throw new Error("the downloaded program doesn't run on this machine");
			await this.#next(async () => {
				await rename(program, this.#program);
				this.#version = await this.#installedVersion();
				this.#problem = null;
			});
		} catch (error) {
			throw new Refused(`sing-box couldn't be installed: ${reasonOf(error)}.`);
		} finally {
			if (scratch !== undefined) await rm(scratch, { recursive: true, force: true });
			this.#installing = false;
			this.#tell();
		}
	}

	uninstall(): Promise<void> {
		return this.#next(async () => {
			await this.#end();
			await this.#save({ run: false });
			await rm(this.#program, { force: true });
			this.#version = null;
			this.#problem = null;
		});
	}

	start(): Promise<void> {
		return this.#next(async () => {
			if (this.#running !== undefined) return;
			if (this.#version === null) throw new Refused("Install sing-box first.");
			if (this.#config === undefined) throw new Refused("Import a config first.");
			await this.#launch();
		});
	}

	stop(): Promise<void> {
		return this.#next(async () => {
			await this.#end();
			await this.#save({ run: false });
			this.#problem = null;
		});
	}

	/** Takes a config sing-box accepts in place of the one before, at once if the proxy runs. */
	importConfig(name: string, toml: string): Promise<void> {
		return this.#next(async () => {
			let config: Config;
			try {
				config = readConfig(toml);
			} catch (error) {
				if (error instanceof ConfigError) throw new Refused(error.message);
				throw error;
			}
			// A pick stays where the new config still has it.
			const selected = Object.fromEntries(
				config.groups.flatMap(({ tag, servers }) => {
					const picked = ownValue(this.#saved.selected, tag);
					return servers.some((server) => server.tag === picked) ? [[tag, picked!]] : [];
				}),
			);
			if (this.#version !== null) await this.#check(config, selected);
			await this.#write("config.toml", toml);
			await this.#save({ name, selected });
			this.#config = config;
			this.#problem = null;
			if (this.#running === undefined) return;
			await this.#end();
			await this.#launch();
		});
	}

	select(group: string, server: string): Promise<void> {
		return this.#next(async () => {
			const known = this.#config?.groups.find(({ tag }) => tag === group);
			if (!known?.servers.some(({ tag }) => tag === server)) throw new Refused("The config has no such server now.");
			// One still starting gets the pick once it answers.
			if (this.#running?.phase === "running") {
				try {
					await select(this.#running.controller, group, server);
				} catch (error) {
					throw new Refused(`The server wasn't switched: ${reasonOf(error)}.`);
				}
			}
			await this.#save({ selected: { ...this.#saved.selected, [group]: server } });
		});
	}

	get #program(): string {
		return this.#path("sing-box");
	}

	#path(name: string): string {
		return join(this.#folder(), name);
	}

	/** Runs `change` after those asked before it, then tells what came of it, also of a refused one. */
	#next<T>(change: () => Promise<T>): Promise<T> {
		const done = this.#queue.then(change).finally(() => this.#tell());
		this.#queue = done.catch(() => {});
		return done;
	}

	#tell(): void {
		// The state it would tell has ended with its server.
		if (this.#closing.signal.aborted) return;
		this.#publish({
			version: this.#version,
			installing: this.#installing,
			run: this.#running === undefined ? "stopped" : this.#running.phase === "starting" ? "starting" : "running",
			config:
				this.#config === undefined
					? null
					: {
							name: this.#saved.name,
							listens: [...this.#config.listens],
							groups: this.#config.groups.map((group) => ({ ...group, selected: this.#selectedIn(group) })),
						},
			problem: this.#problem,
		});
	}

	#selectedIn({ tag, selected }: { readonly tag: string; readonly selected: string }): string {
		return ownValue(this.#saved.selected, tag) ?? selected;
	}

	async #readFiles(): Promise<void> {
		const saved = await readIfThere(this.#path("state.json"));
		if (saved !== undefined) {
			try {
				const value: unknown = JSON.parse(saved);
				if (checkValue(Saved, value) === undefined) this.#saved = value as Saved;
			} catch {
				// Not JSON: as if nothing was saved.
			}
		}
		const toml = await readIfThere(this.#path("config.toml"));
		if (toml === undefined) return;
		try {
			this.#config = readConfig(toml);
		} catch (error) {
			this.#problem = `The saved config can't be read: ${reasonOf(error)}`;
		}
	}

	async #installedVersion(): Promise<string | null> {
		const { code, stdout } = await run(this.#program, ["version"]);
		return code === 0 ? (/^sing-box version (\S+)/.exec(stdout)?.[1] ?? "") : null;
	}

	async #check(config: Config, selected: Saved["selected"]): Promise<void> {
		await this.#write("check.json", runnable(config, selected, { port: 0, secret: "" }).json);
		try {
			const args = ["check", "-c", this.#path("check.json"), "-D", this.#path("work"), "--disable-color"];
			const { code, stderr } = await run(this.#program, args);
			if (code !== 0) throw new Refused(`sing-box doesn't accept this config: ${failureIn(stderr.split("\n"))}`);
		} finally {
			await rm(this.#path("check.json"), { force: true });
		}
	}

	/** Starts the process; it counts as running once its API answers. */
	async #launch(): Promise<void> {
		const own = { port: await freePort(), secret: randomBytes(24).toString("hex") };
		const { json, controller } = runnable(this.#config!, this.#saved.selected, own);
		await this.#write("run.json", json);
		const child = spawn(
			this.#program,
			["run", "-c", this.#path("run.json"), "-D", this.#path("work"), "--disable-color"],
			{ cwd: this.#path("work"), stdio: ["ignore", "ignore", "pipe"] },
		);
		const tail: string[] = [];
		createInterface({ input: child.stderr }).on("line", (line) => {
			tail.push(line);
			if (tail.length > TAIL_LINES) tail.shift();
		});
		const exited = new Promise<void>((resolve) => {
			// `close`, not `exit`: by then all it printed was read.
			child.once("close", (code) => {
				this.#exited(running, code);
				resolve();
			});
			// One that never started has no `close`.
			child.once("error", (error) => {
				if (child.pid !== undefined) return;
				tail.push(error.message);
				this.#exited(running, 1);
				resolve();
			});
		});
		const running: Running = { child, controller, tail, exited, phase: "starting" };
		this.#running = running;
		this.#problem = null;
		await this.#save({ run: true, ...(child.pid !== undefined && { pid: child.pid }) });
		void this.#follow(running);
	}

	/** Waits for `running` to answer, then hears of servers switched through the config's own Clash API while it runs. */
	async #follow(running: Running): Promise<void> {
		while (this.#running === running && running.phase === "starting") {
			const now = await readSelected(running.controller);
			if (now === undefined) await pause(READY_POLL_MS);
			else
				await this.#next(async () => {
					if (this.#running !== running) return;
					// sing-box's own cache of an earlier pick wins over the config it was given.
					for (const group of this.#config?.groups ?? []) {
						const wanted = this.#selectedIn(group);
						if (now.get(group.tag) !== wanted)
							await select(running.controller, group.tag, wanted).catch(() => {});
					}
					running.phase = "running";
				});
		}
		if (this.#config === undefined || !hasOwnController(this.#config)) return;
		while (this.#running === running) {
			await Promise.race([pause(FOLLOW_MS), running.exited]);
			await this.#next(async () => {
				if (this.#running !== running) return;
				const now = await readSelected(running.controller);
				const changed = (this.#config?.groups ?? []).flatMap((group) => {
					const server = now?.get(group.tag);
					return server === undefined || server === this.#selectedIn(group) ? [] : [[group.tag, server]];
				});
				if (changed.length > 0)
					await this.#save({ selected: { ...this.#saved.selected, ...Object.fromEntries(changed) } });
			});
		}
	}

	#exited(running: Running, code: number | null): void {
		if (this.#running !== running) return;
		this.#running = undefined;
		if (running.phase !== "ending") {
			this.#problem = failureIn(running.tail) || "sing-box ended by itself.";
			// One that failed isn't tried again by itself; one ended from outside, as at a shutdown, is.
			if (code !== 0 && code !== null) void this.#next(() => this.#giveUp());
		}
		this.#tell();
	}

	async #giveUp(): Promise<void> {
		if (this.#running === undefined) await this.#save({ run: false });
	}

	async #end(): Promise<void> {
		const running = this.#running;
		if (running === undefined) return;
		running.phase = "ending";
		running.child.kill("SIGTERM");
		const timer = setTimeout(() => running.child.kill("SIGKILL"), KILL_AFTER_MS);
		await running.exited;
		clearTimeout(timer);
	}

	/** Ends the process of a server that was killed before it could: it would still hold the ports. */
	async #endLeftover(): Promise<void> {
		const { pid } = this.#saved;
		if (pid === undefined || pid <= 1) return;
		const ours = `${this.#program} run -c ${this.#path("run.json")}`;
		const isThere = async () => (await commandOf(pid)).includes(ours);
		for (let waited = 0; await isThere(); waited += READY_POLL_MS) {
			try {
				process.kill(pid, waited < KILL_AFTER_MS ? "SIGTERM" : "SIGKILL");
			} catch {
				// Gone since.
			}
			await pause(READY_POLL_MS);
		}
	}

	async #save(changes: Partial<Saved>): Promise<void> {
		const saved = { ...this.#saved, ...changes };
		await this.#write("state.json", JSON.stringify(saved));
		this.#saved = saved;
	}

	/** Writes a file whole or not at all, for this user's eyes only. */
	async #write(name: string, text: string): Promise<void> {
		const path = this.#path(name);
		await writeFile(`${path}.new`, text, { mode: 0o600 });
		await rename(`${path}.new`, path);
	}
}

/** Its own value of `record` at `key`: a tag may be named as anything, `constructor` too. */
function ownValue(record: Readonly<Record<string, string>>, key: string): string | undefined {
	return Object.hasOwn(record, key) ? record[key] : undefined;
}

function reasonOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The reason in what sing-box printed: its last fatal line without the level and our file's path, else its last line. */
function failureIn(lines: readonly string[]): string {
	const said = lines.filter((line) => line.trim() !== "");
	const line = said.findLast((one) => /^(FATAL|ERROR)/.test(one)) ?? said.at(-1) ?? "";
	return line.replace(/^[A-Z]+\[\d+\]\s*/, "").replace(/^decode config at .*?\.json: /, "");
}

/** The command process `pid` runs, with its arguments; empty when there is none. */
async function commandOf(pid: number): Promise<string> {
	// A slim Linux has no `ps`.
	if (process.platform === "linux")
		return (await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")).replaceAll("\0", " ");
	return (await run("ps", ["-ww", "-o", "command=", "-p", String(pid)])).stdout;
}

async function readIfThere(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

/** A port nothing listens on now. */
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as { port: number };
			server.close(() => resolve(port));
		});
	});
}
