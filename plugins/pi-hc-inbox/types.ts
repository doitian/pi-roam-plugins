// The shapes the hc-inbox server answers with (hc-inbox-proto's model.rs), shared by the server facet and the page.
// Types only: nothing here loads at run time.

export type Address = {
	kind: "hc" | "bot" | "http" | "user" | string;
	address?: string;
	name?: string;
};

export type Question = {
	id: string;
	prompt: string;
	context?: string | null;
	choices?: string[];
	recommended?: string | null;
	multi: boolean;
};

export type Answer = {
	question: string;
	selected: string[];
	other?: string | null;
	note?: string | null;
};

export type ReviewRequest =
	| { kind: "file"; path: string; terminal?: string | null }
	| {
			kind: "diff";
			repo?: string | null;
			base?: string | null;
			commit?: string | null;
			pr?: number | null;
			staged?: boolean;
			unstaged?: boolean;
			uncommitted?: boolean;
			terminal?: string | null;
	  };

export type LinearIssue = { id: string; identifier: string; url: string; linked: boolean };

export type HistoryEntry = {
	at: string;
	version: number;
	event: string;
	[k: string]: unknown;
};

export type Message = {
	id: string;
	version: number;
	status: "new" | "triage" | "pending" | "done" | string;
	source: string;
	sender?: Address | null;
	subscribers: Address[];
	title: string;
	body: string;
	url?: string | null;
	payload?: unknown;
	labels: string[];
	questions: Question[];
	answers: Answer[];
	review?: ReviewRequest | null;
	linear?: LinearIssue | null;
	notify_on_linear?: boolean;
	resolution?: "answered" | "dismissed" | "forwarded" | string | null;
	history?: HistoryEntry[];
	created: string;
	updated: string;
};

export type Counts = {
	new: number;
	triage: number;
	pending: number;
	done: number;
	/** The pending ones not tracked in Linear; hc-inbox-server 0.7 doesn't count them. */
	waiting?: number;
};

export type Health = {
	version: string;
	last_seq: number;
	counts: Counts;
	linear?: boolean | null;
	linear_projects?: string[] | null;
};

export type Snapshot =
	| {
			ok: true;
			health: Health;
			pending: Message[];
			/** Not for the person yet: new, or with a bot in triage. */
			triage: Message[];
			/** The latest finished ones. */
			done: Message[];
			suggestions: string[];
			at: number;
	  }
	| { ok: false; error: string };

/** An event of the server's stream; 0.7 sends neither `kind` nor `counts`, and none for a purge. */
export type InboxStreamEvent =
	| {
			kind?: "message";
			seq: number;
			counts?: Counts;
			previous_status?: string;
			change: HistoryEntry;
			message: Message;
	  }
	| { kind: "purged"; seq: number; counts?: Counts; at?: string; ids: string[] };

/** What an open view hears of a stream event (the kind's `changed`): a message comes without payload and history. */
export type InboxDelta =
	| { kind: "message"; seq: number; change: HistoryEntry; message: Message; payloadChanged?: boolean }
	| { kind: "purged"; seq: number; ids: string[] };

export type FileEntry = { name: string; dir: boolean; size?: number };

export type ReviewView =
	| {
			kind: "file";
			root: string;
			rel: string;
			name: string;
			text: string;
			truncated: boolean;
			markdown: boolean;
			binary: boolean;
			size: number;
	  }
	| { kind: "dir"; root: string; rel: string; entries: FileEntry[] }
	| { kind: "document"; title: string; text: string }
	| {
			kind: "diff";
			repo: string;
			scope: string;
			diff: string;
			empty: boolean;
			truncated: boolean;
	  };
