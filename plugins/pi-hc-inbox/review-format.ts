// Annotation and feedback text in Plannotator's exported shapes (plannotator-tui's export.rs and gate.rs), so agents
// that read hc-inbox reviews see the same numbered Markdown whether the review ran in the TUI or here.

import type { Words } from "./locate.ts";

export type NoteKind = "comment" | "delete" | "good";

export type Note = {
	id: string;
	kind: NoteKind;
	quote: string;
	body: string;
	/** The file the note belongs to (basename for a single file, relative path in a folder). */
	file?: string;
	lines?: [number, number];
	/** Where the quote starts in its file's source. */
	start?: number;
	/** The selected words, to find a quote the source doesn't have (a diagram's label). */
	words?: Words;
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

/** Notes as they are listed and sent: by file as first annotated, then in document order, unplaced ones last. */
export function inDocumentOrder(notes: readonly Note[]): Note[] {
	const files = [...new Set(notes.map((note) => note.file))];
	const start = (note: Note) => note.start ?? Number.MAX_SAFE_INTEGER;
	return [...notes].sort((a, b) => files.indexOf(a.file) - files.indexOf(b.file) || start(a) - start(b));
}

/** `# Annotations on <name>` sections, grouped by file, then any general notes. */
export function annotationsFeedback(notes: readonly Note[], general: string, defaultName: string): string {
	const trimmedGeneral = general.trim();
	if (notes.length === 0) return trimmedGeneral;
	const groups = new Map<string, Note[]>();
	for (const note of inDocumentOrder(notes)) {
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
