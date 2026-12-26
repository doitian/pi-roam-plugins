// Follows the hc-inbox server for as long as it runs: reads the lists, then takes in every event after them. A lost
// connection is made anew with growing pauses, reading the lists again and then the events missed meanwhile, so open
// views hear of each change however the lists got it.

import { ConfigWatch } from "./config-watch.ts";
import { deltaOf, eventOf, type Frame, frameReader, withEvent } from "./events.ts";
import { endpointKey, forgetConfig, type Hydrated, hydrate, streamEvents, suggestions } from "./hc.ts";
import type { Lists } from "./tabs.ts";
import type { InboxDelta, Snapshot } from "./types.ts";

const FIRST_PAUSE_MS = 500;
const LONGEST_PAUSE_MS = 30_000;
/** How often the lists of a 0.7 server are read again: it tells of no message it deletes for good. */
const RESYNC_MS = 60_000;

export type FollowerOutput = {
	readonly publish: (inbox: Snapshot) => void;
	readonly emit: (delta: InboxDelta) => void;
	readonly report: (what: string, error: unknown) => void;
};

function pause(ms: number, signal: AbortSignal): Promise<void> {
	if (signal.aborted) return Promise.resolve();
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal.addEventListener("abort", done);
	});
}

export class InboxFollower {
	readonly #output: FollowerOutput;
	readonly #resyncMs: number;
	/** What was published last; none while the server can't be reached. */
	#lists: Lists | undefined;
	/** The server followed and the last of its events taken in. */
	#at: { readonly endpoint: string; seq: number | undefined } | undefined;
	/** Ends the connection (or the pause before the next) for a new one at once. */
	#turn = new AbortController();
	#asked: PromiseWithResolvers<Snapshot>[] = [];

	constructor(output: FollowerOutput, resyncMs = RESYNC_MS) {
		this.#output = output;
		this.#resyncMs = resyncMs;
	}

	/** Connects anew; answers the lists read, or why they couldn't be. */
	refresh(): Promise<Snapshot> {
		const asked = Promise.withResolvers<Snapshot>();
		this.#asked.push(asked);
		this.#turn.abort();
		return asked.promise;
	}

	async run(signal: AbortSignal): Promise<void> {
		const config = new ConfigWatch(() => void this.#configChanged(signal));
		let pauses = 0;
		try {
			while (!signal.aborted) {
				this.#turn = new AbortController();
				const ended = AbortSignal.any([signal, this.#turn.signal]);
				config.open();
				forgetConfig();
				await this.#connect(ended, () => {
					pauses = 0;
				});
				if (ended.aborted) continue;
				await pause(Math.min(FIRST_PAUSE_MS * 2 ** pauses, LONGEST_PAUSE_MS), ended);
				pauses++;
			}
		} finally {
			config.close();
			for (const asked of this.#asked.splice(0)) asked.reject(new Error("the inbox was reloaded; try again"));
		}
	}

	/** Reads the lists and follows the events after them, until the connection is lost or `signal` aborts. */
	async #connect(signal: AbortSignal, onOpen: () => void): Promise<void> {
		let hydrated: Hydrated;
		try {
			const endpoint = await endpointKey();
			if (this.#at?.endpoint !== endpoint) this.#at = { endpoint, seq: undefined };
			hydrated = await hydrate(signal);
		} catch (error) {
			if (signal.aborted) return;
			this.#lists = undefined;
			this.#publish({ ok: false, error: error instanceof Error ? error.message : String(error) });
			return;
		}
		if (signal.aborted) return;
		const { lists, omitPayload } = hydrated;
		this.#lists = lists;
		this.#publish(lists);
		// From the last event taken in; a server whose events start over is followed from where it is now.
		const after = Math.min(this.#at.seq ?? lists.health.last_seq, lists.health.last_seq);
		this.#at.seq = after;
		const onText = frameReader((frame) => this.#take(frame));
		let opened = false;
		const opening = () => {
			opened = true;
			onOpen();
		};
		const turn = this.#turn;
		const resync = omitPayload ? undefined : setTimeout(() => turn.abort(), this.#resyncMs);
		try {
			await streamEvents({ after, omitPayload, signal, onOpen: opening, onText });
		} catch (error) {
			// One that opened is just lost, as when the server restarts: the next connection says whether it is gone.
			if (!signal.aborted && !opened) this.#output.report("following hc-inbox's events", error);
		} finally {
			clearTimeout(resync);
		}
	}

	/** Publishes `inbox`, which answers everyone who asked for it to be read again. */
	#publish(inbox: Snapshot): void {
		this.#output.publish(inbox);
		for (const asked of this.#asked.splice(0)) asked.resolve(inbox);
	}

	#take(frame: Frame): void {
		let event: ReturnType<typeof eventOf>;
		try {
			event = eventOf(frame);
		} catch (error) {
			this.#output.report("reading an event of hc-inbox", error);
			return;
		}
		if (event === undefined || this.#lists === undefined || this.#at === undefined) return;
		this.#at.seq = event.seq;
		const next = withEvent(this.#lists, event);
		if (next !== this.#lists) {
			this.#lists = next;
			this.#output.publish(next);
		}
		this.#output.emit(deltaOf(event));
	}

	async #configChanged(signal: AbortSignal): Promise<void> {
		forgetConfig();
		try {
			const endpoint = await endpointKey();
			const addresses = await suggestions();
			if (signal.aborted) return;
			if (endpoint !== this.#at?.endpoint) {
				this.#turn.abort();
				return;
			}
			const lists = this.#lists;
			if (lists === undefined || lists.suggestions.join("\n") === addresses.join("\n")) return;
			this.#lists = { ...lists, suggestions: addresses };
			this.#output.publish(this.#lists);
		} catch (error) {
			this.#output.report("reading hc-inbox's configuration", error);
		}
	}
}
