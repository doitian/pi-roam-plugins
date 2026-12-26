// The inbox on page stand-ins. Finishing a message: it leaves, the next one arrives marked as new, and what was done is said
// outside of any message, with the finished one's title.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type EventSource, type JsonValue } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import type { RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { PaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { fireEvent, waitFor } from "@testing-library/dom";
import { InboxKind, InboxView } from "../contract.ts";
import { INBOX_ROW, WaitingBadge } from "../rail-badge.tsx";
import type { HistoryEntry, InboxDelta, Message, Snapshot } from "../types.ts";
import inboxWeb from "../web.tsx";

const pi = ids.workspace("pi");
const inbox = ids.thing("i1", InboxKind);
const at = "2026-01-01T00:00:00Z";

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let messages: Message[];
/** Lets a held `done` answer. */
let answer: (() => void) | undefined;
let answered: unknown[];
let held: boolean;
/** Whether the lists tell of a change only once `tell` is called. */
let late: boolean;
let reads: string[];
/** Refuses to read a message. */
let away: boolean;
let seq: number;
let inboxNow: ReturnType<typeof standInValue<JsonValue>>;
let waitingNow: ReturnType<typeof standInValue<number>>;
let sources: EventSource<InboxDelta>[];

function snapshot(): Snapshot {
	const by = (status: string) => messages.filter((message) => message.status === status);
	return {
		ok: true,
		health: {
			version: "1",
			last_seq: seq,
			linear: true,
			counts: { new: 0, triage: 0, pending: by("pending").length, done: by("done").length },
		},
		pending: by("pending"),
		triage: [],
		done: by("done"),
		suggestions: [],
		at: 0,
	};
}

const publish = (next: Snapshot | null) => inboxNow.set(next as unknown as JsonValue);
function emit(delta: InboxDelta) {
	for (const source of sources) source.emit(delta);
}

/** Makes `next` of its message, as the server does: the lists tell it, then an event. */
function change(next: Message, entry: Partial<HistoryEntry> = {}, payloadChanged = false) {
	const known = messages.some((message) => message.id === next.id);
	const full = { at, version: next.version, event: "updated", ...entry };
	const stored = { ...next, history: [...(next.history ?? []), full] };
	messages = known ? messages.map((message) => (message.id === next.id ? stored : message)) : [stored, ...messages];
	seq++;
	if (late) return;
	publish(snapshot());
	const { payload: _payload, history: _history, ...message } = next;
	emit({ kind: "message", seq, change: full, message, ...(payloadChanged ? { payloadChanged } : {}) });
}

beforeEach(async () => {
	late = false;
	reads = [];
	away = false;
	seq = 1;
	sources = [];
	held = false;
	answer = undefined;
	answered = [];
	messages = ["First", "Second", "Third"].map((title, i) => ({
		id: `m${i + 1}`,
		version: 1,
		status: "pending",
		source: "cli",
		subscribers: [],
		title,
		body: `${title} body`,
		labels: [],
		questions: [],
		answers: [],
		history: [],
		created: at,
		updated: at,
	}));
	waitingNow = standInValue<number>(3);
	inboxNow = standInValue(snapshot() as unknown as JsonValue);
	const unused = async () => null;
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: inbox, kind: InboxKind.name, name: "HC Inbox", ticks: ["read", "write"] }],
			},
			serve: [
				standIn(InboxKind, ({ self }) => ({
					waiting: () => waitingNow.watch(self),
					inbox: () => inboxNow.watch(self),
					changed: () => {
						const source = self.events<InboxDelta>();
						sources.push(source);
						return source;
					},
					snapshot: async () => {
						publish(snapshot());
						return snapshot();
					},
					message: async ({ id }: { id: string }) => {
						reads.push(id);
						if (away) throw new Error("cannot reach hc-inbox");
						return messages.find((message) => message.id === id)!;
					},
					done: async ({ id }: { id: string }) => {
						if (held) {
							const { promise, resolve } = Promise.withResolvers<void>();
							answer = resolve;
							await promise;
						}
						const done = { ...messages.find((message) => message.id === id)!, status: "done", version: 2 };
						change(done, { event: "answered", done: true });
						return done;
					},
					review: unused,
					reply: unused,
					answer: async (args: { id: string; answers: unknown[] }) => {
						answered = args.answers;
						return messages.find((message) => message.id === args.id)!;
					},
					dismiss: unused,
					forward: unused,
					trackLinear: async ({ id }: { id: string }) => {
						const linear = { id: "l1", identifier: "ABC-1", url: "https://linear.app/x/ABC-1", linked: true };
						change(
							{ ...messages.find((message) => message.id === id)!, linear, version: 2 },
							{ event: "linear" },
						);
						return messages.find((message) => message.id === id)!;
					},
					unlinkLinear: unused,
					readPath: unused,
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "coding", "commands"],
			facets: [{ name: "ian.hc-inbox", facet: inboxWeb }],
			address: `/w/${pi}/t/${inbox}?view=${InboxView}`,
		},
		context,
	);
	page.render(<Page />);
	await page.screen.findByRole("heading", { name: "First" });
});
afterEach(() => page.close(context));

