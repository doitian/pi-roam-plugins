// Where text selected in a rendered document lies in its Markdown source, so an annotation quotes the source with its
// lines as plannotator-tui does. Rendering drops markers, link targets and list numbers and wraps lines its own way, so
// both sides are compared by their letters and digits alone.

export type Located = {
	/** The source under the selection. */
	readonly quote: string;
	/** 1-based, first and last. */
	readonly lines: [number, number];
	/** Where the quote starts in the source: annotations are listed in document order. */
	readonly start: number;
};

const WORD = /[\p{L}\p{N}]/u;
const MARKERS = "*_~";
const LINE_PREFIX = /^[ \t]*(?:>[ \t]*)*(?:#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?$/;
/** What a line has that its rendering doesn't show: list numbers and task boxes, pictures, link targets, entities. */
const UNSHOWN = [
	/^[ \t>]*(?:[-*+][ \t]+)?\d+[.)](?=[ \t])/g,
	/^[ \t>]*(?:[-*+]|\d+[.)])[ \t]+\[[ xX]\](?=[ \t])/g,
	/!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g,
	/\](?:\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\]\n]*\])/g,
	/&(?:#\d+|#x[\da-f]+|[a-z]\w*);/gi,
];

const CODE = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;
const LINK = /(?<!!)\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\](?:\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\]\n]*\])/g;

/** Inline code or a link: all of it, and the part of it that is shown. */
type Span = { readonly start: number; readonly end: number; readonly from: number; readonly to: number };

type Parsed = {
	/** For each place in the source that isn't shown, where that stretch ends; 0 where the source is shown. */
	readonly hidden: Uint32Array;
	readonly spans: readonly Span[];
};

function parse(source: string): Parsed {
	const hidden = new Uint32Array(source.length);
	const spans: Span[] = [];
	const hide = (start: number, end: number) => hidden.fill(end, start, end);
	let fence: string | undefined;
	let at = 0;
	for (const line of source.split("\n")) {
		const mark = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}|~{3,})/.exec(line)?.[1];
		const closes = fence !== undefined && mark?.startsWith(fence) === true;
		if (closes || (fence === undefined && mark !== undefined)) {
			hide(at, at + line.length);
			fence = closes ? undefined : mark;
		} else if (fence === undefined) {
			// Code shows what it holds as written: nothing in it is a link or an entity.
			const bare = line.replace(CODE, (whole, ticks: string, code: string, index: number) => {
				const start = at + index;
				const end = start + whole.length;
				spans.push({ start, end, from: start + ticks.length, to: end - ticks.length });
				hide(start, start + ticks.length);
				hide(end - ticks.length, end);
				return ticks + "x".repeat(code.length) + ticks;
			});
			for (const pattern of UNSHOWN) {
				for (const match of bare.matchAll(pattern)) hide(at + match.index, at + match.index + match[0].length);
			}
			for (const match of bare.matchAll(LINK)) {
				const start = at + match.index;
				const from = start + 1;
				spans.push({ start, end: start + match[0].length, from, to: from + match[1]!.length });
			}
		}
		at += line.length + 1;
	}
	return { hidden, spans };
}

/** The letters and digits of `text` and where each is in it, less what `hidden` marks. */
function letters(text: string, hidden?: Uint32Array): { text: string; at: number[] } {
	let out = "";
	const at: number[] = [];
	for (let i = 0; i < text.length; ) {
		const char = String.fromCodePoint(text.codePointAt(i)!);
		if (!hidden?.[i] && WORD.test(char)) {
			out += char;
			for (let unit = 0; unit < char.length; unit++) at.push(i + unit);
		}
		i += char.length;
	}
	return { text: out, at };
}

/** Where `needle` starts in `text`: its occurrence number `nth` (from 0), or the last there is. */
function occurrence(text: string, needle: string, nth: number): number {
	let found = -1;
	for (let i = 0; i <= nth; i++) {
		const next = text.indexOf(needle, found + 1);
		if (next < 0) break;
		found = next;
	}
	return found;
}

function countBefore(before: string, needle: string): number {
	const text = before + needle;
	let count = 0;
	for (let at = text.indexOf(needle); at >= 0 && at < before.length; at = text.indexOf(needle, at + 1)) count++;
	return count;
}

function linesOf(source: string, start: number, end: number): [number, number] {
	const lineAt = (offset: number) => source.slice(0, offset).split("\n").length;
	return [lineAt(start), lineAt(Math.max(start, end - 1))];
}

function located(source: string, start: number, end: number): Located {
	return { quote: source.slice(start, end), lines: linesOf(source, start, end), start };
}

/** How many runs of `marker` `text` has: odd when one was opened and not closed. */
function unclosed(text: string, marker: string): boolean {
	let runs = 0;
	for (let i = 0; i < text.length; i++) if (text[i] === marker && text[i - 1] !== marker) runs++;
	return runs % 2 === 1;
}

/** Takes in whole any code or link the selection has all of or reaches out of: half of one is broken Markdown. */
function withSpans(spans: readonly Span[], from: number, to: number): [number, number] {
	let start = from;
	let end = to;
	for (let grown = true; grown; ) {
		grown = false;
		for (const span of spans) {
			const overlaps = start < span.to && end > span.from;
			const part = start >= span.from && end <= span.to && (start > span.from || end < span.to);
			if (!overlaps || part || (start <= span.start && end >= span.end)) continue;
			start = Math.min(start, span.start);
			end = Math.max(end, span.end);
			grown = true;
		}
	}
	return [start, end];
}

