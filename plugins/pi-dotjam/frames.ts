// The saved frames: one text file each in a folder of the Pi server's machine, 16 lines of 52 base-36 palette indices.
// The folder is the truth: a file deleted, edited or copied in by hand counts at the next save, loop change or start.

import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { COLORS, FRAMES_MAX, SIZE, WIDTH } from "./board.ts";
import type { SavedFrame } from "./contract.ts";

/** Where frames are saved: `DOTJAM_FRAMES_DIR`, else `dotjam/frames` in the user's data folder. */
export function framesFolder(): string {
	return (
		process.env.DOTJAM_FRAMES_DIR ??
		join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "dotjam", "frames")
	);
}

/** What is saved: how many frames, and the last `FRAMES_MAX`, oldest first. */
export type Saved = { readonly count: number; readonly frames: readonly SavedFrame[] };

const ENDING = ".txt";

/** `pixels` as a file holds them: a line per row. */
const asText = (pixels: string) => `${(pixels.match(new RegExp(`.{${WIDTH}}`, "g")) ?? []).join("\n")}\n`;

/** The picture a file's `text` holds, or none. */
function asPixels(text: string): string | undefined {
	const pixels = text.replace(/\s/g, "").toLowerCase();
	return pixels.length === SIZE && [...pixels].every((c) => Number.parseInt(c, 36) < COLORS.length)
		? pixels
		: undefined;
}

export class Frames {
	readonly #folder: string;
	#last = 0;
	/** The end of the line of work on the folder: a read, a save or an edit at a time, so none undoes another. */
	#line: Promise<unknown> = Promise.resolve();
	constructor(folder = framesFolder()) {
		this.#folder = folder;
	}

	/** Reads the folder; a file that holds no whole picture is left out. */
	read(): Promise<Saved> {
		return this.#inLine(() => this.#read());
	}

	/** Saves `pixels` as the newest frame, named by its time, so names sort as saved; answers what is saved then. */
	save(pixels: string): Promise<Saved> {
		return this.#inLine(async () => {
			await mkdir(this.#folder, { recursive: true });
			// Two saves within a millisecond keep their order, and never one name.
			this.#last = Math.max(Date.now(), this.#last + 1);
			const name = new Date(this.#last).toISOString().replaceAll(":", "-");
			await writeFile(join(this.#folder, name + ENDING), asText(pixels), { flag: "wx" });
			return this.#read();
		});
	}

	/** Changes saved frame `frame` by `change`; answers what is saved then, or nothing when there is no such frame. */
	edit(frame: string, change: (pixels: string) => string): Promise<Saved | undefined> {
		return this.#inLine(async () => {
			// Only a name the folder lists: an id comes from a caller, and never leads out of the folder.
			if (!(await this.#names()).includes(frame)) return undefined;
			const path = join(this.#folder, frame + ENDING);
			const pixels = asPixels(await readFile(path, "utf8"));
			if (pixels === undefined) return undefined;
			// Written beside it and moved over it: a write cut off leaves the frame as it was.
			await writeFile(`${path}.new`, asText(change(pixels)));
			await rename(`${path}.new`, path);
			return this.#read();
		});
	}

	#inLine<T>(work: () => Promise<T>): Promise<T> {
		const done = this.#line.then(work);
		this.#line = done.catch(() => {});
		return done;
	}

	/** The frames' ids, oldest first. */
	async #names(): Promise<string[]> {
		const files = await readdir(this.#folder).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return [];
			throw error;
		});
		return files
			.filter((file) => file.endsWith(ENDING) && !file.startsWith(".") && file.length <= 100)
			.map((file) => file.slice(0, -ENDING.length))
			.sort();
	}

	async #read(): Promise<Saved> {
		const frames: SavedFrame[] = [];
		for (const frame of await this.#names()) {
			const pixels = asPixels(await readFile(join(this.#folder, frame + ENDING), "utf8").catch(() => ""));
			if (pixels !== undefined) frames.push({ frame, pixels });
		}
		return { count: frames.length, frames: frames.slice(-FRAMES_MAX) };
	}
}