const shown = () => document.querySelector("h2")?.textContent;
const toast = () => document.querySelector("output")?.textContent;
const has = (name: string) => document.querySelector(`.${name}`) !== null;
const press = (name: string) => fireEvent.click(page.screen.getByRole("button", { name }));

it("slides to the next message, and says what was done outside of it", async () => {
	press("Done");
	await waitFor(() => assert.ok(has("hci-detail-leaving")));
	assert.equal(shown(), "First", "the finished one is what leaves");
	assert.equal(toast(), "Marked doneFirst");
	await waitFor(() => assert.equal(shown(), "Second"));
	assert.ok(has("hci-detail-arrived") && has("hci-row-arrived"));
	assert.ok(page.screen.queryByText("Loading…") === null);
	assert.ok(document.querySelector("main output") === null, "the notice is in no message");
	// Picking one oneself isn't an arrival.
	fireEvent.click(page.screen.getByRole("button", { name: /^Third/ }));
	await waitFor(() => assert.equal(shown(), "Third"));
	assert.ok(!has("hci-detail-arrived") && !has("hci-row-arrived"));
	assert.deepEqual(page.errors, []);
});

it("leaves the person where they went while a message was being finished", async () => {
	held = true;
	press("Done");
	await waitFor(() => assert.ok(answer !== undefined));
	fireEvent.click(page.screen.getByRole("button", { name: /^Third/ }));
	await waitFor(() => assert.equal(shown(), "Third"));
	answer!();
	await waitFor(() => assert.equal(toast(), "Marked doneFirst"));
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.equal(shown(), "Third");
});

it("ends on an empty inbox after the last one", async () => {
	for (const title of ["First", "Second", "Third"]) {
		await waitFor(() => assert.ok(shown() === title && !has("hci-detail-leaving")));
		press("Done");
	}
	await waitFor(() => assert.equal(shown(), undefined));
	assert.ok(page.screen.queryByText(/Inbox zero/) !== null);
	assert.equal(toast(), "Marked doneThird");
});

