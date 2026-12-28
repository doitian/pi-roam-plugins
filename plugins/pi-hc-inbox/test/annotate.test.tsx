// Annotating a review on page stand-ins: selecting text offers Approve, Comment and Reject at the mouse; a comment is
// written there without scrolling; what is sent quotes the source in document order.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type JsonValue } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import { InboxKind, InboxView } from "../contract.ts";
import type { InboxDelta, Message, Snapshot } from "../types.ts";
import inboxWeb from "../web.tsx";

const pi = ids.workspace("pi");
const inbox = ids.thing("i1", InboxKind);
const text = "# Plan\n\nKeep the `old` path.\n\n1. drop the table\n2. ship on Friday\n";
const message: Message = {
	id: "m1",
	version: 1,
	status: "pending",
	source: "cli",
	subscribers: [],
	title: "Review the plan",
	body: "",
	labels: [],
	questions: [],
	answers: [],
	review: { kind: "file", path: "/tmp/plan.md" },
	history: [],
	created: "2026-01-01T00:00:00Z",
	updated: "2026-01-01T00:00:00Z",
};
const lists: Snapshot = {
	ok: true,
	health: { version: "1", last_seq: 1, counts: { new: 0, triage: 0, pending: 1, done: 0 } },
	pending: [message],
	triage: [],
	done: [],
	suggestions: [],
	at: 0,
};
const file = { kind: "file", root: "/tmp", rel: "plan.md", name: "plan.md", text, size: text.length };

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let sent: { text: string; finish?: boolean }[];
let scrolls: number;
beforeEach(async () => {
	sent = [];
	scrolls = 0;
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
					waiting: () => standInValue<number>(1).watch(self),
					inbox: () => standInValue(lists as unknown as JsonValue).watch(self),
					changed: () => self.events<InboxDelta>(),
					snapshot: async () => lists,
					message: async () => message,
					review: async () => ({ ...file, truncated: false, markdown: true, binary: false }),
					reply: async (args: { text: string; finish?: boolean }) => {
						sent.push(args);
						return { ...message, version: 2 };
					},
					answer: unused,
					done: unused,
					dismiss: unused,
					forward: unused,
					trackLinear: unused,
					unlinkLinear: unused,
					readPath: unused,
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "coding"],
			facets: [{ name: "ian.hc-inbox", facet: inboxWeb }],
			address: `/w/${pi}/t/${inbox}?view=${InboxView}`,
		},
		context,
	);
	// jsdom hides a popover and has no way to show it.
	window.HTMLElement.prototype.showPopover = function () {
		this.style.display = "block";
	};
	window.HTMLElement.prototype.hidePopover = function () {
		this.style.display = "none";
	};
	// Nor has it highlights or a layout: a highlight is a set, and every range is where a click at (120, 200) falls.
	Object.assign(CSS, { highlights: new Map() });
	Object.assign(globalThis, { Highlight: Set });
	window.Range.prototype.getClientRects = () => [new window.DOMRect(100, 190, 100, 20)] as unknown as DOMRectList;
	window.Element.prototype.scrollIntoView = () => {
		scrolls++;
	};
	page.render(<Page />);
	await page.screen.findByText("the table");
});
afterEach(() => page.close(context));

/** Drags over the whole element that shows `words`, letting go at (120, 200). */
async function select(words: string) {
	const element = await page.screen.findByText(
		(_, node) => ["P", "LI"].includes(node?.tagName ?? "") && node?.textContent === words,
	);
	fireEvent.mouseDown(element, { button: 0 });
	const range = document.createRange();
	range.selectNodeContents(element);
	window.getSelection()!.removeAllRanges();
	window.getSelection()!.addRange(range);
	fireEvent.mouseUp(element, { button: 0, clientX: 120, clientY: 200 });
	await page.screen.findByRole("toolbar", { name: "Annotate selection" });
	// The page's effects (its listeners) come just after what it draws.
	await new Promise((resolve) => setTimeout(resolve, 20));
}

const marked = () =>
	Object.fromEntries(
		["good", "comment", "delete"].map((kind) => [
			kind,
			[...(CSS.highlights.get(`ian-hc-inbox-${kind}`) ?? [])].map((range) => String(range)),
		]),
	);
const popup = () => document.querySelector<HTMLElement>("[data-annotate]");
const button = (name: string) => page.screen.getByRole("button", { name });

