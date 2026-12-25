// Sequence diagram labels with ASCII semicolons render: Pele reads ";" as a statement separator.

import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeMermaidSequence, restoreSemicolons } from "../markdown-source.ts";

test("hides semicolons inside sequence diagram labels from Pele", () => {
	const source = [
		"sequenceDiagram",
		"  participant UI as Client",
		"  participant S3 as Storage (bucket)",
		"  UI->>S3: upload file (first try; then retry)",
	].join("\n");
	const normalized = normalizeMermaidSequence(source);
	assert.ok(normalized.includes("first try\u037e then"));
	assert.ok(!normalized.includes("first try; then"));
});

test("keeps semicolons that separate sequence statements", () => {
	const source = "sequenceDiagram\n  A->>B: one; B->>A: two\n  note over A: x; y";
	const normalized = normalizeMermaidSequence(source);
	assert.ok(normalized.includes("one; B->>A: two"));
	assert.ok(normalized.includes("x\u037e y"));
});

test("leaves other diagrams untouched", () => {
	const source = "flowchart LR\n  A --> B; B --> C";
	assert.equal(normalizeMermaidSequence(source), source);
});

test("keeps character codes, notes and a directive before the diagram", () => {
	const source = [
		'%%{init: {"themeCSS": "a{x:y;z:w}"}}%%',
		"sequenceDiagram",
		"  A->>B: say #quot;hi#quot; #59; now",
		"  A->>B: one; Note over A: two",
		"  A->>B: done;",
	].join("\n");
	assert.equal(normalizeMermaidSequence(source), source);
});

test("reads and/else after a semicolon as words, and restores a selection's semicolons", () => {
	const normalized = normalizeMermaidSequence("sequenceDiagram\n  A->>B: check; and retry; else fail");
	assert.ok(!normalized.includes(";"));
	assert.ok(restoreSemicolons(normalized).endsWith("check; and retry; else fail"));
});
