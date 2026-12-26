/** Pointers are told and drawn at most this often (in ms): 10 times a second is enough to see where someone is. */
export const POINT_MS = 100;

/**
 * Runs `work` once, `POINT_MS` from now and then only when the browser is idle: with no deadline, so it waits for as
 * long as the page is busy with the person's own input and drawing. Answers how to cancel it. Where there is no
 * `requestIdleCallback` (Safari), the delay alone.
 */
export function whenIdle(work: () => void): () => void {
	let idle: number | undefined;
	const timer = setTimeout(() => {
		if (typeof globalThis.requestIdleCallback === "function") idle = requestIdleCallback(work);
		else work();
	}, POINT_MS);
	return () => {
		clearTimeout(timer);
		if (idle !== undefined) cancelIdleCallback(idle);
	};
}

/**
 * Tells the others where this page's pointer is through `send`, best effort: when idle (`whenIdle`), one call in flight,
 * only the newest cell (the ones between are skipped). Touches no React state, so sending renders nothing.
 */
export function pointerSender(send: (cell: number | null) => Promise<unknown>) {
	let sent: number | null = null;
	let wanted: number | null = null;
	let busy = false;
	let cancel: (() => void) | undefined;
	function pump() {
		if (busy || cancel !== undefined || wanted === sent) return;
		cancel = whenIdle(() => {
			cancel = undefined;
			if (wanted === sent) return;
			sent = wanted;
			busy = true;
			// A lost move is replaced by the next one: nothing to report.
			send(sent)
				.catch(() => {})
				.finally(() => {
					busy = false;
					pump();
				});
		});
	}
	return {
		/** The pointer is over `cell` now (`null`: off the board). */
		point(cell: number | null) {
			wanted = cell;
			pump();
		},
		/** Drops what waits to be sent. */
		stop() {
			cancel?.();
			cancel = undefined;
			wanted = sent;
		},
	};
}
