// The HC Inbox view: pending, tracked or all messages on the left, the selected message on the right, live from the local
// hc-inbox server: the lists are the kind's state, and its events keep the open message as it is. Questions, replies,
// forwards, Linear tracking and reviews (Markdown with Mermaid diagrams and text annotations, folders, and git diffs) all
// act through the server; what they answer shows at once.

import type { Context } from "@earendil-works/pi-roam/v1";
import {
	PageConnection,
	useAction,
	useCommand,
	useEvents,
	useRegistry,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { type KeyboardEvent, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { copyText } from "./clipboard.ts";
import * as commands from "./commands.ts";
import { withFull, withUpdate } from "./detail.ts";
import { useFocusOnOpen } from "./focus.ts";
import { KeysPanel } from "./keys-panel.tsx";
import { InboxMarkdown } from "./markdown.tsx";
import { QuestionsSection } from "./questions-section.tsx";
import { ReviewPanel } from "./review-panel.tsx";
import { countIn, findMessage, inTab, type Lists, messagesIn, TABS, type Tab, withMessage } from "./tabs.ts";
import type { Address, Answer, HistoryEntry, InboxDelta, LinearIssue, Message, Snapshot } from "./types.ts";
import { type Unsent, useUnsent } from "./unsent.ts";
import { c, type InboxHeld } from "./web-shared.ts";

/** How long a finished message takes to slide away: `hci-leave` in the CSS. */
const LEAVE_MS = 180;

/** What just happened, over the inbox rather than in a message: `about`, the message it left, may be gone by then. */
type Notice = { readonly text: string; readonly about?: string };
type Menu = "forward" | "linear" | undefined;

type ReplyShape = {
	in_reply_to?: string;
	from?: Address | null;
	resolution?: string | null;
	answers?: Answer[] | null;
	text?: string | null;
	linear?: LinearIssue | null;
};

function addressText(address: Address | null | undefined): string {
	if (address == null) return "unknown";
	if (address.kind === "user") return address.name != null && address.name !== "" ? address.name : "you";
	const base = `${address.kind}:${address.address ?? ""}`;
	return address.name != null && address.name !== "" ? `${base} · ${address.name}` : base;
}

function safeHref(url: string | null | undefined): string | undefined {
	if (url == null) return undefined;
	try {
		const parsed = new URL(url);
		return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : undefined;
	} catch {
		return undefined;
	}
}

function linesOf(title: string): string[] {
	return title
		.split(/[\n\r]/)
		.map((line) => line.trim())
		.filter((line) => line !== "");
}

function firstLine(title: string): string {
	const lines = linesOf(title);
	if (lines.length === 0) return title;
	return lines.length > 1 ? `${lines[0]} …` : lines[0]!;
}

function relativeTime(iso: string): string {
	const time = Date.parse(iso);
	if (Number.isNaN(time)) return iso;
	const diff = Date.now() - time;
	if (diff < 0) return "just now";
	if (diff < 60_000) return "just now";
	if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
	if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
	if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
	return new Date(time).toLocaleDateString();
}

function fullTime(iso: string): string {
	const time = Date.parse(iso);
	return Number.isNaN(time) ? iso : new Date(time).toLocaleString();
}

function prettyJson(value: unknown): string {
	let parsed = value;
	if (typeof parsed === "string") {
		const trimmed = parsed.trim();
		if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
			try {
				parsed = JSON.parse(trimmed);
			} catch {
				parsed = value;
			}
		}
	}
	try {
		const pretty = JSON.stringify(parsed, null, 2);
		if (pretty === undefined) return String(parsed);
		const compact = JSON.stringify(parsed);
		if (compact !== undefined && pretty.length > compact.length * 8) return compact;
		return pretty;
	} catch {
		return String(value);
	}
}

function isMessage(value: unknown): value is Message {
	return (
		value !== null &&
		typeof value === "object" &&
		typeof (value as Message).id === "string" &&
		typeof (value as Message).version === "number"
	);
}

function openQuestionCount(message: Message): number {
	return message.questions.filter((question) => !message.answers.some((answer) => answer.question === question.id))
		.length;
}

function answerSummary(answer: Answer): string {
	const chosen = answer.other != null && answer.other !== "" ? answer.other : answer.selected.join(", ");
	return answer.note != null && answer.note !== "" ? `${chosen} — ${answer.note}` : chosen || "(no answer)";
}

function historyText(entry: HistoryEntry): string {
	const event = entry.event;
	if (event === "created") return "Created";
	if (event === "updated") {
		const ops = Array.isArray(entry.ops) ? (entry.ops as Record<string, unknown>[]) : [];
		const names = ops
			.map((op) => (op !== null && typeof op === "object" ? Object.keys(op)[0] : undefined))
			.filter(Boolean);
		return names.length > 0 ? `Updated: ${names.join(", ")}` : "Updated";
	}
	if (event === "forwarded") {
		const to = entry.to as Address | undefined;
		const rule = typeof entry.rule === "string" && entry.rule !== "" ? ` (${entry.rule})` : "";
		return `Forwarded to ${addressText(to)}${rule}`;
	}
	if (event === "answered") {
		const answers = Array.isArray(entry.answers) ? (entry.answers as Answer[]) : [];
		const parts = answers.map((answer) => `${answer.question}: ${answerSummary(answer)}`);
		const done = entry.done === true;
		const dismissed = entry.dismissed === true;
		const suffix = done ? (dismissed ? " — dismissed" : " — done") : "";
		return `Answered${parts.length > 0 ? `: ${parts.join("; ")}` : ""}${suffix}`;
	}
	if (event === "replied") {
		const reply = entry.reply as ReplyShape | undefined;
		const text = reply?.text?.trim();
		const answers = reply?.answers ?? [];
		const body =
			text !== undefined && text !== ""
				? text.length > 140
					? `${text.slice(0, 139)}…`
					: text
				: answers.length > 0
					? answers.map(answerSummary).join("; ")
					: "";
		const resolution = reply?.resolution != null ? ` (${reply.resolution})` : "";
		const from = reply?.from != null ? ` from ${addressText(reply.from)}` : "";
		return `Replied${from}${resolution}${body !== "" ? `: ${body}` : ""}`;
	}
	if (event === "linear") {
		const issue = entry.issue as LinearIssue | undefined;
		const linked = issue?.linked === false ? " (unlinked)" : "";
		return `Linear ${issue?.identifier ?? ""}${linked}`;
	}
	if (event === "delivered") {
		const ok = entry.ok === true;
		const to = addressText(entry.to as Address | undefined);
		const what = entry.reply === true ? "reply " : "message ";
		const error = !ok && typeof entry.error === "string" ? ` failed: ${entry.error}` : "";
		const attempt = typeof entry.attempt === "number" && entry.attempt > 1 ? ` (attempt ${entry.attempt})` : "";
		return `Delivered ${what}to ${to}${ok ? "" : error}${attempt}`;
	}
	return String(event);
}

/** Matches the desktop breakpoint (760px): on a phone the list and the message are separate screens. */
function useWide(): boolean {
	const [wide, setWide] = useState<boolean>(
		() => typeof window !== "undefined" && window.matchMedia("(min-width: 760px)").matches,
	);
	useEffect(() => {
		const query = window.matchMedia("(min-width: 760px)");
		const update = () => setWide(query.matches);
		update();
		query.addEventListener("change", update);
		return () => query.removeEventListener("change", update);
	}, []);
	return wide;
}

/** Whether `lists` have `message` as it is, or as it became since. */
function tells(lists: Lists, message: Message): boolean {
	const listed = findMessage(lists, message.id);
	return listed !== undefined && listed.version >= message.version;
}

export function InboxScreen({ held }: { readonly held: InboxHeld }) {
	const read = held.can.read;
	const write = held.can.write;
	const wide = useWide();
	const listAction = useAction(held);
	const detailAction = useAction(held);
	const mutate = useAction(held);

	/** In a pane behind another the inbox stays as it was, following nothing until it shows again. */
	const paneShown = usePaneShown();
	const live = useWatch(paneShown ? read?.inbox : undefined) as Snapshot | null | undefined;
	/** The lists as the server last told them: they stay in view while it can't be reached. */
	const [told, setTold] = useState<Lists | undefined>();
	if (live?.ok && live !== told) setTold(live);
	/** Messages the person changed, as the server answered: shown until the lists tell them too. */
	const [ahead, setAhead] = useState<ReadonlyMap<string, Message>>(new Map());
	const snap = useMemo(() => {
		if (told === undefined) return undefined;
		return [...ahead.values()].reduce(
			(lists, message) => (tells(lists, message) ? lists : withMessage(lists, message)),
			told,
		);
	}, [told, ahead]);
	useEffect(() => {
		if (told === undefined) return;
		setAhead((before) => {
			const still = [...before].filter(([, message]) => !tells(told, message));
			return still.length === before.size ? before : new Map(still);
		});
	}, [told]);
	const offline = live != null && !live.ok;
	const snapError = offline ? live.error : listAction.error;
	const [tab, setTab] = useState<Tab>("pending");
	const [search, setSearch] = useState("");
	const [selectedId, setSelectedId] = useState<string | undefined>();
	const selectedRef = useRef<string | undefined>(undefined);
	const mainRef = useRef<HTMLElement | null>(null);
	const [detail, setDetail] = useState<Message | undefined>();
	const [detailError, setDetailError] = useState<string | undefined>();
	const [notice, setNotice] = useState<Notice | undefined>();
	/** The message sliding away once it left the tab, then the one slid in after it. */
	const [leaving, setLeaving] = useState<string | undefined>();
	const [arrived, setArrived] = useState<string | undefined>();
	const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(leaveTimer.current), []);
	const [menu, setMenu] = useState<Menu>(undefined);
	const [forwardTo, setForwardTo] = useState("");
	const [forwardNote, setForwardNote] = useState("");
	const [linearProject, setLinearProject] = useState("");
	const [replyText, setReplyText] = useState("");
	const [showPayload, setShowPayload] = useState(false);
	const [showKeys, setShowKeys] = useState(false);
	const [unsent] = useState<Unsent>(() => new Set());
	useUnsent(unsent, "reply", replyText.trim() !== "" || forwardNote.trim() !== "");
	const rootRef = useRef<HTMLDivElement | null>(null);
	useFocusOnOpen(rootRef, paneShown);
	const listRef = useRef<HTMLDivElement | null>(null);
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const panelRef = useRef<HTMLDivElement | null>(null);
	const payloadRef = useRef<HTMLDetailsElement | null>(null);
	/** Set by a key: what it opened or moved to takes the focus once drawn. */
	const byKey = useRef(false);

	useEffect(() => {
		selectedRef.current = selectedId;
		mainRef.current?.scrollTo(0, 0);
	}, [selectedId]);

	const loadDetail = useEffectEvent(async () => {
		const id = selectedRef.current;
		if (read === undefined || id === undefined) return;
		const result = await detailAction.overlap((ctx) => read.message({ id }, ctx));
		if (result.kind === "done") {
			if (selectedRef.current === id) {
				const full = result.value as Message;
				setDetail((now) => withFull(now, full));
				setDetailError(undefined);
			}
		} else if (result.kind === "failed") {
			if (selectedRef.current === id) setDetailError(result.error);
		}
	});

	/** The message as the list has it, shown at once: only its history is still to come. */
	const listed = useEffectEvent((id: string | undefined): Message | undefined =>
		snap === undefined || id === undefined ? undefined : findMessage(snap, id),
	);

	// Before the page paints, so that no message is seen under another's selection.
	useLayoutEffect(() => {
		setDetail(listed(selectedId));
		setDetailError(undefined);
	}, [selectedId]);

	useEffect(() => {
		if (selectedId !== undefined) void loadDetail();
	}, [selectedId]);

	// A read that failed while the server was away is made again once the lists are told anew.
	const retryDetail = useEffectEvent(() => {
		if (detailError !== undefined) void loadDetail();
	});
	useEffect(() => {
		if (told !== undefined) retryDetail();
	}, [told]);

	// Events are not kept for a page that lost its connection or a pane that didn't show: what it missed is in the
	// message read again.
	const connection = useRegistry(PageConnection);
	const hearing = paneShown && (connection === undefined || connection === "connected");
	const missedSome = useRef(false);
	useEffect(() => {
		if (hearing && missedSome.current) {
			setAhead(new Map());
			void loadDetail();
		}
		missedSome.current = !hearing;
	}, [hearing]);

	useEvents(paneShown ? read?.changed : undefined, ({ value }) => {
		const delta = value as InboxDelta;
		if (delta.kind === "purged") {
			setAhead((before) => new Map([...before].filter(([id]) => !delta.ids.includes(id))));
			if (selectedRef.current !== undefined && delta.ids.includes(selectedRef.current)) choose(undefined);
			return;
		}
		if (delta.message.id !== selectedRef.current) return;
		setDetail((now) => (now?.id === delta.message.id ? withUpdate(now, delta.message, delta.change) : now));
		if (delta.payloadChanged) void loadDetail();
	});

	useEffect(() => {
		if (selectedId === undefined) return;
		setReplyText("");
		setMenu(undefined);
		setForwardTo("");
		setForwardNote("");
		setLinearProject("");
		setShowPayload(false);
	}, [selectedId]);

	useEffect(() => {
		if (notice === undefined) return;
		const timer = setTimeout(() => setNotice(undefined), 5000);
		return () => clearTimeout(timer);
	}, [notice]);

	const active = useMemo(() => {
		if (snap === undefined) return [] as Message[];
		const list = messagesIn(tab, snap);
		const query = search.trim().toLowerCase();
		if (query === "") return list;
		return list.filter((message) => {
			const haystack = [
				message.title,
				message.body,
				message.id,
				message.source,
				...(message.labels ?? []),
				message.sender != null
					? `${message.sender.kind}:${message.sender.address ?? ""} ${message.sender.name ?? ""}`
					: "",
				...message.questions.map((question) => question.prompt),
			]
				.join("\n")
				.toLowerCase();
			return haystack.includes(query);
		});
	}, [snap, tab, search]);

	useEffect(() => {
		// On a phone, leaving a message goes back to the list; only the desktop starts on the first message.
		if (wide && selectedId === undefined && active.length > 0) setSelectedId(active[0]!.id);
	}, [active, selectedId, wide]);

	const refresh = () => {
		if (read === undefined) return;
		void listAction.overlap((ctx) => read.snapshot({}, ctx));
		void loadDetail();
	};

	/** Shows a message the person changed as it is now, in the lists too, so auto-selection cannot pick it again. */
	const applyChange = (message: Message) => {
		setAhead((before) => new Map(before).set(message.id, message));
	};

	/** Selects what the person picked, at once. */
	const choose = (id: string | undefined) => {
		clearTimeout(leaveTimer.current);
		setLeaving(undefined);
		setArrived(undefined);
		setSelectedId(id);
	};

	/** Slides the message that left away, then the message `id` in (none: back to the list). */
	const advanceTo = (finished: Message, id: string | undefined) => {
		clearTimeout(leaveTimer.current);
		// The button pressed goes with its message: the keys stay the inbox's.
		if (mainRef.current?.contains(document.activeElement)) rootRef.current?.focus({ preventScroll: true });
		setLeaving(finished.id);
		leaveTimer.current = setTimeout(() => {
			setLeaving(undefined);
			setArrived(id);
			setSelectedId(id);
		}, LEAVE_MS);
	};

	/**
	 * Goes to the next message in the visible list after one left it (or returns to the list when none is left);
	 * `false` when the person has moved to another message meanwhile, where they stay.
	 */
	const advanceFrom = (finished: Message): boolean => {
		if (selectedRef.current !== finished.id) return false;
		const index = active.findIndex((entry) => entry.id === finished.id);
		if (index < 0) {
			const first = active.find((entry) => entry.id !== finished.id);
			advanceTo(finished, first?.id);
			return true;
		}
		const next =
			active.slice(index + 1).find((entry) => entry.id !== finished.id) ??
			active
				.slice(0, index)
				.reverse()
				.find((entry) => entry.id !== finished.id);
		advanceTo(finished, next?.id);
		return true;
	};

	/** The title of a message that left the tab: the next one shows by the time the notice is read. */
	const noticeAbout = (message: Message | undefined): string | undefined =>
		message !== undefined && (message.status === "done" || !inTab(tab, message))
			? firstLine(message.title)
			: undefined;

	/** Shows a changed message: in its lists, and gone on from if it left the tab. */
	const show = (message: Message) => {
		applyChange(message);
		if (!inTab(tab, message) && advanceFrom(message)) return;
		if (selectedRef.current !== message.id) return;
		setDetail((now) => (now?.id === message.id ? withUpdate(now, message) : message));
	};

	const changed = (message: Message | undefined, text: string | undefined) => {
		if (message !== undefined) show(message);
		if (text !== undefined) setNotice({ text, about: noticeAbout(message) });
	};

	const act = async (label: string, call: (ctx: Context) => Promise<unknown>) => {
		setNotice(undefined);
		const result = await mutate.run(call);
		if (result.kind === "done") {
			const value = result.value;
			if (isMessage(value)) show(value);
			setNotice({ text: label, about: isMessage(value) ? noticeAbout(value) : undefined });
			return value;
		}
		return undefined;
	};

	const chooseTab = (next: Tab) => {
		setTab(next);
		setSearch("");
		if (!wide) {
			choose(undefined);
			return;
		}
		if (snap === undefined) return;
		const list = messagesIn(next, snap);
		if (selectedId === undefined || !list.some((message) => message.id === selectedId)) {
			choose(list[0]?.id);
		}
	};

	/** Whether to leave or finish the open message, losing what is unsent there. */
	const dropsUnsent = (what: string): boolean =>
		unsent.size === 0 || window.confirm(`You have unsent answers, notes or a reply here. ${what} and lose them?`);

	const doDone = () => {
		if (detail === undefined || write === undefined) return;
		const asked = unsent.size > 0;
		if (!dropsUnsent("Mark this message done")) return;
		const open = openQuestionCount(detail);
		if (!asked && open > 0 && !window.confirm("This message has unanswered questions. Mark it done anyway?")) return;
		void act("Marked done", (ctx) => write.done({ id: detail.id, if_version: detail.version }, ctx));
	};

	const doDismiss = () => {
		if (detail === undefined || write === undefined) return;
		const asked = unsent.size > 0;
		if (!dropsUnsent("Dismiss this message")) return;
		if (!asked && !window.confirm("Dismiss this message? Whoever is waiting on it will be told you dismissed it.")) {
			return;
		}
		void act("Dismissed", (ctx) => write.dismiss({ id: detail.id, if_version: detail.version }, ctx));
	};

	const doForward = async () => {
		if (detail === undefined || write === undefined || forwardTo.trim() === "") return;
		const value = await act(`Forwarded to ${forwardTo.trim()}`, (ctx) =>
			write.forward(
				{
					id: detail.id,
					if_version: detail.version,
					to: forwardTo.trim(),
					...(forwardNote.trim() !== "" ? { note: forwardNote } : {}),
				},
				ctx,
			),
		);
		if (value !== undefined) {
			setMenu(undefined);
			setForwardTo("");
			setForwardNote("");
		}
	};

	const doTrackLinear = async () => {
		if (detail === undefined || write === undefined) return;
		const value = await act("Tracked in Linear", (ctx) =>
			write.trackLinear({ id: detail.id, if_version: detail.version, project: linearProject }, ctx),
		);
		if (value !== undefined) setMenu(undefined);
	};

	const doUnlinkLinear = async () => {
		if (detail === undefined || write === undefined) return;
		if (!window.confirm(`Unlink ${detail.linear?.identifier ?? "this issue"} from Linear?`)) return;
		const value = await act("Unlinked from Linear", (ctx) =>
			write.unlinkLinear({ id: detail.id, if_version: detail.version }, ctx),
		);
		if (value !== undefined) setMenu(undefined);
	};

	const doReply = async () => {
		if (detail === undefined || write === undefined || replyText.trim() === "") return;
		const value = await act("Reply sent", (ctx) =>
			write.reply({ id: detail.id, text: replyText, if_version: detail.version, finish: false }, ctx),
		);
		if (value !== undefined) setReplyText("");
	};

	const copyId = () => {
		if (detail === undefined) return;
		void copyText(detail.id).then((copied) =>
			setNotice({ text: copied ? "Copied message id" : `Couldn't copy ${detail.id}` }),
		);
	};

	/** Selects a message by a key: its row comes into view, and takes the focus from the one that had it. */
	const selectByKey = (message: Message | undefined) => {
		if (message === undefined || message.id === selectedId || leaving !== undefined) return;
		if (!dropsUnsent("Go to another message")) return;
		byKey.current = true;
		choose(message.id);
	};
	useLayoutEffect(() => {
		const list = listRef.current;
		if (!byKey.current || list === null) return;
		byKey.current = false;
		const row = list.querySelector<HTMLElement>(`[data-message="${CSS.escape(selectedId ?? "")}"]`);
		if (row === null) return;
		const [outer, inner] = [list.getBoundingClientRect(), row.getBoundingClientRect()];
		if (inner.top < outer.top) list.scrollTop -= outer.top - inner.top;
		else if (inner.bottom > outer.bottom) list.scrollTop += inner.bottom - outer.bottom;
		if (list.contains(document.activeElement)) row.focus({ preventScroll: true });
	}, [selectedId]);
	const at = active.findIndex((message) => message.id === selectedId);
	const canMove = active.length > 0;
	useCommand(commands.NextMessage, canMove ? () => selectByKey(active[at + 1]) : undefined);
	useCommand(
		commands.PreviousMessage,
		canMove ? () => selectByKey(at < 0 ? active.at(-1) : active[at - 1]) : undefined,
	);
	useCommand(commands.FirstMessage, canMove ? () => selectByKey(active[0]) : undefined);
	useCommand(commands.LastMessage, canMove ? () => selectByKey(active.at(-1)) : undefined);

	const canAct = write !== undefined && detail !== undefined && leaving === undefined;
	const canFinish = canAct && detail.status !== "done" && !mutate.pending;
	useCommand(commands.Done, canFinish ? doDone : undefined);
	useCommand(commands.Dismiss, canFinish ? doDismiss : undefined);
	const menuByKey = (next: Menu) => {
		byKey.current = menu !== next;
		setMenu(menu === next ? undefined : next);
	};
	useCommand(commands.Forward, canAct ? () => menuByKey("forward") : undefined);
	useCommand(commands.Linear, canAct ? () => menuByKey("linear") : undefined);
	useLayoutEffect(() => {
		if (!byKey.current || menu === undefined) return;
		byKey.current = false;
		panelRef.current?.querySelector<HTMLElement>("input")?.focus();
	}, [menu]);
	useCommand(
		commands.TogglePayload,
		detail?.payload == null
			? undefined
			: () => {
					setShowPayload(!showPayload);
					if (!showPayload) requestAnimationFrame(() => payloadRef.current?.scrollIntoView({ block: "nearest" }));
				},
	);
	/** Scrolls the message by most of what shows of it: its own pane, on a phone the whole view. */
	const scrollBy = (screens: number) => {
		const own = scrollRef.current;
		const scroller = own !== null && own.scrollHeight > own.clientHeight ? own : mainRef.current;
		if (scroller !== null) scroller.scrollTop += screens * scroller.clientHeight;
	};
	useCommand(commands.ScrollDown, detail === undefined ? undefined : () => scrollBy(0.85));
	useCommand(commands.ScrollUp, detail === undefined ? undefined : () => scrollBy(-0.85));
	const tabBy = (step: 1 | -1) => {
		const next = TABS[(TABS.findIndex((entry) => entry.tab === tab) + step + TABS.length) % TABS.length]!;
		if (dropsUnsent("Go to another tab")) chooseTab(next.tab);
	};
	useCommand(commands.NextTab, () => tabBy(1));
	useCommand(commands.PreviousTab, () => tabBy(-1));
	useCommand(commands.ShowKeys, () => setShowKeys(!showKeys));

	/** Leaves a focused control the keys it acts on itself, and lets Escape out of a field and what opened over it. */
	const ownKeys = (event: KeyboardEvent) => {
		if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
		const target = event.target as HTMLElement;
		if (showKeys && event.key !== "Escape" && event.key !== "?") {
			// The message behind the list of keys is out of their reach.
			event.stopPropagation();
			return;
		}
		if (event.key === "Escape") {
			if (showKeys) setShowKeys(false);
			else if (panelRef.current?.contains(target)) setMenu(undefined);
			else if (!target.matches("input, textarea, select")) return;
			event.preventDefault();
			rootRef.current?.focus({ preventScroll: true });
			return;
		}
		if (event.key !== "Enter" && event.key !== " ") return;
		const control = target.closest<HTMLElement>("button, a, summary, input, select, textarea");
		// The open message's row has nothing left to do.
		if (control === null || control.dataset.message === selectedId) return;
		if (event.key === "Enter" && control.matches('input[type="radio"], input[type="checkbox"]')) return;
		event.stopPropagation();
	};

	if (read === undefined) {
		return <div className={c("hci-root")}>This inbox is not available to you.</div>;
	}

	const health = snap?.health;
	const suggestions = snap?.suggestions ?? [];
	const detailUrl = safeHref(detail?.url);
	const linearUrl = safeHref(detail?.linear?.url);
	const linearProjects = health?.linear_projects ?? [];
	const linearEnabled = health?.linear === true;
	const replies = (detail?.history ?? []).filter((entry) => entry.event === "replied");

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: hears the keys of the controls in it
		<div
			className={c("hci-root", selectedId !== undefined && "hci-root-detail")}
			ref={rootRef}
			tabIndex={-1}
			onKeyDown={ownKeys}
		>
			<aside className={c("hci-side")}>
				<div className={c("hci-side-head")}>
					<div>
						<div className={c("hci-brand")}>HC Inbox</div>
						<div className={c("hci-sub")}>
							{offline ? (
								<span className={c("hci-status hci-status-bad")}>offline</span>
							) : live === null || told === undefined ? (
								<span className={c("hci-status")}>connecting…</span>
							) : (
								<span className={c("hci-status hci-status-ok")}>live</span>
							)}
							{health !== undefined && <span> · v{health.version}</span>}
						</div>
					</div>
					<div className={c("hci-side-actions")}>
						<button
							type="button"
							className={c("hci-btn hci-btn-small hci-keys-btn")}
							title="Keyboard shortcuts"
							aria-label="Keyboard shortcuts"
							onClick={() => setShowKeys(!showKeys)}
						>
							?
						</button>
						<button type="button" className={c("hci-btn hci-btn-small")} onClick={refresh}>
							Refresh
						</button>
					</div>
				</div>
				<div className={c("hci-tabs")} role="tablist">
					{TABS.map(({ tab: name, title }) => (
						<button
							type="button"
							role="tab"
							aria-selected={tab === name}
							key={name}
							className={c("hci-tab", tab === name && "hci-tab-on")}
							onClick={() => chooseTab(name)}
						>
							<span>{title}</span>
							{snap !== undefined && <span className={c("hci-tab-count")}>{countIn(name, snap)}</span>}
						</button>
					))}
				</div>
				<div className={c("hci-search-wrap")}>
					<input
						className={c("hci-input")}
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						placeholder="Search title, sender, labels…"
						aria-label="Search inbox"
					/>
				</div>
				<div className={c("hci-list")} ref={listRef}>
					{snapError !== undefined && <div className={c("hci-error hci-list-error")}>{snapError}</div>}
					{active.length === 0 ? (
						<div className={c("hci-empty")}>
							{snap === undefined
								? snapError === undefined && "Loading…"
								: search.trim() === ""
									? TABS.find((entry) => entry.tab === tab)?.empty
									: "Nothing found."}
						</div>
					) : (
						active.map((message) => {
							const open = openQuestionCount(message);
							return (
								<button
									type="button"
									key={message.id}
									data-message={message.id}
									className={c(
										"hci-row",
										selectedId === message.id && "hci-row-on",
										arrived === message.id && "hci-row-arrived",
									)}
									onClick={() => choose(message.id)}
								>
									<div className={c("hci-row-title")}>{linesOf(message.title).join("\n")}</div>
									<div className={c("hci-row-meta")}>
										<span>{addressText(message.sender)}</span>
										<span title={fullTime(message.updated)}>{relativeTime(message.updated)}</span>
									</div>
									<div className={c("hci-row-badges")}>
										{open > 0 && (
											<span className={c("hci-badge hci-badge-warn")}>
												{open} question{open === 1 ? "" : "s"}
											</span>
										)}
										{message.review != null && <span className={c("hci-badge")}>review</span>}
										{message.linear?.linked === true && (
											<span className={c("hci-badge")}>{message.linear.identifier}</span>
										)}
										{tab === "all" && (
											<span className={c("hci-badge", `hci-status-${message.status}`)}>
												{message.status === "done" ? (message.resolution ?? "done") : message.status}
											</span>
										)}
										{(message.labels ?? []).slice(0, 2).map((label) => (
											<span className={c("hci-badge hci-badge-quiet")} key={label}>
												{label}
											</span>
										))}
									</div>
								</button>
							);
						})
					)}
					{tab === "all" && snap !== undefined && countIn("all", snap) > messagesIn("all", snap).length && (
						<div className={c("hci-list-note")}>Older finished messages aren't listed or searched.</div>
					)}
				</div>
			</aside>
			<main className={c("hci-main")} ref={mainRef}>
				{selectedId !== undefined && (
					<div className={c("hci-mobile-bar")}>
						<button type="button" className={c("hci-back-btn")} onClick={() => choose(undefined)}>
							← Inbox
						</button>
						<span className={c("hci-mobile-bar-title")}>Message</span>
					</div>
				)}
				{selectedId === undefined ? (
					<div className={c("hci-empty hci-main-empty")}>Select a message to read it.</div>
				) : detail === undefined ? (
					<div className={c("hci-empty hci-main-empty")}>
						{detailError !== undefined ? <span className={c("hci-error")}>{detailError}</span> : "Loading…"}
					</div>
				) : (
					<div
						key={detail.id}
						className={c(
							"hci-detail",
							leaving === detail.id && "hci-detail-leaving",
							arrived === detail.id && "hci-detail-arrived",
						)}
						inert={leaving === detail.id}
					>
						<div className={c("hci-detail-head")}>
							<div className={c("hci-title-row")}>
								<h2 className={c("hci-title")}>{detail.title}</h2>
								<span className={c("hci-badge hci-status-badge", `hci-status-${detail.status}`)}>
									{detail.status}
									{detail.resolution != null ? ` · ${detail.resolution}` : ""}
								</span>
							</div>
							<div className={c("hci-meta")}>
								<span>from {addressText(detail.sender)}</span>
								{detail.subscribers.length > 0 && (
									<span>to {detail.subscribers.map((address) => addressText(address)).join(", ")}</span>
								)}
								<span title={fullTime(detail.updated)}>{relativeTime(detail.updated)}</span>
								<span>{detail.source}</span>
								{detailUrl !== undefined && (
									<a className={c("hci-link")} href={detailUrl} target="_blank" rel="noreferrer">
										open link ↗
									</a>
								)}
								{detail.linear != null && linearUrl !== undefined && (
									<a className={c("hci-link")} href={linearUrl} target="_blank" rel="noreferrer">
										{detail.linear.identifier}
										{detail.linear.linked ? "" : " (unlinked)"} ↗
									</a>
								)}
							</div>
							{detail.labels.length > 0 && (
								<div className={c("hci-chips")}>
									{detail.labels.map((label) => (
										<span className={c("hci-chip")} key={label}>
											{label}
										</span>
									))}
								</div>
							)}
							<div className={c("hci-actions")}>
								{write !== undefined && detail.status !== "done" && (
									<>
										<button type="button" className={c("hci-btn")} disabled={mutate.pending} onClick={doDone}>
											Done
										</button>
										<button
											type="button"
											className={c("hci-btn hci-btn-danger")}
											disabled={mutate.pending}
											onClick={doDismiss}
										>
											Dismiss
										</button>
									</>
								)}
								{write !== undefined && (
									<button
										type="button"
										className={c("hci-btn", menu === "forward" && "hci-btn-on")}
										onClick={() => setMenu(menu === "forward" ? undefined : "forward")}
									>
										Forward
									</button>
								)}
								{write !== undefined && (
									<button
										type="button"
										className={c("hci-btn", menu === "linear" && "hci-btn-on")}
										onClick={() => setMenu(menu === "linear" ? undefined : "linear")}
									>
										{detail.linear?.linked === true ? `Linear · ${detail.linear.identifier}` : "Linear"}
									</button>
								)}
								<button type="button" className={c("hci-btn hci-btn-quiet")} onClick={copyId}>
									Copy id
								</button>
							</div>
							{menu === "forward" && (
								<div className={c("hci-panel")} ref={panelRef}>
									<div className={c("hci-panel-title")}>Forward to an agent or bot</div>
									<input
										className={c("hci-input")}
										list="hci-addresses"
										value={forwardTo}
										onChange={(event) => setForwardTo(event.target.value)}
										onKeyDown={(event) => {
											if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
											event.preventDefault();
											panelRef.current?.querySelector<HTMLElement>("[data-note]")?.focus();
										}}
										placeholder="bot:triage or hc:t12"
									/>
									<datalist id="hci-addresses">
										{suggestions.map((address) => (
											<option key={address} value={address} />
										))}
									</datalist>
									<input
										className={c("hci-input")}
										value={forwardNote}
										onChange={(event) => setForwardNote(event.target.value)}
										data-note=""
										onKeyDown={(event) => {
											if (event.key !== "Enter" || event.nativeEvent.isComposing || mutate.pending) return;
											event.preventDefault();
											void doForward();
										}}
										placeholder="Optional note (appended to the delivered copy)"
									/>
									<div className={c("hci-row-actions")}>
										<button
											type="button"
											className={c("hci-btn hci-btn-primary")}
											disabled={mutate.pending || forwardTo.trim() === ""}
											onClick={() => void doForward()}
										>
											Forward
										</button>
										<button
											type="button"
											className={c("hci-btn hci-btn-quiet")}
											onClick={() => setMenu(undefined)}
										>
											Cancel
										</button>
									</div>
								</div>
							)}
							{menu === "linear" && (
								<div className={c("hci-panel")} ref={panelRef}>
									{detail.linear?.linked === true ? (
										<>
											<div className={c("hci-panel-title")}>
												Tracked as{" "}
												{linearUrl !== undefined ? (
													<a className={c("hci-link")} href={linearUrl} target="_blank" rel="noreferrer">
														{detail.linear.identifier} ↗
													</a>
												) : (
													<span>{detail.linear.identifier}</span>
												)}
											</div>
											<div className={c("hci-row-actions")}>
												<button
													type="button"
													className={c("hci-btn hci-btn-danger")}
													disabled={mutate.pending}
													onClick={() => void doUnlinkLinear()}
												>
													Unlink from Linear
												</button>
												<button
													type="button"
													className={c("hci-btn hci-btn-quiet")}
													onClick={() => setMenu(undefined)}
												>
													Close
												</button>
											</div>
										</>
									) : !linearEnabled ? (
										<div className={c("hci-muted")}>Linear integration is not configured on the server.</div>
									) : (
										<>
											<div className={c("hci-panel-title")}>Track in Linear</div>
											<select
												className={c("hci-select")}
												value={linearProjects.includes(linearProject) ? linearProject : ""}
												onChange={(event) => setLinearProject(event.target.value)}
												aria-label="Linear project"
											>
												<option value="">(No project)</option>
												{linearProjects.map((project) => (
													<option key={project} value={project}>
														{project}
													</option>
												))}
											</select>
											<input
												className={c("hci-input")}
												value={linearProject}
												onChange={(event) => setLinearProject(event.target.value)}
												onKeyDown={(event) => {
													if (event.key !== "Enter" || event.nativeEvent.isComposing || mutate.pending)
														return;
													event.preventDefault();
													void doTrackLinear();
												}}
												placeholder="Project (optional; type a project not listed)"
											/>
											<div className={c("hci-row-actions")}>
												<button
													type="button"
													className={c("hci-btn hci-btn-primary")}
													disabled={mutate.pending}
													onClick={() => void doTrackLinear()}
												>
													Track in Linear
												</button>
												<button
													type="button"
													className={c("hci-btn hci-btn-quiet")}
													onClick={() => setMenu(undefined)}
												>
													Cancel
												</button>
											</div>
										</>
									)}
								</div>
							)}
							{mutate.error !== undefined && <div className={c("hci-error")}>{mutate.error}</div>}
						</div>
						<div className={c("hci-detail-scroll")} ref={scrollRef}>
							{detailError !== undefined && <div className={c("hci-error")}>{detailError}</div>}
							{detail.body.trim() !== "" && (
								<div className={c("hci-md hci-body")}>
									<InboxMarkdown text={detail.body} />
								</div>
							)}
							{detail.payload !== undefined && detail.payload !== null && (
								<details
									className={c("hci-details")}
									ref={payloadRef}
									open={showPayload}
									onToggle={(event) => setShowPayload(event.currentTarget.open)}
								>
									<summary>Payload</summary>
									<pre className={c("hci-payload")}>{prettyJson(detail.payload)}</pre>
								</details>
							)}
							{detail.questions.length > 0 && (
								<QuestionsSection
									key={`questions:${detail.id}`}
									message={detail}
									held={held}
									unsent={unsent}
									onChanged={changed}
								/>
							)}
							{(detail.status !== "done" || detail.review != null) && (
								<ReviewPanel
									key={`review:${detail.id}`}
									message={detail}
									held={held}
									unsent={unsent}
									onChanged={changed}
								/>
							)}
							{replies.length > 0 && (
								<section className={c("hci-card")}>
									<div className={c("hci-card-title")}>Thread</div>
									{replies.map((entry, index) => {
										const reply = entry.reply as ReplyShape | undefined;
										if (reply === undefined) return null;
										return (
											<div className={c("hci-reply")} key={`${entry.at}-${index}`}>
												<div className={c("hci-reply-head")}>
													<span>{addressText(reply.from)}</span>
													<span className={c("hci-muted")} title={fullTime(entry.at)}>
														{relativeTime(entry.at)}
													</span>
													{reply.resolution != null && (
														<span className={c("hci-badge")}>{reply.resolution}</span>
													)}
												</div>
												{reply.text != null && reply.text.trim() !== "" && (
													<div className={c("hci-md")}>
														<InboxMarkdown text={reply.text} />
													</div>
												)}
												{reply.answers != null && reply.answers.length > 0 && (
													<ul className={c("hci-answers-summary")}>
														{reply.answers.map((answer) => (
															<li key={answer.question}>{answerSummary(answer)}</li>
														))}
													</ul>
												)}
											</div>
										);
									})}
								</section>
							)}
							{write !== undefined && (
								<section className={c("hci-card")}>
									<div className={c("hci-card-title")}>Reply</div>
									<textarea
										className={c("hci-textarea")}
										rows={3}
										value={replyText}
										onChange={(event) => setReplyText(event.target.value)}
										placeholder="Write a reply to the sender and subscribers…"
									/>
									<div className={c("hci-row-actions")}>
										<button
											type="button"
											className={c("hci-btn hci-btn-primary")}
											disabled={mutate.pending || replyText.trim() === ""}
											onClick={() => void doReply()}
										>
											{mutate.pending ? "Sending…" : "Send reply"}
										</button>
									</div>
								</section>
							)}
							{detail.history != null && detail.history.length > 0 && (
								<details className={c("hci-details hci-history")}>
									<summary>History ({detail.history.length})</summary>
									<div className={c("hci-history-list")}>
										{detail.history.map((entry, index) => (
											<div className={c("hci-history-row")} key={`${entry.at}-${entry.version}-${index}`}>
												<span className={c("hci-history-time")} title={fullTime(entry.at)}>
													{new Date(entry.at).toLocaleTimeString([], {
														hour: "2-digit",
														minute: "2-digit",
													})}
												</span>
												<span className={c("hci-history-text")}>
													{historyText(entry)}
													<span className={c("hci-muted")}> · v{entry.version}</span>
												</span>
											</div>
										))}
									</div>
								</details>
							)}
							<div className={c("hci-detail-foot")}>
								<span>{detail.id}</span>
								<span>created {relativeTime(detail.created)}</span>
							</div>
						</div>
					</div>
				)}
			</main>
			{showKeys && <KeysPanel onClose={() => setShowKeys(false)} />}
			<output className={c("hci-toast-place")}>
				{notice !== undefined && (
					<div className={c("hci-toast")} key={`${notice.text}:${notice.about ?? ""}`}>
						<span className={c("hci-toast-text")}>{notice.text}</span>
						{notice.about !== undefined && <span className={c("hci-toast-about")}>{notice.about}</span>}
					</div>
				)}
			</output>
		</div>
	);
}