it("annotates at the mouse, without scrolling, and sends what plannotator-tui would", async () => {
	await select("ship on Friday");
	assert.deepEqual([popup()!.style.left, popup()!.style.top], ["120px", "210px"]);

	const focused: (FocusOptions | undefined)[] = [];
	const focus = window.HTMLElement.prototype.focus;
	window.HTMLElement.prototype.focus = function (options) {
		if (this.tagName === "TEXTAREA") focused.push(options);
		focus.call(this, options);
	};
	fireEvent.click(button("Comment"));
	const box = await page.screen.findByRole("textbox", { name: "Comment" });
	window.HTMLElement.prototype.focus = focus;
	assert.ok(document.activeElement === box, "ready to type");
	assert.deepEqual(focused, [{ preventScroll: true }]);
	assert.deepEqual([popup()!.style.left, popup()!.style.top], ["120px", "210px"], "the box is where the menu was");
	assert.ok(button("Add comment").hasAttribute("disabled"), "a comment needs words");
	fireEvent.change(box, { target: { value: "Which one?" } });
	// Neither a scroll nor a press elsewhere loses what was written.
	fireEvent.scroll(window);
	fireEvent.mouseDown(document.body);
	assert.equal((page.screen.getByRole("textbox", { name: "Comment" }) as HTMLTextAreaElement).value, "Which one?");
	fireEvent.keyDown(box, { key: "Enter", metaKey: true });
	await page.screen.findByText("Comment added · 1 in total");
	assert.ok(document.activeElement === document.body, "the focus isn't taken to the list");

	await select("Keep the old path.");
	fireEvent.click(button("Approve"));
	await page.screen.findByText("Approve added · 2 in total");
	await select("drop the table");
	fireEvent.click(button("Reject"));
	await page.screen.findByText("Reject added · 3 in total");
	assert.equal(scrolls, 0);
	const all = { good: ["Keep the old path."], comment: ["ship on Friday"], delete: ["drop the table"] };
	assert.deepEqual(marked(), all, "each passage stays marked");
	fireEvent.click(button("Source"));
	await page.screen.findByRole("button", { name: "Rendered" });
	assert.deepEqual(marked(), {
		good: ["Keep the `old` path."],
		comment: ["2. ship on Friday"],
		delete: ["1. drop the table"],
	});
	fireEvent.click(button("Rendered"));
	await page.screen.findByText("the table");
	assert.deepEqual(marked(), all);

	fireEvent.click(button("Send annotations"));
	await page.screen.findByText(/Annotations sent/);
	assert.deepEqual(
		sent.map((reply) => reply.text),
		[
			[
				"# Annotations on plan.md",
				"",
				"## Annotation 1 (line 3)",
				'Looks good: "Keep the `old` path."',
				"",
				"## Annotation 2 (line 5)",
				"Remove this:",
				"```",
				"1. drop the table",
				"```",
				"> I don't want this.",
				"",
				"## Annotation 3 (line 6)",
				'Comment on: "2. ship on Friday"',
				"> Which one?",
			].join("\n"),
		],
	);
	assert.deepEqual(marked(), { good: [], comment: [], delete: [] }, "nothing marked once sent");
	assert.deepEqual(page.errors, []);
});

it("shows the note of a marked passage on a click, and unmarks it with the note", async () => {
	await select("drop the table");
	fireEvent.click(button("Reject"));
	await page.screen.findByText("Reject added · 1 in total");
	const passage = page.screen.getByText("the table");
	fireEvent.mouseDown(passage, { button: 0 });
	fireEvent.mouseUp(passage, { button: 0, clientX: 120, clientY: 200 });
	await page.screen.findByText("Reject", { selector: "span" });
	fireEvent.click(document.querySelector<HTMLElement>("[data-annotate=note] button")!);
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.deepEqual(marked(), { good: [], comment: [], delete: [] });
	assert.equal(document.querySelectorAll("[data-annotate=note]").length, 0);
});

it("closes the choices on a scroll, Escape or a press elsewhere", async () => {
	const closings = {
		scroll: () => fireEvent.scroll(window),
		escape: () => fireEvent.keyDown(document.body, { key: "Escape" }),
		press: () => fireEvent.mouseDown(document.body),
	};
	for (const [name, close] of Object.entries(closings)) {
		await select("drop the table");
		close();
		await new Promise((resolve) => setTimeout(resolve, 50));
		// Never compare elements: a failure would print the whole page.
		assert.equal(popup()?.dataset.annotate, undefined, name);
	}
});

