// Watches hc-inbox's configuration folder: `server.toml` (the server's address, addresses to forward to) and the bots.

import { existsSync, type FSWatcher, realpathSync, watch } from "node:fs";
import path from "node:path";
import { configDir } from "./hc.ts";

const DEBOUNCE_MS = 200;
/** Names the watcher of the folder that holds the file `server.toml` links to. */
const LINKED = "linked";
const BOT_FILES = new Set(["bot.toml", "SOUL.md"]);

export class ConfigWatch {
	readonly #changed: () => void;
	readonly #watchers = new Map<string, FSWatcher>();
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor(changed: () => void) {
		this.#changed = changed;
	}

	/** Watches the folders that exist and aren't watched yet. */
	open(): void {
		const config = configDir();
		const bots = path.join(config, "bots");
		this.#watch(config, false, (name) => {
			// Its watcher may be of a folder that was deleted or replaced.
			if (name === null || name === "bots") this.#stop(bots);
			if (name === null || name === "server.toml") this.#stop(LINKED);
			return name === null || name === "bots" || name === "server.toml";
		});
		this.#watchLinked(path.join(config, "server.toml"));
		this.#watch(
			bots,
			true,
			(name) => name === null || path.dirname(name) === "." || BOT_FILES.has(path.basename(name)),
		);
	}

	close(): void {
		clearTimeout(this.#timer);
		for (const folder of [...this.#watchers.keys()]) this.#stop(folder);
	}

	/** A write to a link's target tells nothing in the link's own folder. */
	#watchLinked(file: string): void {
		if (!existsSync(file)) return;
		const target = realpathSync(file);
		if (target === file) return;
		this.#watch(path.dirname(target), false, (name) => name === null || name === path.basename(target), LINKED);
	}

	#watch(folder: string, recursive: boolean, matters: (name: string | null) => boolean, key = folder): void {
		if (this.#watchers.has(key) || !existsSync(folder)) return;
		try {
			const watcher = watch(folder, { persistent: false, recursive }, (_event, name) => {
				if (matters(name)) this.#soon();
			});
			watcher.on("error", () => this.#stop(key));
			this.#watchers.set(key, watcher);
		} catch {
			// Gone since it was looked for: tried again at the next `open`.
		}
	}

	#stop(folder: string): void {
		this.#watchers.get(folder)?.close();
		this.#watchers.delete(folder);
	}

	#soon(): void {
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			this.open();
			this.#changed();
		}, DEBOUNCE_MS);
	}
}
