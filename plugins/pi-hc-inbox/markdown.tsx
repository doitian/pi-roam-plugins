// The inbox's Markdown: Elanor's Markdown with Pi's page engines, with sequence diagram labels normalized so
// semicolons in a label don't make Pele fail to draw the diagram.

import {
	Diagram,
	Markdown,
	type MarkdownComponents,
	type MarkdownDiagramProps,
	type MarkdownProps,
} from "@earendil-works/elanor-markdown/react";
import { normalizeMermaidSequence } from "./markdown-source.ts";

function InboxDiagram({ source }: MarkdownDiagramProps) {
	return <Diagram source={normalizeMermaidSequence(source)} />;
}

const COMPONENTS: Partial<MarkdownComponents> = { diagram: InboxDiagram };

export function InboxMarkdown(props: MarkdownProps) {
	return <Markdown {...props} components={COMPONENTS} />;
}
