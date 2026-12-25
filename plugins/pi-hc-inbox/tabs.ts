// The inbox's tabs: what waits for the person, what they track in Linear instead, and everything there is.

import type { Message, Snapshot } from "./types.ts";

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

/** The lists with `message` as it is now, so that they are right before the server is asked again. */
export function withMessage(lists: Lists, message: Message): Lists {
	const listOf = (status: string) => (status === "done" ? "done" : status === "pending" ? "pending" : "triage");
	const before = [...lists.pending, ...lists.triage, ...lists.done].find((entry) => entry.id === message.id);
	if (before === undefined) return lists;
	const to = listOf(message.status);
	const next = { ...lists };
	if (listOf(before.status) === to) {
		next[to] = lists[to].map((entry) => (entry.id === message.id ? message : entry));
	} else {
		const from = listOf(before.status);
		next[from] = lists[from].filter((entry) => entry.id !== message.id);
		next[to] = [message, ...lists[to]];
	}
	if (before.status === message.status) return next;
	const counts: Record<string, number> = { ...lists.health.counts };
	counts[before.status] = Math.max(0, (counts[before.status] ?? 0) - 1);
	counts[message.status] = (counts[message.status] ?? 0) + 1;
	return { ...next, health: { ...lists.health, counts: counts as typeof lists.health.counts } };
}
