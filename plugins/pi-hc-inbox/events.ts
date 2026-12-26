// The server's event stream as data: its frames, what an event makes of the lists, and what open views hear of it.

import { listItem } from "./hc.ts";
import { countsMoved, findMessage, type Lists, withMessage, withoutMessages } from "./tabs.ts";
import type { HistoryEntry, InboxDelta, InboxStreamEvent } from "./types.ts";

export type Frame = { readonly event: string; readonly id: string | undefined; readonly data: string };

function frameOf(block: string): Frame | undefined {
	let event = "message";
	let id: string | undefined;
	const data: string[] = [];
	for (const line of block.split("\n")) {
		if (line === "" || line.startsWith(":")) continue;
		const colon = line.indexOf(":");
		const field = colon < 0 ? line : line.slice(0, colon);
		const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
		if (field === "event") event = value;
		else if (field === "id") id = value;
		else if (field === "data") data.push(value);
	}
	return data.length === 0 ? undefined : { event, id, data: data.join("\n") };
}

/** Takes server-sent events in as text, however it is cut, and hands each whole frame to `onFrame`. */
export function frameReader(onFrame: (frame: Frame) => void): (text: string) => void {
	let rest = "";
	return (text) => {
		// A chunk may end between the two characters of a line's end: they are joined with the next one.
		const blocks = (rest + text).replaceAll("\r\n", "\n").split("\n\n");
		rest = blocks.pop()!;
		for (const block of blocks) {
			const frame = frameOf(block);
			if (frame !== undefined) onFrame(frame);
		}
	};
}

/** The event a frame carries; `undefined` for a kind this plugin doesn't know. Throws for data that isn't JSON. */
export function eventOf(frame: Frame): InboxStreamEvent | undefined {
	const value = JSON.parse(frame.data) as Partial<Record<string, unknown>> | null;
	if (value === null || typeof value !== "object" || typeof value.seq !== "number") return undefined;
	const kind = value.kind ?? frame.event;
	if (kind === "purged" && Array.isArray(value.ids)) return { ...value, kind } as InboxStreamEvent;
	const known = kind === "message" || value.kind === undefined;
	const whole = typeof value.message === "object" && value.message !== null && typeof value.change === "object";
	return known && whole ? ({ ...value, kind: "message" } as InboxStreamEvent) : undefined;
}

/** The lists after `event`; one they have already taken in (its `seq` is not after theirs) changes nothing. */
export function withEvent(lists: Lists, event: InboxStreamEvent): Lists {
	if (event.seq <= lists.health.last_seq) return lists;
	const health = { ...lists.health, last_seq: event.seq, counts: event.counts ?? lists.health.counts };
	if (event.kind !== "purged") {
		// Read into the lists as it became later: an event from while they were read doesn't take it back.
		const listed = findMessage(lists, event.message.id);
		if (listed !== undefined && listed.version > event.message.version) return { ...lists, health };
	}
	const next =
		event.kind === "purged" ? withoutMessages(lists, event.ids) : withMessage(lists, listItem(event.message));
	const counts = event.counts ?? countsAfter(lists, next, event);
	return { ...next, health: { ...health, counts }, at: Date.now() };
}

/** The counts after an event that tells none (0.7). */
function countsAfter(lists: Lists, next: Lists, event: InboxStreamEvent) {
	if (event.kind === "purged") return next.health.counts;
	const listed = findMessage(lists, event.message.id) !== undefined;
	if (listed || event.change.event === "created") return next.health.counts;
	// Not listed and not new: one of the finished messages the lists leave out.
	return countsMoved(lists.health.counts, "done", event.message.status);
}

function changesPayload(change: HistoryEntry): boolean {
	if (change.event !== "updated" || !Array.isArray(change.ops)) return false;
	// Whether the operation is named `payload` or `set_payload`.
	return change.ops.some(
		(op) => op !== null && typeof op === "object" && Object.keys(op).some((name) => name.endsWith("payload")),
	);
}

export function deltaOf(event: InboxStreamEvent): InboxDelta {
	if (event.kind === "purged") return { kind: "purged", seq: event.seq, ids: event.ids };
	const { seq, change, message } = event;
	return {
		kind: "message",
		seq,
		change,
		message: listItem(message),
		...(changesPayload(change) ? { payloadChanged: true } : {}),
	};
}
