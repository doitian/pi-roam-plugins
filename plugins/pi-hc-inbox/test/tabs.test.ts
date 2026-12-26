// Which messages each tab has, and how a change moves one between them.

import assert from "node:assert/strict";
import { test } from "node:test";
import { countIn, type Lists, messagesIn, type Tab, waitingIn, withMessage, withoutMessages } from "../tabs.ts";
import type { Message } from "../types.ts";

const message = (id: string, status: string, day: number, linked?: boolean): Message => ({
	id,
	version: 1,
	status,
	source: "cli",
	subscribers: [],
	title: id,
	body: "",
	labels: [],
	questions: [],
	answers: [],
	created: "2026-01-01T00:00:00Z",
	updated: `2026-01-0${day}T00:00:00Z`,
	...(linked === undefined ? {} : { linear: { id: "l", identifier: "ABC-1", url: "https://linear.app", linked } }),
});

const lists: Lists = {
	ok: true,
	health: { version: "1", last_seq: 1, counts: { new: 0, triage: 2, pending: 3, done: 40 } },
	pending: [
		message("open", "pending", 2),
		message("tracked", "pending", 5, true),
		message("was", "pending", 1, false),
	],
	triage: [message("bot", "triage", 4), message("bot-tracked", "triage", 3, true)],
	done: [message("old", "done", 6, false)],
	suggestions: [],
	at: 0,
};
const ids = (tab: Tab, from: Lists = lists) => messagesIn(tab, from).map((entry) => entry.id);

test("tracked messages are in Tracking alone, and All has every message, the latest change first", () => {
	assert.deepEqual(ids("pending"), ["open", "was"]);
	assert.deepEqual(ids("tracking"), ["tracked", "bot-tracked"]);
	assert.deepEqual(ids("all"), ["old", "tracked", "bot", "bot-tracked", "open", "was"]);
	assert.deepEqual([countIn("pending", lists), countIn("tracking", lists), countIn("all", lists)], [2, 2, 45]);
});

test("a change moves a message at once", () => {
	const tracked = withMessage(lists, message("open", "pending", 7, true));
	assert.deepEqual([ids("pending", tracked), ids("tracking", tracked)], [["was"], ["open", "tracked", "bot-tracked"]]);
	assert.deepEqual(tracked.health.counts, lists.health.counts);
	const done = withMessage(tracked, message("open", "done", 8, false));
	assert.deepEqual([ids("tracking", done), ids("all", done)[0]], [["tracked", "bot-tracked"], "open"]);
	assert.deepEqual(done.health.counts, { new: 0, triage: 2, pending: 2, done: 41 });
});

test("a message the lists don't have yet comes first among those of its state, and is counted", () => {
	const pending = withMessage(lists, message("fresh", "pending", 7));
	assert.deepEqual(ids("pending", pending), ["fresh", "open", "was"]);
	assert.deepEqual(pending.health.counts, { new: 0, triage: 2, pending: 4, done: 40 });
	const fresh = withMessage(lists, message("fresh", "new", 7));
	const both = withMessage(fresh, message("next", "triage", 8));
	assert.deepEqual(
		both.triage.map((entry) => entry.id),
		["fresh", "next", "bot", "bot-tracked"],
	);
	assert.deepEqual(both.health.counts, { new: 1, triage: 3, pending: 3, done: 40 });
});

test("a list keeps as many messages as the server is asked for", () => {
	const done = Array.from({ length: 100 }, (_, i) => message(`d${i}`, "done", 1));
	const next = withMessage({ ...lists, done }, message("open", "done", 7));
	assert.deepEqual([next.done.length, next.done[0]!.id, next.done.at(-1)!.id], [100, "open", "d98"]);
});

test("deleted messages are gone and no longer counted", () => {
	const next = withoutMessages(lists, ["open", "old", "never seen"]);
	assert.deepEqual(ids("all", next), ["tracked", "bot", "bot-tracked", "was"]);
	assert.deepEqual(next.health.counts, { new: 0, triage: 2, pending: 2, done: 39 });
});

test("what waits is what the server counts, else what is pending and not tracked", () => {
	assert.equal(waitingIn(lists), 2);
	const counts = { ...lists.health.counts, waiting: 7 };
	assert.equal(waitingIn({ ...lists, health: { ...lists.health, counts } }), 7);
});

test("a message that changed comes first in its list", () => {
	assert.deepEqual(ids("pending", withMessage(lists, message("was", "pending", 9))), ["was", "open"]);
	assert.deepEqual(ids("pending", withMessage(lists, message("was", "pending", 1))), ["open", "was"]);
});
