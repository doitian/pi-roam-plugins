// The inbox on page stand-ins. Finishing a message: it leaves, the next one arrives marked as new, and what was done is said
// outside of any message, with the finished one's title.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import { InboxKind, InboxView } from "../contract.ts";
import type { Message } from "../types.ts";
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
beforeEach(async () => {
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
	const by = (status: string) => messages.filter((message) => message.status === status);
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
				standIn(InboxKind, () => ({
					snapshot: async () => ({
						ok: true,
						health: {
							version: "1",
							last_seq: 1,
							linear: true,
							counts: { new: 0, triage: 0, pending: by("pending").length, done: by("done").length },
						},
						pending: by("pending"),
						triage: [],
						done: by("done"),
						suggestions: [],
						at: 0,
					}),
					message: async ({ id }: { id: string }) => messages.find((message) => message.id === id)!,
					done: async ({ id }: { id: string }) => {
						if (held) {
							const { promise, resolve } = Promise.withResolvers<void>();
							answer = resolve;
							await promise;
						}
						const done = { ...messages.find((message) => message.id === id)!, status: "done", version: 2 };
						messages = messages.map((message) => (message.id === id ? done : message));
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
						messages = messages.map((message) =>
							message.id === id ? { ...message, linear, version: 2 } : message,
						);
						return messages.find((message) => message.id === id)!;
					},
					unlinkLinear: unused,
					readPath: unused,
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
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
