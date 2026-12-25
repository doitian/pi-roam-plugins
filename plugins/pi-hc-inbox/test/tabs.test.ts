// Which messages each tab has, and how a change moves one between them.

import assert from "node:assert/strict";
import { test } from "node:test";
import { countIn, type Lists, messagesIn, type Tab, withMessage } from "../tabs.ts";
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
	assert.equal(withMessage(lists, message("unknown", "done", 8)), lists);
});
