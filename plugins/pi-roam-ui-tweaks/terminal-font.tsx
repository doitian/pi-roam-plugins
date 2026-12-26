// The terminal's font on this device: a font family (or list) installed on the device that runs Pi Desktop or the
// browser, so the terminal draws the Nerd Font symbols its programs print (its own font, Niphra Mono, has none). The
// value is kept per person and device (a stored page slot): another device clears it and keeps Pi Roam's own font. The
// terminals plugin draws a terminal's screen in the code typography token; the stylesheet only swaps the family of
// `[data-terminal-screen]`, reading the custom property the hold sets on the root.

import { Button } from "@earendil-works/elanor-react";
import { InputRow, plugin, RowList, RowNote, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { PreferenceSectionProps } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useLayoutEffect, useState } from "react";
import { messages } from "./plugin.ts";
import styles from "./terminal-font.module.css";

const tweaksWeb = plugin("pi-roam-ui-tweaks");

/** The terminal's font family list on this device (empty: Pi Roam's own code font). */
export const TerminalFont = tweaksWeb.pageSlot<string>("terminal-font", {
	initial: "",
	stored: {
		version: 1,
		// Browser storage holds whatever any page wrote: only a text is a font.
		parse: (value) => (typeof value === "string" ? value : undefined),
	},
});

/** The custom property the hold sets on the root, read by the stylesheet (`terminal-font.module.css`). */
const FONT_VARIABLE = "--pi-roam-ui-tweaks-terminal-font";

/** CSS font-family keywords that stand bare in a stack (never quoted as a family name). */
const GENERIC = new Set([
	"serif",
	"sans-serif",
	"monospace",
	"cursive",
	"fantasy",
	"system-ui",
	"ui-serif",
	"ui-sans-serif",
	"ui-monospace",
	"ui-rounded",
	"math",
	"emoji",
	"fangsong",
]);

/**
 * The CSS font-family list of a setting's text: families separated by commas, each quoted (generics bare), then Pi
 * Roam's own code stack, so a glyph the chosen fonts lack still falls back as before.
 */
export function fontStack(setting: string): string {
	const families = setting
		.split(",")
		.map((name) =>
			name
				.trim()
				.replace(/^(["'])(.*)\1$/, "$2")
				.trim(),
		)
		.filter((name) => name !== "")
		.map((name) =>
			GENERIC.has(name.toLowerCase()) ? name.toLowerCase() : `"${name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`,
		);
	return [...families, "var(--semantic-font-family-code)"].join(", ");
}

/**
 * Makes the terminals already open measure their cell again: a terminal measures its cell at mount and whenever its
 * box changes, so a one-pixel padding nudge (undone the next frame) tells it the font changed. Its own box comes back
 * the same; a fit to the new font's cell follows as on any box change.
 */
function remeasureTerminals(): void {
	for (const screen of document.querySelectorAll<HTMLElement>("[data-terminal-screen]")) {
		const before = screen.style.paddingBlockEnd;
		screen.style.paddingBlockEnd = "1px";
		requestAnimationFrame(() => {
			screen.style.paddingBlockEnd = before;
		});
	}
}

/** The stack last applied, so a render with the same one does not tell the terminals again. */
let applied: string | undefined;

/** Sets the page's terminal font from a setting's text (empty: Pi Roam's own) and tells the open terminals. */
export function applyTerminalFont(setting: string): void {
	const root = document.documentElement;
	const stack = setting.trim() === "" ? undefined : fontStack(setting);
	if (stack === undefined) root.style.removeProperty(FONT_VARIABLE);
	else root.style.setProperty(FONT_VARIABLE, stack);
	if (stack === applied) return;
	applied = stack;
	remeasureTerminals();
}

/** Applies this device's terminal font for the page's life and follows its change. Draws nothing. */
export function TerminalFontHold() {
	const [font] = usePageSlot(TerminalFont);
	useLayoutEffect(() => {
		applyTerminalFont(font);
	}, [font]);
	return null;
}

/** The section in the person's settings: the terminal font's family list on this device, applied as it is typed. */
export function TerminalFontSection(_props: PreferenceSectionProps) {
	const { t } = useMessages(messages);
	const [font, setFont] = usePageSlot(TerminalFont);
	const [draft, setDraft] = useState(font);
	// Another tab (or the reset) changed the stored value.
	useEffect(() => {
		setDraft(font);
	}, [font]);
	return (
		<div className={styles.body} data-terminal-font-section="">
			<RowList>
				<InputRow
					data={{ "data-terminal-font": "" }}
					end={
						draft === "" ? undefined : (
							<Button
								hierarchy="tertiary"
								onClick={() => {
									setDraft("");
									setFont("");
								}}
							>
								{t("fontReset")}
							</Button>
						)
					}
					label={t("fontFamily")}
					placeholder={t("fontPlaceholder")}
					value={draft}
					onChange={(next) => {
						setDraft(next);
						setFont(next);
					}}
					onSubmit={() => setFont(draft)}
				/>
			</RowList>
			<RowNote>{t("fontHint")}</RowNote>
		</div>
	);
}
