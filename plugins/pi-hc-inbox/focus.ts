// The keyboard's focus once the inbox is opened: its keys are heard only from inside it, and the row clicked in the rail
// would keep the focus.

import { type RefObject, useEffect } from "react";

/** Each inbox that shows, told of a press on the row. */
const showing = new Set<() => void>();

/** The inbox's row in the rail was pressed: an inbox that shows already isn't opened again by the click to come. */
export function rowPressed(): void {
	for (const pressed of showing) pressed();
}

const TYPED_IN = 'textarea, select, iframe, input, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/** Whether the person isn't typing or selecting elsewhere, as Pi's composer asks before it takes the focus. */
function mayTakeFocus(): boolean {
	return document.activeElement?.closest(TYPED_IN) == null && getSelection()?.isCollapsed !== false;
}

/** Gives `root` the focus when it comes to show, unless the person is at something else, and when its row is clicked. */
export function useFocusOnOpen(root: RefObject<HTMLElement | null>, shows: boolean): void {
	useEffect(() => {
		if (!shows) return;
		const take = () => {
			if (!root.current?.contains(document.activeElement) && mayTakeFocus()) {
				root.current?.focus({ preventScroll: true });
			}
		};
		take();
		// After the click, which the press comes before.
		const pressed = () => window.addEventListener("click", () => setTimeout(take, 0), { once: true });
		showing.add(pressed);
		return () => void showing.delete(pressed);
	}, [root, shows]);
}
