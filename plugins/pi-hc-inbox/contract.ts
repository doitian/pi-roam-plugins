// The inbox kind (`ian.hc-inbox.inbox`): one seeded thing whose view is the live hc-inbox web UI. Read grants the live
// lists (`inbox`), how many messages wait (`waiting`), what happens to messages (`changed`) and the snapshot and review
// reads; Write grants everything the person can do to a message (answer, reply, finish, dismiss, forward, Linear, review
// decisions). Data only: every facet imports it.
import {
	arr,
	bool,
	int,
	lit,
	method,
	obj,
	opt,
	participant,
	str,
	union,
	unknown,
	viewer,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { hcInboxPlugin } from "./plugin.ts";

/** The inbox's one view (`ian.hc-inbox.inbox`). */
export const InboxView = hcInboxPlugin.view("inbox");

const AnswerInput = obj({
	question: str(),
	selected: arr(str()),
	other: opt(str()),
	note: opt(str()),
});

/** What the server told of a message, without its payload and history, or of messages it deleted for good. */
export const InboxChange = union([
	obj({
		kind: lit("message"),
		seq: int(),
		change: unknown(),
		message: unknown(),
		/** The payload is another one now: read the message again for it. */
		payloadChanged: opt(bool()),
	}),
	obj({ kind: lit("purged"), seq: int(), ids: arr(str()) }),
]);

const InboxKindV1 = hcInboxPlugin.thing("inbox", {
	version: 1,
	state: {},
	methods: {
		/** Every list the view shows (open and finished messages), health counts, and address suggestions. */
		snapshot: method(obj({}), unknown()),
		/** One message with its history. */
		message: method(obj({ id: str() }), unknown()),
		/** Saves or finishes answers (`done`), or dismisses the message (`dismiss`). */
		answer: method(
			obj({
				id: str(),
				if_version: opt(int()),
				answers: arr(AnswerInput),
				done: opt(bool()),
				dismiss: opt(bool()),
			}),
			unknown(),
		),
		/** Replies to the message's thread, optionally finishing it (like the TUI's review feedback). */
		reply: method(
			obj({
				id: str(),
				text: str(),
				if_version: opt(int()),
				finish: opt(bool()),
			}),
			unknown(),
		),
		/** Marks the message done as answered, telling whoever waits on it. */
		done: method(obj({ id: str(), if_version: int() }), unknown()),
		/** Dismisses the message as the user's answer, telling whoever waits on it. */
		dismiss: method(obj({ id: str(), if_version: int() }), unknown()),
		/** Forwards the message to one address (`bot:name`, `hc:t12`, …), with an optional note. */
		forward: method(obj({ id: str(), if_version: int(), to: str(), note: opt(str()) }), unknown()),
		/** Tracks the message in Linear, optionally in `project`. */
		trackLinear: method(obj({ id: str(), if_version: int(), project: opt(str()) }), unknown()),
		/** Unlinks the message from its Linear issue. */
		unlinkLinear: method(obj({ id: str(), if_version: int() }), unknown()),
		/** Loads the message's review: its file/folder, its diff, or its body and payload document. */
		review: method(obj({ id: str() }), unknown()),
		/** Lists or reads a path inside the folder review of message `id` (only that review's folder). */
		readPath: method(obj({ id: str(), path: str() }), unknown()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["snapshot", "message", "review", "readPath"],
			atLeast: viewer,
		},
		// People act on their own inbox; agents have no business driving this view.
		write: {
			label: messages.message("tickWrite"),
			for: "people",
			gives: ["read", "answer", "reply", "done", "dismiss", "forward", "trackLinear", "unlinkLinear"],
			atLeast: participant,
		},
	},
	seed: { name: "HC Inbox", input: {} },
});

/** Version 2 follows the server's event stream: version 1's holders had to ask for `snapshot` again and again. */
const InboxKindV2 = InboxKindV1.evolve((e) =>
	e
		/** What `snapshot` answers, live: `null` until the server was first asked. */
		.addState("inbox", unknown())
		.addEvent("changed", InboxChange)
		.changeTick("read", { gives: ["inbox", "changed", "snapshot", "message", "review", "readPath"] }),
);

/**
 * The inbox: external hc-inbox data, read and acted on through the server's Unix socket. Version 3 sends the lists only
 * to those who follow them, so that the rail's badge holds the inbox for one number.
 */
export const InboxKind = InboxKindV2.evolve((e) =>
	e
		.state("inbox", whileFollowed(unknown()))
		/** How many messages wait for the person; the last known number while the server can't be reached. */
		.addState("waiting", int())
		.changeTick("read", {
			gives: ["inbox", "waiting", "changed", "snapshot", "message", "review", "readPath"],
		}),
);
