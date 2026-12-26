// The inbox's tabs: what waits for the person, what they track in Linear instead, and everything there is.

import type { Counts, Message, Snapshot } from "./types.ts";

export type Tab = "pending" | "tracking" | "all";

export type Lists = Extract<Snapshot, { ok: true }>;

export const TABS: readonly { readonly tab: Tab; readonly title: string; readonly empty: string }[] = [
	{ tab: "pending", title: "Pending", empty: "Inbox zero — nothing pending." },
	{ tab: "tracking", title: "Tracking", empty: "Nothing tracked in Linear." },
	{ tab: "all", title: "All", empty: "No messages yet." },
];

/** Whether an open message is followed in Linear: finishing it unlinks its issue. */
function isTracked(message: Message): boolean {
	return message.status !== "done" && message.linear?.linked === true;
}

export function inTab(tab: Tab, message: Message): boolean {
	if (tab === "all") return true;
	return tab === "tracking" ? isTracked(message) : message.status === "pending" && !isTracked(message);
}

/** A tab's messages: as the server orders them, All by the latest change. */
export function messagesIn(tab: Tab, lists: Lists): Message[] {
	if (tab === "pending") return lists.pending.filter((message) => inTab(tab, message));
	if (tab === "tracking") return [...lists.pending, ...lists.triage].filter((message) => inTab(tab, message));
	const changed = new Map<Message, number>();
	for (const message of [...lists.pending, ...lists.triage, ...lists.done]) {
		changed.set(message, Date.parse(message.updated) || 0);
	}
	return [...changed.keys()].sort((a, b) => changed.get(b)! - changed.get(a)!);
}

/** How many messages a tab has; All counts the finished ones the snapshot leaves out too. */
export function countIn(tab: Tab, lists: Lists): number {
	if (tab !== "all") return messagesIn(tab, lists).length;
	const { counts } = lists.health;
	return counts.new + counts.triage + counts.pending + counts.done;
}

type Bucket = "pending" | "triage" | "done";

/** How many messages of one status a list has at most: as many as the server is asked for. */
export const LIST_LIMITS: Readonly<Record<Bucket, number>> = { pending: 300, triage: 300, done: 100 };

function bucketOf(status: string): Bucket {
	return status === "done" || status === "pending" ? status : "triage";
}

export function findMessage(lists: Lists, id: string): Message | undefined {
	return [...lists.pending, ...lists.triage, ...lists.done].find((entry) => entry.id === id);
}

/** The counts once a message went from status `from` (none: it is new) to `to`. */
export function countsMoved(counts: Counts, from: string | undefined, to: string | undefined): Counts {
	if (from === to) return counts;
	const next = { ...counts } as Record<string, number>;
	if (from !== undefined) next[from] = Math.max(0, (next[from] ?? 0) - 1);
	if (to !== undefined) next[to] = (next[to] ?? 0) + 1;
	return next as Counts;
}

/** `list` with `message` first among those of its status (new ones are listed before those in triage). */
function inserted(list: readonly Message[], message: Message, limit: number): Message[] {
	const at = message.status === "triage" ? list.findIndex((entry) => entry.status !== "new") : 0;
	const next = at < 0 ? [...list, message] : [...list.slice(0, at), message, ...list.slice(at)];
	const same = next.filter((entry) => entry.status === message.status);
	const over = same.length > limit ? same.at(-1) : undefined;
	return over === undefined ? next : next.filter((entry) => entry !== over);
}

/** The lists with `message` as it is now, which may be one they don't have yet: the latest change comes first. */
export function withMessage(lists: Lists, message: Message): Lists {
	const before = findMessage(lists, message.id);
	const to = bucketOf(message.status);
	const next = { ...lists };
	if (before?.status === message.status && before.updated === message.updated) {
		next[to] = lists[to].map((entry) => (entry.id === message.id ? message : entry));
		return next;
	}
	if (before !== undefined) {
		const from = bucketOf(before.status);
		next[from] = lists[from].filter((entry) => entry.id !== message.id);
	}
	next[to] = inserted(next[to], message, LIST_LIMITS[to]);
	const counts = countsMoved(lists.health.counts, before?.status, message.status);
	return { ...next, health: { ...lists.health, counts } };
}

/** The lists without the messages `ids`. */
export function withoutMessages(lists: Lists, ids: readonly string[]): Lists {
	const gone = new Set(ids);
	const kept = (list: Message[]) => list.filter((entry) => !gone.has(entry.id));
	const counts = ids.reduce(
		(now, id) => countsMoved(now, findMessage(lists, id)?.status, undefined),
		lists.health.counts,
	);
	return {
		...lists,
		pending: kept(lists.pending),
		triage: kept(lists.triage),
		done: kept(lists.done),
		health: { ...lists.health, counts },
	};
}

/** How many messages wait for the person: pending, and not followed in Linear instead. */
export function waitingIn(lists: Lists): number {
	return lists.health.counts.waiting ?? messagesIn("pending", lists).length;
}