/** Takes in the emphasis markers around `[start, end)` whose other half is inside it or at its other side. */
function withMarkers(source: string, from: number, to: number): [number, number] {
	let start = from;
	let end = to;
	for (;;) {
		const left = source[start - 1];
		const right = source[end];
		const text = source.slice(start, end);
		if (left !== undefined && MARKERS.includes(left) && left === right) {
			start--;
			end++;
		} else if (right !== undefined && MARKERS.includes(right) && unclosed(text, right)) {
			while (source[end] === right) end++;
		} else if (left !== undefined && MARKERS.includes(left) && unclosed(text, left)) {
			while (source[start - 1] === left) start--;
		} else return [start, end];
	}
}

/** Takes in the punctuation the selection has at its ends. */
function withPunctuation(source: string, hidden: Uint32Array, quote: string, from: number, to: number) {
	const words = letters(quote).at;
	const ends = (text: string) => [...text.replace(/\s+/g, "")];
	let start = from;
	let end = to;
	let at = end;
	for (const char of ends(quote.slice(words.at(-1)! + 1))) {
		while (at < source.length && source[at] !== char && (hidden[at]! > 0 || MARKERS.includes(source[at]!))) at++;
		if (!source.startsWith(char, at)) break;
		at += char.length;
		end = at;
	}
	at = start;
	for (const char of ends(quote.slice(0, words[0])).reverse()) {
		while (at > 0 && source[at - 1] !== char && (hidden[at - 1]! > 0 || `${MARKERS}[`.includes(source[at - 1]!)))
			at--;
		if (!source.startsWith(char, at - char.length)) break;
		at -= char.length;
		start = at;
	}
	return [start, end] as const;
}

/** Some words and which of their occurrences (from 0), by letters and digits alone. */
export type Words = {
	readonly text: string;
	readonly nth: number;
	/** The punctuation before and after them. */
	readonly lead: string;
	readonly tail: string;
};

/** The punctuation of `text` before its first letter and after its last, less spaces and what `hidden` marks. */
function edges(text: string, at: readonly number[], hidden?: Uint32Array): Pick<Words, "lead" | "tail"> {
	const shown = (start: number, end: number) =>
		[...text.slice(start, end)].filter((char, i) => !/\s/.test(char) && !hidden?.[start + i]).join("");
	return { lead: shown(0, at[0] ?? 0), tail: shown((at.at(-1) ?? -1) + 1, text.length) };
}

/** The words of a selection: `before` is all the text shown before it. */
export function wordsSelected(quote: string, before: string): Words {
	const { text, at } = letters(quote);
	return { text, nth: text === "" ? 0 : countBefore(letters(before).text, text), ...edges(quote, at) };
}

/** Answers the words a stretch of `source` shows once rendered. */
export function wordsShown(source: string): (start: number, end: number) => Words | undefined {
	const { hidden } = parse(source);
	const shown = letters(source, hidden);
	return (start, end) => {
		const first = shown.at.findIndex((at) => at >= start);
		if (first < 0) return undefined;
		const after = shown.at.findIndex((at) => at >= end);
		const text = shown.text.slice(first, after < 0 ? undefined : after);
		if (text === "") return undefined;
		const at = shown.at.slice(first, first + text.length).map((place) => place - start);
		const around = edges(source.slice(start, end), at, hidden.subarray(start, end));
		return { text, nth: countBefore(shown.text.slice(0, first), text), ...around };
	};
}

/** Answers where in `text`, as the page shows it, words are: start and end. */
export function wordsFinder(text: string): (words: Words) => readonly [number, number] | undefined {
	const shown = letters(text);
	return (words) => {
		const found = words.text === "" ? -1 : occurrence(shown.text, words.text, words.nth);
		if (found < 0) return undefined;
		let start = shown.at[found]!;
		let end = shown.at[found + words.text.length - 1]! + 1;
		// A marker among the punctuation isn't shown: what the page doesn't have is passed over.
		for (const char of words.tail) if (text.startsWith(char, end)) end += char.length;
		for (const char of [...words.lead].reverse()) {
			if (text.startsWith(char, start - char.length)) start -= char.length;
		}
		return [start, end];
	};
}

/** A selection in the source shown as it is: `offset` is where it starts. */
export function locateInSource(source: string, quote: string, offset: number): Located | undefined {
	if (quote === "") return undefined;
	const start = source.startsWith(quote, offset) ? offset : source.indexOf(quote);
	return start < 0 ? undefined : located(source, start, start + quote.length);
}

/**
 * A selection in the rendered document: `quote` as selected, `before` all the text shown before it, which tells which
 * of several equal places it is. `undefined` when the source has no such text (a diagram's, a symbol alone).
 */
export function locateRendered(source: string, quote: string, before: string): Located | undefined {
	const needle = letters(quote).text;
	if (needle === "") return undefined;
	const { hidden, spans } = parse(source);
	const shown = letters(source, hidden);
	const found = occurrence(shown.text, needle, countBefore(letters(before).text, needle));
	if (found < 0) return undefined;
	const first = shown.at[found]!;
	const last = shown.at[found + needle.length - 1]! + 1;
	let [start, end] = withPunctuation(source, hidden, quote, first, last);
	[start, end] = withSpans(spans, start, end);
	const inCode = spans.some((span) => source[span.start] === "`" && start >= span.from && end <= span.to);
	if (!inCode) [start, end] = withMarkers(source, start, end);
	// A line selected whole is quoted whole, with its list or heading marker.
	const lineStart = source.lastIndexOf("\n", start - 1) + 1;
	const newline = source.indexOf("\n", start);
	const lineEnd = lineStart + source.slice(lineStart, newline < 0 ? undefined : newline).trimEnd().length;
	const prefix = source.slice(lineStart, start);
	if (end >= lineEnd && LINE_PREFIX.test(prefix)) start = lineStart + (prefix.length - prefix.trimStart().length);
	return located(source, start, end);
}
