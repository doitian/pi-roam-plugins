// What appears once text is selected in a review: Approve, Comment, Reject or Copy, then for a comment its box in the same
// place, so the reader never leaves the passage. At the mouse; for a touch at the foot of the screen, clear of the
// system's own menu and handles and above its keyboard. In the browser's top layer: no pane clips or shifts it.

import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import type { NoteKind } from "./review-format.ts";
import { c } from "./web-shared.ts";

/** Where the popup goes: at a point of the window, or at its foot. */
export type Point = { readonly x: number; readonly y: number } | "foot";

const GAP = 10;
const EDGE = 8;
/** Above the foot of the screen, where a phone has its own bar. */
const FOOT = 28;

/** A box at `point`, kept inside the window; `name` places it again when what it holds changes. */
function AtPoint({ point, name, children }: { point: Point; name: string; children: ReactNode }) {
	const ref = useRef<HTMLDivElement | null>(null);
	useLayoutEffect(() => {
		const element = ref.current;
		if (element === null) return;
		element.showPopover();
		return () => element.hidePopover();
	}, []);
	const docked = point === "foot";
	const { x, y } = docked ? { x: 0, y: 0 } : point;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `name` stands for the box's content, whose size counts
	useLayoutEffect(() => {
		const element = ref.current;
		if (element === null) return;
		const place = () => {
			const { width, height } = element.getBoundingClientRect();
			// What shows of the window: less than all of it with a phone's keyboard up.
			const seen = window.visualViewport ?? {
				offsetLeft: 0,
				offsetTop: 0,
				width: window.innerWidth,
				height: window.innerHeight,
			};
			const below = y + GAP;
			const left = docked
				? seen.offsetLeft + (seen.width - width) / 2
				: Math.min(x, window.innerWidth - width - EDGE);
			const top = docked
				? seen.offsetTop + seen.height - height - FOOT
				: below + height + EDGE <= window.innerHeight
					? below
					: y - GAP - height;
			element.style.left = `${Math.max(EDGE, left)}px`;
			element.style.top = `${Math.max(EDGE, top)}px`;
		};
		place();
		window.addEventListener("resize", place);
		const seen = docked ? window.visualViewport : null;
		seen?.addEventListener("resize", place);
		seen?.addEventListener("scroll", place);
		return () => {
			window.removeEventListener("resize", place);
			seen?.removeEventListener("resize", place);
			seen?.removeEventListener("scroll", place);
		};
	}, [docked, x, y, name]);
	return (
		<div ref={ref} popover="manual" className={c("hci-pop", docked && "hci-pop-docked")} data-annotate={name}>
			{children}
		</div>
	);
}

/** The choices, or the comment's box once `draft` is a text. */
export function AnnotatePopup({
	point,
	quote,
	draft,
	onDraft,
	onAdd,
	onCopy,
	onClose,
}: {
	readonly point: Point;
	readonly quote: string;
	readonly draft: string | undefined;
	readonly onDraft: (draft: string) => void;
	readonly onAdd: (kind: NoteKind, body: string) => void;
	readonly onCopy: () => void;
	readonly onClose: () => void;
}) {
	const input = useRef<HTMLTextAreaElement | null>(null);
	const writing = draft !== undefined;
	useLayoutEffect(() => {
		if (writing) input.current?.focus({ preventScroll: true });
	}, [writing]);
	const add = () => {
		if (draft !== undefined && draft.trim() !== "") onAdd("comment", draft.trim());
	};
	if (!writing) {
		// A press must not take the selection away from the text.
		const choice = (kind: NoteKind | "copy", label: string, title: string, act: () => void) => (
			<button
				type="button"
				className={c(`hci-pop-btn hci-kind-${kind}`)}
				title={title}
				onMouseDown={(event) => event.preventDefault()}
				onClick={act}
			>
				{label}
			</button>
		);
		return (
			<AtPoint point={point} name="menu">
				<div className={c("hci-pop-menu")} role="toolbar" aria-label="Annotate selection">
					{choice("good", "Approve", "Looks good", () => onAdd("good", ""))}
					{choice("comment", "Comment", "Write a comment on this", () => onDraft(""))}
					{choice("delete", "Reject", "Remove this", () => onAdd("delete", ""))}
					{choice("copy", "Copy", "Copy the selected text", onCopy)}
				</div>
			</AtPoint>
		);
	}
	return (
		<AtPoint point={point} name="comment">
			<div className={c("hci-pop-comment")}>
				<div className={c("hci-pop-quote")}>{quote}</div>
				<textarea
					ref={input}
					className={c("hci-textarea")}
					rows={3}
					value={draft}
					aria-label="Comment"
					placeholder="What should change?"
					onChange={(event) => onDraft(event.target.value)}
					onKeyDown={(event) => {
						if (event.nativeEvent.isComposing || event.key !== "Enter" || !(event.metaKey || event.ctrlKey))
							return;
						event.preventDefault();
						event.stopPropagation();
						add();
					}}
				/>
				<div className={c("hci-pop-actions")}>
					<span className={c("hci-muted")}>⌘/Ctrl + Enter</span>
					<button type="button" className={c("hci-btn hci-btn-small hci-btn-quiet")} onClick={onClose}>
						Cancel
					</button>
					<button
						type="button"
						className={c("hci-btn hci-btn-small hci-btn-primary")}
						disabled={draft.trim() === ""}
						onClick={add}
					>
						Add comment
					</button>
				</div>
			</div>
		</AtPoint>
	);
}

/** A note at its passage: what was said, and Remove. */
export function NoteCard({
	point,
	kind,
	label,
	body,
	onRemove,
}: {
	readonly point: Point;
	readonly kind: NoteKind;
	readonly label: string;
	readonly body: string;
	readonly onRemove: () => void;
}) {
	return (
		<AtPoint point={point} name="note">
			<div className={c(`hci-pop-note hci-kind-${kind}`)}>
				<span className={c("hci-pop-kind")}>{label}</span>
				{body.trim() !== "" && <div className={c("hci-pop-body")}>{body}</div>}
				<button type="button" className={c("hci-btn hci-btn-small hci-btn-quiet")} onClick={onRemove}>
					Remove
				</button>
			</div>
		</AtPoint>
	);
}

/** Says for a moment, where the reader is, that a note was added: the list of them may be far below. */
export function AddedNotice({ point, text, onDone }: { point: Point; text: string; onDone: () => void }) {
	useEffect(() => {
		const timer = setTimeout(onDone, 1600);
		return () => clearTimeout(timer);
	}, [onDone]);
	return (
		<AtPoint point={point} name="added">
			<output className={c("hci-pop-added")}>{text}</output>
		</AtPoint>
	);
}