it("keeps an own answer and the choices of a question apart", async () => {
	const question = { prompt: "When?", choices: ["Friday", "Monday"] };
	const questions = [
		{ ...question, id: "q1", multi: false },
		{ ...question, id: "q2", multi: true },
	];
	messages = messages.map((message) => ({ ...message, questions }));
	press("Refresh");
	await page.screen.findAllByText("When?");
	const others = () => page.screen.getAllByRole<HTMLInputElement>("textbox", { name: "Other (your own answer)" });
	const checked = () =>
		[...document.querySelectorAll<HTMLInputElement>(".hci-choice input")].map((box) => box.checked);
	const [friday1, , friday2, monday2] = document.querySelectorAll<HTMLInputElement>(".hci-choice input");
	for (const box of [friday1!, friday2!, monday2!]) fireEvent.click(box);
	assert.deepEqual(checked(), [true, false, true, true]);

	fireEvent.change(others()[0]!, { target: { value: "  " } });
	assert.deepEqual(checked(), [true, false, true, true], "blanks are no answer");
	fireEvent.change(others()[0]!, { target: { value: "Tuesday" } });
	fireEvent.change(others()[1]!, { target: { value: "Never" } });
	assert.deepEqual(checked(), [false, false, false, false]);

	fireEvent.click(friday2!);
	assert.deepEqual(checked(), [false, false, true, false]);
	assert.deepEqual(
		others().map((input) => input.value),
		["Tuesday", ""],
	);
	press("Send answers & finish");
	await waitFor(() =>
		assert.deepEqual(answered, [
			{ question: "q1", selected: [], other: "Tuesday" },
			{ question: "q2", selected: ["Friday"] },
		]),
	);
});

it("moves a message tracked in Linear to Tracking, and has everything in All", async () => {
	const tab = (name: RegExp) => page.screen.getByRole("tab", { name });
	const rows = () => [...document.querySelectorAll(".hci-row-title")].map((row) => row.textContent);
	press("Linear");
	fireEvent.click(await page.screen.findByRole("button", { name: "Track in Linear" }));
	await waitFor(() => assert.equal(shown(), "Second"));
	assert.equal(toast(), "Tracked in LinearFirst");
	await waitFor(() => assert.deepEqual(rows(), ["Second", "Third"]));
	press("Done");
	await waitFor(() => assert.equal(shown(), "Third"));

	fireEvent.click(tab(/^Tracking\s*1$/));
	await waitFor(() => assert.equal(shown(), "First"));
	await waitFor(() => assert.deepEqual(rows(), ["First"]));
	fireEvent.click(tab(/^All\s*3$/));
	await waitFor(() => assert.deepEqual(rows().sort(), ["First", "Second", "Third"]));
	// What is finished in All stays there, and so does the person.
	press("Done");
	await waitFor(() => assert.equal(toast(), "Marked doneFirst"));
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.equal(shown(), "First");
	assert.equal(tab(/^Tracking/).textContent, "Tracking0");
	assert.deepEqual(page.errors, []);
});

const rowTitles = () => [...document.querySelectorAll(".hci-row-title")].map((row) => row.textContent);
const message = (id: string) => messages.find((entry) => entry.id === id)!;

it("shows a new message as the server tells of it, and never asks for the lists", async () => {
	const intervals: unknown[] = [];
	const { setInterval } = globalThis;
	globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
		intervals.push(args[1]);
		return setInterval(...args);
	}) as typeof setInterval;
	try {
		change({ ...message("m1"), id: "m4", title: "Fourth", history: [] }, { event: "created" });
		await waitFor(() => assert.deepEqual(rowTitles(), ["Fourth", "First", "Second", "Third"]));
		fireEvent.click(page.screen.getByRole("button", { name: /^Fourth/ }));
		await waitFor(() => assert.equal(shown(), "Fourth"));
	} finally {
		globalThis.setInterval = setInterval;
	}
	assert.ok(!intervals.includes(1800) && !intervals.includes(2000));
	assert.ok(page.log.calls.every(({ method }) => method !== "snapshot"));
});