/** A finger on `element`, down and up; the browser's mouse events of a tap come with `tap`. */
function touch(element: Element, kind: "pointerdown" | "pointerup" | "pointercancel") {
	const event = new window.Event(kind, { bubbles: true });
	Object.assign(event, { pointerType: "touch" });
	element.dispatchEvent(event);
}
/** Selects what shows `words` as a long press and the handles do: no mouse event tells of it. */
async function selectByTouch(words: string, rest = true) {
	const element = await page.screen.findByText(
		(_, node) => ["P", "LI"].includes(node?.tagName ?? "") && node?.textContent === words,
	);
	touch(element, "pointerdown");
	touch(element, "pointercancel");
	const range = document.createRange();
	range.selectNodeContents(element);
	window.getSelection()!.removeAllRanges();
	window.getSelection()!.addRange(range);
	document.dispatchEvent(new window.Event("selectionchange"));
	if (rest) await page.screen.findByRole("toolbar", { name: "Annotate selection" });
	return element;
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** A press on a button of the popup, which a phone lets clear the selection first. */
async function tap(name: string) {
	const element = [...popup()!.querySelectorAll("button")].find((each) => each.textContent === name)!;
	touch(element, "pointerdown");
	window.getSelection()!.removeAllRanges();
	document.dispatchEvent(new window.Event("selectionchange"));
	await wait(500);
	touch(element, "pointerup");
	fireEvent.mouseDown(element);
	fireEvent.click(element);
}

it("annotates what is selected by touch", async () => {
	await selectByTouch("ship on Friday", false);
	assert.ok(popup() === null, "not while a handle may still be dragged");
	await page.screen.findByRole("toolbar", { name: "Annotate selection" });
	assert.ok(popup()!.classList.contains("hci-pop-docked"));

	// Scrolling keeps it, and so does the finger that scrolls.
	touch(document.body, "pointerdown");
	fireEvent.scroll(window);
	touch(document.body, "pointercancel");
	await wait(50);
	assert.equal(popup()?.dataset.annotate, "menu");

	await tap("Comment");
	const box = await page.screen.findByRole("textbox", { name: "Comment" });
	fireEvent.change(box, { target: { value: "Which one?" } });
	document.dispatchEvent(new window.Event("selectionchange"));
	await wait(450);
	assert.equal((page.screen.getByRole("textbox", { name: "Comment" }) as HTMLTextAreaElement).value, "Which one?");
	fireEvent.click(button("Add comment"));
	await page.screen.findByText("Comment added · 1 in total");

	await selectByTouch("drop the table");
	await tap("Reject");
	await page.screen.findByText("Reject added · 2 in total");
	assert.deepEqual(marked(), { good: [], comment: ["ship on Friday"], delete: ["drop the table"] });
	assert.deepEqual(page.errors, []);
});

it("goes with a selection cleared by touch, and shows a note on a tap", async () => {
	await selectByTouch("drop the table");
	touch(document.body, "pointerdown");
	touch(document.body, "pointerup");
	window.getSelection()!.removeAllRanges();
	document.dispatchEvent(new window.Event("selectionchange"));
	await wait(450);
	assert.equal(popup()?.dataset.annotate, undefined);

	const element = await selectByTouch("drop the table");
	await tap("Approve");
	await page.screen.findByText("Approve added · 1 in total");
	touch(element, "pointerdown");
	touch(element, "pointerup");
	fireEvent.mouseDown(element, { button: 0 });
	fireEvent.mouseUp(element, { button: 0, clientX: 120, clientY: 200 });
	fireEvent.click(element, { clientX: 120, clientY: 200 });
	await page.screen.findByText("Approve", { selector: "span" });
	assert.equal(document.querySelectorAll("[data-annotate=note]").length, 1);
	touch(document.body, "pointerdown");
	await wait(20);
	assert.equal(document.querySelectorAll("[data-annotate=note]").length, 0);
	assert.deepEqual(page.errors, []);
});

it("copies the selected text as it shows, also where the page has no clipboard", async () => {
	const copied: string[] = [];
	const clipboard = (value: unknown) => Object.defineProperty(navigator, "clipboard", { value, configurable: true });
	clipboard({ writeText: async (words: string) => void copied.push(words) });
	await select("Keep the old path.");
	fireEvent.click(button("Copy"));
	await page.screen.findByText("Copied");
	assert.deepEqual(copied, ["Keep the old path."]);
	assert.equal(String(window.getSelection()), "Keep the old path.", "still selected");
	assert.deepEqual(marked(), { good: [], comment: [], delete: [] });

	// Over plain HTTP.
	clipboard(undefined);
	document.execCommand = (command) => {
		const field = document.activeElement as HTMLTextAreaElement;
		copied.push(`${command}: ${field.value.slice(field.selectionStart, field.selectionEnd)}`);
		return true;
	};
	await selectByTouch("drop the table");
	await tap("Copy");
	await waitFor(() => assert.equal(copied[1], "copy: drop the table"));
	assert.equal(document.querySelectorAll("body > textarea").length, 0);
	assert.deepEqual(page.errors, []);
});
