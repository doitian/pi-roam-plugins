// The annotated passages, marked where the document shows them for as long as their notes exist: CSS custom highlights,
// so the page's DOM stays as React made it. `inbox.module.css` gives each kind its look.

import { type RefObject, useLayoutEffect, useRef } from "react";
import { type Words, wordsFinder, wordsShown } from "./locate.ts";
import type { Note, NoteKind } from "./review-format.ts";

type Marked = { readonly note: Note; readonly range: Range };

const NAMES: Record<NoteKind, string> = {
	good: "ian-hc-inbox-good",
	comment: "ian-hc-inbox-comment",
	delete: "ian-hc-inbox-delete",
};

/** `content`'s text and a range in it by offsets. */
function textOf(content: HTMLElement) {
	const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
	const nodes: { node: Node; at: number }[] = [];
	let text = "";
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		nodes.push({ node, at: text.length });
		text += node.nodeValue ?? "";
	}
	const range = (start: number, end: number): Range | undefined => {
		const first = nodes.findLast(({ at }) => at <= start);
		const last = nodes.findLast(({ at }) => at < end);
		if (first === undefined || last === undefined) return undefined;
		const out = document.createRange();
		out.setStart(first.node, start - first.at);
		out.setEnd(last.node, end - last.at);
		return out;
	};
	return { text, range };
}

function marksIn(content: HTMLElement, notes: readonly Note[], source: string, rendered: boolean): Marked[] {
	const shown = textOf(content);
	const words = rendered ? wordsShown(source) : undefined;
	const find = rendered ? wordsFinder(shown.text) : undefined;
	return notes.flatMap((note) => {
		// A source reloaded with other text there has nothing to mark.
		const placed = note.start !== undefined && source.startsWith(note.quote, note.start);
		let place: readonly [number, number] | undefined;
		if (words === undefined || find === undefined) {
			if (placed) place = [note.start!, note.start! + note.quote.length];
		} else {
			const wanted: Words | undefined = placed
				? words(note.start!, note.start! + note.quote.length)
				: note.start === undefined
					? note.words
					: undefined;
			if (wanted !== undefined) place = find(wanted);
		}
		const range = place === undefined ? undefined : shown.range(...place);
		return range === undefined ? [] : [{ note, range }];
	});
}

/**
 * Marks `notes` in `content`, which shows `source` (`rendered` as Markdown, else as it is), again whenever what it shows
 * changes (code gets its colors and diagrams are drawn late). Answers which note is shown at a point of the window.
 */
export function useNoteHighlights(
	content: RefObject<HTMLElement | null>,
	notes: readonly Note[],
	source: string | undefined,
	rendered: boolean,
): (x: number, y: number) => Note | undefined {
	const marks = useRef<readonly Marked[]>([]);
	useLayoutEffect(() => {
		const element = content.current;
		if (element === null || source === undefined || notes.length === 0) return;
		const supported = typeof CSS !== "undefined" && "highlights" in CSS;
		const clear = () => {
			if (supported)
				for (const { note, range } of marks.current) CSS.highlights.get(NAMES[note.kind])?.delete(range);
			marks.current = [];
		};
		const mark = () => {
			clear();
			marks.current = marksIn(element, notes, source, rendered);
			if (!supported) return;
			for (const { note, range } of marks.current) {
				const highlight = CSS.highlights.get(NAMES[note.kind]) ?? new Highlight();
				highlight.add(range);
				CSS.highlights.set(NAMES[note.kind], highlight);
			}
		};
		mark();
		const observer = new MutationObserver(mark);
		observer.observe(element, { childList: true, characterData: true, subtree: true });
		return () => {
			observer.disconnect();
			clear();
		};
	}, [content, notes, source, rendered]);
	return (x, y) =>
		marks.current.findLast(({ range }) =>
			[...range.getClientRects()].some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom),
		)?.note;
}