it("keeps the open message as it is, with one read of it", async () => {
	messages = messages.map((entry) => (entry.id === "m2" ? { ...entry, payload: { ticket: "one" } } : entry));
	fireEvent.click(page.screen.getByRole("button", { name: /^Second/ }));
	const payload = () => document.querySelector(".hci-payload")?.textContent;
	await waitFor(() => assert.match(payload() ?? "", /one/));
	reads = [];

	change({ ...message("m2"), title: "Second, again", version: 2 }, { ops: [{ title: "Second, again" }] });
	await waitFor(() => assert.equal(shown(), "Second, again"));
	assert.match(payload() ?? "", /one/, "an event leaves the payload out");
	change(message("m2"), { event: "delivered", ok: true, to: { kind: "bot", address: "triage" } });
	await page.screen.findByText("History (2)");
	assert.deepEqual(reads, []);

	const entry = { ops: [{ payload: { ticket: "two" } }] };
	change({ ...message("m2"), payload: { ticket: "two" }, version: 3 }, entry, true);
	await waitFor(() => assert.match(payload() ?? "", /two/));
	await page.screen.findByText("History (3)");
	assert.deepEqual(reads, ["m2"]);
	assert.deepEqual(page.errors, []);
});

it("leaves a message that is deleted for good", async () => {
	messages = messages.filter((entry) => entry.id !== "m1");
	seq++;
	publish(snapshot());
	emit({ kind: "purged", seq, ids: ["m1"] });
	await waitFor(() => assert.equal(shown(), "Second"));
	assert.deepEqual(rowTitles(), ["Second", "Third"]);
	assert.deepEqual(page.errors, []);
});

it("doesn't show a finished message again before the lists tell of it", async () => {
	late = true;
	press("Done");
	await waitFor(() => assert.equal(shown(), "Second"));
	assert.deepEqual(rowTitles(), ["Second", "Third"]);
	publish(snapshot());
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.equal(shown(), "Second");
	assert.deepEqual(rowTitles(), ["Second", "Third"]);
});

it("says that the server can't be reached, keeping the lists in view", async () => {
	publish({ ok: false, error: "cannot reach hc-inbox" });
	await page.screen.findByText("cannot reach hc-inbox");
	await page.screen.findByText("offline");
	assert.deepEqual(rowTitles(), ["First", "Second", "Third"]);
	press("Refresh");
	await page.screen.findByText("live");
	assert.ok(page.screen.queryByText("cannot reach hc-inbox") === null);
});

it("reads a message again that couldn't be read while the server was away", async () => {
	messages = messages.map((entry) => (entry.id === "m2" ? { ...entry, payload: { ticket: "one" } } : entry));
	away = true;
	publish({ ok: false, error: "server away" });
	await page.screen.findByText("offline");
	fireEvent.click(page.screen.getByRole("button", { name: /^Second/ }));
	const failure = () => document.querySelector(".hci-detail-scroll > .hci-error");
	await waitFor(() => assert.ok(failure() !== null));
	away = false;
	seq++;
	publish(snapshot());
	await waitFor(() => assert.match(document.querySelector(".hci-payload")?.textContent ?? "", /one/));
	assert.ok(failure() === null);
});

it("follows nothing in a pane that doesn't show, and is up to date once it does", async () => {
	const at = (inView: boolean) =>
		page.render(
			<PaneShown value={inView}>
				<Page />
			</PaneShown>,
		);
	const rows = () => [...document.querySelectorAll(".hci-row-title")].map((row) => row.textContent);
	at(true);
	// Drawn anew inside the pane.
	await new Promise((resolve) => setTimeout(resolve, 50));
	await waitFor(() => assert.deepEqual([rows().length, shown()], [3, "First"]));
	at(false);
	await new Promise((resolve) => setTimeout(resolve, 50));
	const before = reads.length;
	change({ ...messages[0]!, id: "m4", title: "Fourth" }, { event: "created" });
	change({ ...messages.find(({ id }) => id === "m1")!, title: "First, again", version: 2 });
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.deepEqual([rows(), shown(), reads.length], [["First", "Second", "Third"], "First", before]);

	at(true);
	await waitFor(() => assert.equal(rows()[0], "Fourth"));
	await waitFor(() => assert.equal(shown(), "First, again"));
	assert.equal(reads.length, before + 1, "what it missed takes one read");
	assert.deepEqual(page.errors, []);
});

