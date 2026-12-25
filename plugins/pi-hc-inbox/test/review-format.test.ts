// The exported annotation and approval Markdown matches plannotator-tui's export shapes, and line spans map a rendered
// selection back into the source when it can.

import assert from "node:assert/strict";
import { test } from "node:test";
import { annotationsFeedback, approvalMessage, findLines, type Note } from "../review-format.ts";

const notes: Note[] = [
	{
		id: "a",
		kind: "comment",
		quote: "login page",
		body: "Which page?\nBe specific.",
		file: "plan.md",
		lines: [3, 3],
	},
	{
		id: "b",
		kind: "good",
		quote: "looks right",
		body: "",
		file: "plan.md",
	},
];

test("annotations are numbered Markdown with quotes and quoted bodies", () => {
	assert.equal(
		annotationsFeedback(notes, "", "plan.md"),
		[
			"# Annotations on plan.md",
			"",
			"## Annotation 1 (line 3)",
			'Comment on: "login page"',
			"> Which page?",
			"> Be specific.",
			"",
			"## Annotation 2",
			'Looks good: "looks right"',
		].join("\n"),
	);
});

test("delete notes fence their quote so Markdown cannot escape, and general notes follow", () => {
	const deleteNote: Note = {
		id: "c",
		kind: "delete",
		quote: "a\n```b```",
		body: "",
		file: "a.md",
	};
	const out = annotationsFeedback([deleteNote], "general note", "a.md");
	assert.ok(
		out.startsWith(
			"# Annotations on a.md\n\n## Annotation 1\nRemove this:\n````\na\n```b```\n````\n> I don't want this.",
		),
	);
	assert.ok(out.endsWith("\n\n## General notes\n\ngeneral note"));
});

test("notes from different files become separate sections", () => {
	const out = annotationsFeedback(
		[
			{ id: "1", kind: "comment", quote: "one", body: "first", file: "a.md" },
			{ id: "2", kind: "comment", quote: "two", body: "second", file: "docs/b.md" },
		],
		"",
		"a.md",
	);
	assert.ok(out.includes("# Annotations on a.md\n\n## Annotation 1"));
	assert.ok(out.includes("\n\n# Annotations on docs/b.md\n\n## Annotation 1"));
});

test("approval with notes uses Plannotator's approvedWithNotes message and optional File line", () => {
	const feedback = annotationsFeedback(notes, "", "plan.md");
	const out = approvalMessage("File: /tmp/plan.md", feedback);
	assert.ok(out.startsWith("# Approved with Notes\n\nThe artifact is approved."));
	assert.ok(out.includes("\n\nFile: /tmp/plan.md\n\n# Annotations on plan.md"));
	assert.ok(out.endsWith("Carry the notes into subsequent work where applicable."));
	assert.equal(approvalMessage("", "   "), "The user approved.");
});

test("findLines finds a quote in source and maps it to 1-based lines", () => {
	const source = "# Title\n\nSome text here\nmore text\n";
	assert.deepEqual(findLines(source, "text here"), [3, 3]);
	assert.deepEqual(findLines(source, "Some text here\nmore"), [3, 4]);
	assert.equal(findLines(source, "missing"), undefined);
});
