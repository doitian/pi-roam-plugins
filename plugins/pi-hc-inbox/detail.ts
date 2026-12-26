// The open message as the page has it: read once in full, then kept as it is by what is heard of it since.

import type { HistoryEntry, Message } from "./types.ts";

/** Names an entry the same in an event and in a full read, whose operations may carry more. */
function entryKey(entry: HistoryEntry): string {
	const { at, version, event, to, attempt, reply } = entry;
	return JSON.stringify([at, version, event, to ?? null, attempt ?? null, reply === true]);
}

function joined(first: readonly HistoryEntry[], more: readonly HistoryEntry[]): HistoryEntry[] {
	const known = new Set(first.map(entryKey));
	return [...first, ...more.filter((entry) => !known.has(entryKey(entry)))];
}

/** The message once `full` was read, unless more was heard of it while it was. */
export function withFull(now: Message | undefined, full: Message): Message {
	if (now?.id !== full.id) return full;
	const newest = now.version > full.version ? { ...now, payload: full.payload } : full;
	return { ...newest, history: joined(full.history ?? [], now.history ?? []) };
}

/** The message after `update` (an event's, or a call's answer), keeping what the update leaves out. */
export function withUpdate(now: Message, update: Message, change?: HistoryEntry): Message {
	const newest = update.version < now.version ? now : { ...update, payload: update.payload ?? now.payload };
	const heard = [...(update.history ?? []), ...(change === undefined ? [] : [change])];
	return { ...newest, history: joined(now.history ?? [], heard) };
}