it("shows how many messages wait on its row in the rail, and nothing for none", async () => {
	const row = {
		kind: "thing",
		workspace: pi,
		thing: inbox,
		thingKind: InboxKind.name,
		letIn: true,
	} as unknown as RailRow;
	page.render(<WaitingBadge row={row} />);
	const badge = () => document.querySelector<HTMLElement>(".hci-rail-badge");
	await waitFor(() => assert.equal(badge()?.textContent, "3"));
	assert.equal(badge()?.title, "3 messages wait for you");
	waitingNow.set(1);
	await waitFor(() => assert.equal(badge()?.title, "1 message waits for you"));
	waitingNow.set(120);
	await waitFor(() => assert.equal(badge()?.textContent, "99+"));
	waitingNow.set(0);
	await waitFor(() => assert.equal(badge()?.textContent, undefined));
	assert.deepEqual(page.errors, []);
});

/** Presses `key` where the focus is, as a keyboard does. */
const key = (name: string, more: KeyboardEventInit = {}) => {
	const code = /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : /^\d$/.test(name) ? `Digit${name}` : name;
	return fireEvent.keyDown(document.activeElement ?? document.body, { key: name, code, ...more });
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 30));
/** Answers `window.confirm`, and has what it asked. */
function confirming(answer: boolean): string[] {
	const asked: string[] = [];
	window.confirm = (words) => {
		asked.push(words ?? "");
		return answer;
	};
	return asked;
}

it("moves through messages and acts on them with hc-inbox-tui's keys", async () => {
	await settled();
	key("j");
	await waitFor(() => assert.equal(shown(), "Second"));
	key("G", { shiftKey: true });
	await waitFor(() => assert.equal(shown(), "Third"));
	key("j");
	await settled();
	assert.equal(shown(), "Third", "the last one has none after it");
	key("k");
	await waitFor(() => assert.equal(shown(), "Second"));
	key("g");
	await waitFor(() => assert.equal(shown(), "First"));

	const tab = () => document.querySelector('[role="tab"][aria-selected="true"] span')?.textContent;
	for (const [name, wanted] of [
		["a", "Tracking"],
		["a", "All"],
		["a", "Pending"],
		["A", "All"],
		["a", "Pending"],
	] as const) {
		key(name, { shiftKey: name === "A" });
		await waitFor(() => assert.equal(tab(), wanted));
	}
	await waitFor(() => assert.equal(shown(), "First"));

	key("f");
	await waitFor(() => assert.equal((document.activeElement as HTMLInputElement).placeholder, "bot:triage or hc:t12"));
	key("d");
	await settled();
	assert.equal(shown(), "First", "a letter typed in a field is the field's");
	key("Escape");
	await waitFor(() => assert.ok(page.screen.queryByPlaceholderText("bot:triage or hc:t12") === null));

	key("d");
	await waitFor(() => assert.equal(shown(), "Second"));
	assert.equal(toast(), "Marked doneFirst");
	assert.deepEqual(page.errors, []);
});

it("leaves Enter and Space to a focused button, and browser shortcuts alone", async () => {
	await settled();
	const done = page.screen.getByRole("button", { name: "Done" });
	done.focus();
	assert.ok(key("Enter"), "not taken: the button is pressed by it");
	assert.ok(key(" ", { code: "Space" }));
	document.body.focus();
	done.blur();
	for (const more of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
		// Not K: with Cmd or Ctrl it is Pi's command menu.
		for (const name of ["d", "f", "l", "p", "r", "j", "x"]) assert.ok(key(name, more), `${name} with a modifier`);
	}
	assert.ok(key("Tab"));
	await settled();
	assert.equal(shown(), "First");
});

