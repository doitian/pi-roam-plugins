// Text selected by touch: a long press and the system's handles send the page no mouse events, only the selection's own
// changes. It is taken once it rests, so that a handle can be dragged.

import { type RefObject, useEffect, useEffectEvent, useRef } from "react";

const REST_MS = 350;

/**
 * Calls `selected` once a selection made by touch rests, again after each change, and `cleared` once it is gone; not
 * while a finger is on `popup`, as its press may clear the selection it acts on. Answers whether the last press was a
 * touch.
 */
export function useTouchSelection(
	popup: RefObject<HTMLElement | null>,
	selected: () => void,
	cleared: () => void,
): RefObject<boolean> {
	const touched = useRef(false);
	const onSelected = useEffectEvent(selected);
	const onCleared = useEffectEvent(cleared);
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let onPopup = false;
		const later = () => {
			clearTimeout(timer);
			timer = setTimeout(rest, REST_MS);
		};
		const rest = () => {
			if (onPopup) later();
			else if (window.getSelection()?.isCollapsed === false) onSelected();
			else onCleared();
		};
		const down = (event: PointerEvent) => {
			touched.current = event.pointerType !== "mouse";
			onPopup = event.target instanceof Node && popup.current?.contains(event.target) === true;
		};
		const up = () => {
			onPopup = false;
		};
		const changed = () => {
			if (touched.current) later();
		};
		window.addEventListener("pointerdown", down, true);
		window.addEventListener("pointerup", up, true);
		window.addEventListener("pointercancel", up, true);
		document.addEventListener("selectionchange", changed);
		return () => {
			clearTimeout(timer);
			window.removeEventListener("pointerdown", down, true);
			window.removeEventListener("pointerup", up, true);
			window.removeEventListener("pointercancel", up, true);
			document.removeEventListener("selectionchange", changed);
		};
	}, [popup]);
	return touched;
}
