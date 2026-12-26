// The inbox's commands and their keys: hc-inbox-tui's, where the page has the same action and the key is free there.
// They run only with the inbox's view in focus, and a plain key typed in a field stays the field's. Left out: Ctrl with
// F, B, J, K and Y (a Mac's text fields move, cut and paste with them), Tab (it moves the focus: A instead), and the TUI's chat,
// batch selection, prompt copy and quit, which the page doesn't have.

import { int } from "@earendil-works/pi-roam/v1";
import type { Command } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { hcInboxPlugin } from "./plugin.ts";

const make = (id: string, title: Command["title"], keys: readonly string[], repeats?: true): Command => ({
	id: hcInboxPlugin.id(id),
	title,
	keys,
	...(repeats ? { repeats } : {}),
});

export const NextMessage = make("next", messages.message("keyNext"), ["j"], true);
export const PreviousMessage = make("previous", messages.message("keyPrevious"), ["k"], true);
export const FirstMessage = make("first", messages.message("keyFirst"), ["g"]);
export const LastMessage = make("last", messages.message("keyLast"), ["shift+g"]);
export const AnswerQuestion = make("answer", messages.message("keyAnswer"), ["enter"]);
export const PickChoice: Command<number> = {
	id: hcInboxPlugin.id("pick"),
	title: messages.message("keyPick"),
	args: int(),
	keys: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((choice) => ({ key: String(choice), args: choice })),
};
export const OpenOther = make("other", messages.message("keyOther"), ["o"]);
export const OpenReview = make("review", messages.message("keyReview"), ["r"]);
export const Forward = make("forward", messages.message("keyForward"), ["f"]);
export const Linear = make("linear", messages.message("keyLinear"), ["l"]);
export const TogglePayload = make("payload", messages.message("keyPayload"), ["p"]);
export const Done = make("done", messages.message("keyDone"), ["d"]);
export const Dismiss = make("dismiss", messages.message("keyDismiss"), ["x"]);
export const ScrollDown = make("scroll-down", messages.message("keyScrollDown"), ["space", "pageDown"], true);
export const ScrollUp = make("scroll-up", messages.message("keyScrollUp"), ["b", "shift+space", "pageUp"], true);
/** Tab in the TUI. */
export const NextTab = make("next-tab", messages.message("keyNextTab"), ["a"]);
export const PreviousTab = make("previous-tab", messages.message("keyPreviousTab"), ["shift+a"]);
export const ShowKeys = make("keys", messages.message("keyKeys"), ["shift+/"]);

/** As the inbox's list of keys has them. */
export const LISTED: readonly Command<never>[] = [
	NextMessage,
	PreviousMessage,
	FirstMessage,
	LastMessage,
	ScrollDown,
	ScrollUp,
	AnswerQuestion,
	PickChoice,
	OpenOther,
	OpenReview,
	Forward,
	Linear,
	TogglePayload,
	Done,
	Dismiss,
	NextTab,
	PreviousTab,
	ShowKeys,
] as readonly Command<never>[];
