import { setTimeout as sleep } from "node:timers/promises";
import { FRAME_MS } from "./board.ts";
import { type Frame, TICK, upload } from "./clock.ts";

/** How long a loop waits for more frames before it is sent whole. */
const GATHER = 250;

// Each sample represents one GIF delay. Never catch up by replaying an old backlog.
export function compress(samples: string[]): Frame[] {
	const frames: Frame[] = [];
	for (const pixels of samples) {
		const last = frames.at(-1);
		if (last?.pixels === pixels) last.ticks = Math.min(5, last.ticks + 1);
		else frames.push({ pixels, ticks: 1 });
	}
	return frames;
}

/** Run once per burst. Reads the committed board even while the preceding POST is in flight. */
export class Mirror {
	private settled = "";
	private latency = 40;
	private send: typeof upload;
	constructor(send = upload) {
		this.send = send;
	}
	/** Sends the board, or while `reel` has frames to loop, those. */
	async follow(
		read: () => string,
		status: (s: string) => void,
		signal?: AbortSignal,
		reel: () => readonly string[] = () => [],
	): Promise<void> {
		if (reel().length > 1) return this.loop(read, status, signal, reel);
		if (read() === this.settled) return;
		status("Sending");
		let samples = [read()];
		const sample = () => {
			samples.push(read());
			if (samples.length > 6) samples.shift();
		};
		// Small first window so even short strokes animate.
		let timer = setInterval(sample, TICK);
		try {
			let wait = 2 * TICK;
			let backoff = 1000;
			while (!signal?.aborted) {
				await sleep(wait, undefined, { signal });
				if (reel().length > 1) return await this.loop(read, status, signal, reel);
				if (samples.at(-1) !== read()) sample();
				const batch = compress(samples);
				samples = [];
				const start = performance.now();
				try {
					await this.send(batch, signal);
				} catch {
					if (signal?.aborted) return;
					status("Offline · retrying");
					// Collapse an outage to the current image, not stale fragments of earlier strokes.
					clearInterval(timer);
					await sleep(backoff, undefined, { signal });
					backoff = Math.min(backoff * 2, 30000);
					samples = [read()];
					timer = setInterval(sample, TICK);
					wait = 0;
					continue;
				}
				if (signal?.aborted) return;
				const elapsed = performance.now() - start;
				this.latency = 0.65 * this.latency + 0.35 * elapsed;
				if (batch.length === 1 && batch[0]!.pixels === read()) {
					this.settled = read();
					status("Synced");
					return;
				}
				// Replace an animation with the next batch near its last frame. A still at rest
				// prevents replay even on firmware that ignores a GIF's loop setting.
				const playback = batch.reduce((sum, f) => sum + f.ticks * TICK, 0);
				wait = Math.max(TICK * 3 - elapsed, playback - this.latency, 0);
			}
		} finally {
			clearInterval(timer);
		}
	}

	/** The clock repeats a loop by itself: one upload, and another only when its frames change. */
	private async loop(
		read: () => string,
		status: (s: string) => void,
		signal: AbortSignal | undefined,
		reel: () => readonly string[],
	): Promise<void> {
		let wait = GATHER;
		let backoff = 1000;
		while (!signal?.aborted) {
			const frames = reel();
			if (frames.length < 2) return this.follow(read, status, signal, reel);
			// No still is this long, so the still after a loop is always sent.
			const key = frames.join();
			if (key === this.settled) {
				status("Synced");
				return;
			}
			status("Sending");
			await sleep(wait, undefined, { signal });
			wait = GATHER;
			// Still changing: wait for the rest.
			if (reel().join() !== key) continue;
			try {
				await this.send(
					frames.map((pixels) => ({ pixels, ticks: FRAME_MS / TICK })),
					signal,
					true,
				);
				this.settled = key;
			} catch {
				if (signal?.aborted) return;
				status("Offline · retrying");
				await sleep(backoff, undefined, { signal });
				backoff = Math.min(backoff * 2, 30000);
				wait = 0;
			}
		}
	}
}