it("answers questions from the keyboard, sending only when told", async () => {
	window.HTMLElement.prototype.scrollIntoView = () => {};
	const questions = [
		{ id: "q1", prompt: "When?", choices: ["Friday", "Monday"], multi: false },
		{ id: "q2", prompt: "Who?", choices: ["Ann", "Ben"], multi: true },
	];
	messages = messages.map((message) => ({ ...message, questions }));
	press("Refresh");
	await page.screen.findByText("When?");
	(document.activeElement as HTMLElement | null)?.blur();
	const checked = () =>
		[...document.querySelectorAll<HTMLInputElement>(".hci-choice input")].map((box) => box.checked);
	const pressed = async (name: string) => {
		key(name);
		await settled();
	};
	await pressed("2");
	assert.deepEqual(checked(), [false, true, false, false]);
	await pressed("1");
	assert.deepEqual(checked(), [true, false, false, false], "still the first question");
	await pressed("Enter");
	await pressed("1");
	await pressed("2");
	assert.deepEqual(checked(), [true, false, true, true]);
	await pressed("o");
	assert.equal((document.activeElement as HTMLInputElement).placeholder, "Something else…");
	fireEvent.change(document.activeElement!, { target: { value: "Cleo" } });
	await pressed("Enter");
	assert.equal(document.activeElement?.textContent, "Send answers & finish");
	assert.deepEqual(answered, [], "nothing is sent before that button is pressed");
});

it("asks before a key drops what is unsent", async () => {
	await settled();
	const reply = page.screen.getByPlaceholderText(/Write a reply/);
	fireEvent.change(reply, { target: { value: "Half a thought" } });
	const asked = confirming(false);
	for (const name of ["j", "d", "x"]) {
		key(name);
		await settled();
		assert.equal(shown(), "First", name);
	}
	assert.equal(asked.length, 3);
	confirming(true);
	key("j");
	await waitFor(() => assert.equal(shown(), "Second"));
});

it("lists its keys", async () => {
	await settled();
	key("?", { code: "Slash", shiftKey: true });
	const list = await page.screen.findByRole("dialog", { name: "Keys" });
	assert.match(list.textContent ?? "", /Next messageJ/);
	assert.match(list.textContent ?? "", /Pick a numbered choice1 – 9/);
	key("d");
	await settled();
	assert.equal(shown(), "First", "nothing happens behind the list");
	key("Escape");
	await waitFor(() => assert.ok(page.screen.queryByRole("dialog", { name: "Keys" }) === null));
	assert.deepEqual(page.errors, []);
});

it("takes the keyboard when opened from the rail, not from a field", async () => {
	await settled();
	const root = () => document.querySelector<HTMLElement>(".hci-root")!;
	const outside = (tag: "a" | "input") => {
		const element = document.createElement(tag);
		if (element instanceof window.HTMLAnchorElement) element.href = "#";
		document.body.append(element);
		element.focus();
		assert.ok(document.activeElement === element);
		return element;
	};
	const inView = (value: boolean) =>
		page.render(
			<PaneShown value={value}>
				<Page />
			</PaneShown>,
		);
	inView(false);
	await settled();
	await waitFor(() => assert.ok(root() !== null));
	const link = outside("a");
	inView(true);
	await waitFor(() => assert.ok(document.activeElement === root()));
	await waitFor(() => assert.equal(shown(), "First"));
	key("j");
	await waitFor(() => assert.equal(shown(), "Second"));

	// Its row clicked again while it shows.
	link.focus();
	INBOX_ROW.prehold!({} as RailRow, (() => {}) as never);
	fireEvent.click(link);
	await waitFor(() => assert.ok(document.activeElement === root()));

	inView(false);
	await settled();
	const field = outside("input");
	inView(true);
	await settled();
	assert.ok(document.activeElement === field, "typing elsewhere goes on");
	// Pressed, then let go elsewhere: the next click is in the field.
	INBOX_ROW.prehold!({} as RailRow, (() => {}) as never);
	fireEvent.click(field);
	await settled();
	assert.ok(document.activeElement === field);
	for (const element of [link, field]) element.remove();
});
