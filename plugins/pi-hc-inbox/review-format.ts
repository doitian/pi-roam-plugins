// Annotation and feedback text in Plannotator's exported shapes (plannotator-tui's export.rs and gate.rs), so agents
// that read hc-inbox reviews see the same numbered Markdown whether the review ran in the TUI or here.

export type NoteKind = "comment" | "delete" | "good";

export type Note = {
	id: string;
	kind: NoteKind;
	quote: string;
	body: string;
	/** The file the note belongs to (basename for a single file, relative path in a folder). */
	file?: string;
	lines?: [number, number];
};

export function newNoteId(): string {
	const crypto = globalThis.crypto;
	if (crypto !== undefined && typeof crypto.randomUUID === "function") return crypto.randomUUID();
	return `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function singleLine(text: string): string {
	return text.split(/\s+/).filter(Boolean).join(" ");
}

export function fence(text: string): string {
	const longest = Math.max(0, ...text.split(/[^`]+/).map((run) => run.length));
	const marker = "`".repeat(Math.max(2, longest) + 1);
	return `${marker}\n${text}\n${marker}`;
}

function quoteLines(text: string): string {
	return text.replace(/\n/g, "\n> ");
}

function formatAnnotationEntry(note: Note, index: number): string {
	const lineLabel =
		note.lines === undefined
			? ""
			: note.lines[0] === note.lines[1]
				? ` (line ${note.lines[0]})`
				: ` (lines ${note.lines[0]}\u2013${note.lines[1]})`;
	const body = note.body.trim();
	let out = `## Annotation ${index}${lineLabel}\n`;
	if (note.kind === "delete") {
		out += `Remove this:\n${fence(note.quote)}\n> ${body === "" ? "I don't want this." : quoteLines(body)}`;
	} else if (note.kind === "good") {
		out += `Looks good: "${singleLine(note.quote)}"`;
		if (body !== "") out += `\n> ${quoteLines(body)}`;
	} else {
		out += `Comment on: "${singleLine(note.quote)}"\n> ${quoteLines(body)}`;
	}
	return out;
}

/** `# Annotations on <name>` sections, grouped by file, then any general notes. */
export function annotationsFeedback(notes: readonly Note[], general: string, defaultName: string): string {
	const trimmedGeneral = general.trim();
	if (notes.length === 0) return trimmedGeneral;
	const groups = new Map<string, Note[]>();
	for (const note of notes) {
		const key = note.file !== undefined && note.file !== "" ? note.file : defaultName;
		const list = groups.get(key);
		if (list === undefined) groups.set(key, [note]);
		else list.push(note);
	}
	const sections: string[] = [];
	for (const [name, list] of groups) {
		const entries = list.map((note, index) => formatAnnotationEntry(note, index + 1));
		sections.push(`# Annotations on ${name}\n\n${entries.join("\n\n")}`);
	}
	let out = sections.join("\n\n");
	if (trimmedGeneral !== "") out += `\n\n## General notes\n\n${trimmedGeneral}`;
	return out;
}

/** Plannotator's `approvedWithNotes` message, byte for byte, with its optional `File:`/`Folder:` line. */
export function approvalMessage(context: string, feedback: string): string {
	const trimmed = feedback.trim();
	if (trimmed === "") return "The user approved.";
	const ctx = context.trim() === "" ? "" : `${context.trim()}\n\n`;
	return (
		"# Approved with Notes\n\n" +
		"The artifact is approved. The notes below are non-blocking guidance, not a request for another revision.\n\n" +
		`${ctx}${trimmed}\n\n` +
		"Do not revise or reopen the artifact solely because of these notes unless the user explicitly requests it. " +
		"Carry the notes into subsequent work where applicable."
	);
}

/** 1-based source line span of `quote` in `source`, when the rendered selection can be found in the Markdown source. */
export function findLines(source: string, quote: string): [number, number] | undefined {
	if (source === "" || quote === "") return undefined;
	let index = source.indexOf(quote);
	let matched = quote;
	if (index < 0) {
		// The rendered text collapses Markdown's emphasis/code markers; try the single-line form as a fallback.
		const flat = singleLine(quote);
		const flatSource = source.replace(/[*_`#>]/g, "");
		const flatIndex = flatSource.indexOf(flat);
		if (flat === "" || flatIndex < 0) return undefined;
		// Approximate only for line numbers: find the first line of the quote in the source.
		const first = quote.split(/\r?\n/).find((line) => line.trim() !== "");
		if (first === undefined) return undefined;
		index = source.indexOf(first.trim());
		matched = first.trim();
		if (index < 0) return undefined;
	}
	const start = source.slice(0, index).split("\n").length;
	const end = source.slice(0, index + matched.length).split("\n").length;
	return [start, Math.max(start, end)];
}
