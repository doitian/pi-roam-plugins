// Pele (Pi's diagram engine), like Mermaid, reads ";" in a sequence diagram as the end of a statement, so a semicolon
// in a message's words fails the whole diagram. Such a semicolon becomes U+037E, which looks the same.

const LABEL_SEMICOLON = "\u037e";

/** What can follow a ";" that really ends a statement. `and`, `else` and the like read as words: labels have them. */
const STATEMENTS = [
	/^$/,
	/^%%/,
	/^(?:end|autonumber\b.*)$/i,
	/^note\s+(?:over|left of|right of)\s/i,
	/^(?:create\s+)?(?:participant|actor)\s+\S/i,
	/^(?:activate|deactivate|destroy)\s+\S/i,
	/^(?:loop|alt|opt|par|par_over|critical|rect|box)\b/i,
	/^[^:]*(?:->|-->|-x|-\)|<<-)[^:]*:/,
];

function startsStatement(after: string): boolean {
	const text = after.trim();
	return STATEMENTS.some((statement) => statement.test(text));
}

function normalizeLine(line: string): string {
	return line.replace(/;/g, (semicolon, at: number) => {
		// Mermaid's own character codes (`#59;`, `#quot;`) need theirs.
		if (/#\w+$/.test(line.slice(0, at))) return semicolon;
		return startsStatement(line.slice(at + 1)) ? semicolon : LABEL_SEMICOLON;
	});
}

/** A sequence diagram's source with the semicolons in its labels safe to draw; any other diagram as it is. */
export function normalizeMermaidSequence(source: string): string {
	const header = /^[ \t]*sequenceDiagram\b/m.exec(source);
	if (header === null) return source;
	const body = header.index + header[0].length;
	return source.slice(0, body) + source.slice(body).split("\n").map(normalizeLine).join("\n");
}

/** Text selected in a rendered document, with the semicolons its source has. */
export function restoreSemicolons(text: string): string {
	return text.replaceAll(LABEL_SEMICOLON, ";");
}
