// A rendered selection becomes the source it shows, with its lines, as plannotator-tui quotes it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { locateInSource, locateRendered, wordsFinder, wordsShown } from "../locate.ts";
import { annotationsFeedback, type Note } from "../review-format.ts";

const source = [
	"# Demo",
	"",
	"Intro.",
	"",
	"Both tools share the notes in",
	"`GUIDE.md` and `.config/`. Start from `START.md`; see [the setup](docs/SETUP.md)",
	"for skills, and more.",
	"",
	"## Steps",
	"",
	"",
	"",
	"1. checkout a branch from `main` branch, and use `dispatch` to deploy.",
	"2. create a PR to `main` when it is finished. Then **merge** it.",
	"- [x] merge done",
	"",
	"```js",
	"1. const a = b[0](c);",
	"```",
].join("\n");

const at = (quote: string, before = "") => locateRendered(source, quote, before);

test("exports the same text as plannotator-tui for the same passages, in document order", () => {
	const note = (id: string, kind: Note["kind"], body: string, quote: string): Note => ({
		id,
		kind,
		body,
		file: "README.md",
		...at(quote)!,
	});
	const notes = [
		note("3", "comment", "test", "create a PR to main when it is finished. Then merge it."),
		note(
			"1",
			"good",
			"",
			"Both tools share the notes in GUIDE.md and .config/. Start from START.md; see the setup for skills, and more.",
		),
		note("2", "delete", "", "checkout a branch from main branch, and use dispatch to deploy."),
	];
	assert.equal(
		annotationsFeedback(notes, "", "README.md"),
		[
			"# Annotations on README.md",
			"",
			"## Annotation 1 (lines 5–7)",
			'Looks good: "Both tools share the notes in `GUIDE.md` and `.config/`. Start from `START.md`; see [the setup](docs/SETUP.md) for skills, and more."',
			"",
			"## Annotation 2 (line 13)",
			"Remove this:",
			"```",
			"1. checkout a branch from `main` branch, and use `dispatch` to deploy.",
			"```",
			"> I don't want this.",
			"",
			"## Annotation 3 (line 14)",
			'Comment on: "2. create a PR to `main` when it is finished. Then **merge** it."',
			"> test",
		].join("\n"),
	);
});

test("quotes part of a line without its marker, and takes in the markers and links around a word", () => {
	assert.equal(at("checkout a branch")?.quote, "checkout a branch");
	assert.equal(at("GUIDE.md")?.quote, "`GUIDE.md`");
	assert.equal(at("the setup")?.quote, "[the setup](docs/SETUP.md)");
	assert.equal(at("see the setup")?.quote, "see [the setup](docs/SETUP.md)");
	assert.equal(at("Then merge")?.quote, "Then **merge**");
	assert.equal(at("Steps")?.quote, "## Steps");
});

test("tells equal passages apart by the text before them", () => {
	assert.deepEqual(at("merge")?.lines, [14, 14]);
	assert.deepEqual(at("merge", "create a PR to main when it is finished. Then merge it.")?.lines, [15, 15]);
});

test("spans blocks, reads code as it is, and gives up on text the source lacks", () => {
	assert.deepEqual(at("Intro.\n\nBoth tools")?.lines, [3, 5]);
	assert.deepEqual(at("1. const a = b[0](c);")?.lines, [18, 18]);
	assert.equal(at("not there"), undefined);
	assert.equal(at("→"), undefined);
});

test("a selection in the source view is exact", () => {
	const offset = source.lastIndexOf("merge");
	assert.deepEqual(locateInSource(source, "merge", offset), { quote: "merge", lines: [15, 15], start: offset });
});

const code =
	"Run `npm test` and `a_b[0](c)` then **`deploy()`** it.\n\nUse `&amp;` or `*.md` in [the `x` guide](g.md) (now).\n";
const shown = "Run npm test and a_b[0](c) then deploy() it.Use &amp; or *.md in the x guide (now).";

test("quotes inline code whole once a selection reaches out of it, and part of it as it is", () => {
	const quote = (words: string) => locateRendered(code, words, shown.slice(0, shown.indexOf(words)))?.quote;
	assert.equal(quote("npm"), "npm");
	assert.equal(quote("npm test"), "`npm test`");
	assert.equal(quote("test and"), "`npm test` and");
	assert.equal(quote("Run npm"), "Run `npm test`");
	assert.equal(quote("test and a_b"), "`npm test` and `a_b[0](c)`");
	assert.equal(quote("a_b[0](c)"), "`a_b[0](c)`");
	assert.equal(quote("deploy()"), "**`deploy()`**");
	assert.equal(quote("&amp;"), "`&amp;`");
	assert.equal(quote("*.md in the"), "`*.md` in [the `x` guide](g.md)");
	assert.equal(quote("guide (now)"), "[the `x` guide](g.md) (now)");
});

test("marks a passage with its punctuation where the page shows it", () => {
	const words = wordsShown(code);
	const find = wordsFinder(shown);
	const mark = (quote: string) => {
		const start = code.indexOf(quote);
		const place = find(words(start, start + quote.length)!)!;
		return shown.slice(...place);
	};
	assert.equal(mark("**`deploy()`**"), "deploy()");
	assert.equal(mark("`a_b[0](c)` then"), "a_b[0](c) then");
	assert.equal(mark("`&amp;` or `*.md`"), "&amp; or *.md");
	assert.equal(mark("[the `x` guide](g.md) (now)."), "the x guide (now).");
});
