import { setTimeout as sleep } from "node:timers/promises";
import { type Frame, TICK, upload } from "./clock.ts";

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
	async follow(read: () => string, status: (s: string) => void, signal?: AbortSignal) {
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
}
