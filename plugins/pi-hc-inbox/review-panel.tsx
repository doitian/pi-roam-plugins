// The review side of one message: a file/folder/document rendered as Markdown (with Mermaid diagrams via Pi's
// Markdown engines), a git diff, and annotations/feedback that go back to the sender as a reply (approving with notes
// finishes the message; sending annotations leaves it pending, as the TUI does).

import { useAction, useCommand } from "@earendil-works/pi-roam/v1/web";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	type MouseEvent as ReactMouseEvent,
	useCallback,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
} from "react";
import { AddedNotice, AnnotatePopup, NoteCard, type Point } from "./annotate-popup.tsx";
import { copyText } from "./clipboard.ts";
import { OpenReview } from "./commands.ts";
import { useNoteHighlights } from "./highlights.ts";
import { locateInSource, locateRendered, wordsSelected } from "./locate.ts";
import { InboxMarkdown } from "./markdown.tsx";
import { restoreSemicolons } from "./markdown-source.ts";
import {
	annotationsFeedback,
	approvalMessage,
	inDocumentOrder,
	type Note,
	type NoteKind,
	newNoteId,
} from "./review-format.ts";
import { useTouchSelection } from "./touch-selection.ts";
import type { Message, ReviewView } from "./types.ts";
import { type Unsent, useUnsent } from "./unsent.ts";
import { c, type InboxHeld } from "./web-shared.ts";

type RootMode = "file" | "folder" | "document" | "diff";

/** Text selected to annotate, at `point`, `shown` as the page has it; `draft` once a comment on it is being written. */
type Selection = Pick<Note, "quote" | "lines" | "start" | "words"> & { shown: string; point: Point; draft?: string };

const KIND_LABELS: Record<NoteKind, string> = { good: "Approve", comment: "Comment", delete: "Reject" };

function formatBytes(size: number | undefined): string {
	if (size === undefined) return "";
	if (size < 1024) return `${size} B`;
	if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
	return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function joinPath(root: string, rel: string): string {
	if (rel === "") return root;
	if (root.endsWith("/")) return `${root}${rel}`;
	return `${root}/${rel}`;
}

function documentName(message: Message): string {
	const line = message.title
		.split(/[\n\r]/)
		.map((part) => part.trim())
		.find((part) => part !== "");
	if (line === undefined || line === "") return `message ${message.id}`;
	return line.length > 90 ? `${line.slice(0, 89)}…` : line;
}

function annotationName(view: ReviewView | undefined, rootMode: RootMode, message: Message): string {
	if (view === undefined) return documentName(message);
	if (view.kind === "file") return rootMode === "folder" ? view.rel || view.name : view.name;
	if (view.kind === "dir") return view.rel || view.root.split("/").filter(Boolean).pop() || "folder";
	if (view.kind === "document") return documentName(message);
	return "diff";
}

function contextLine(view: ReviewView | undefined, rootMode: RootMode): string {
	if (view === undefined) return "";
	if (view.kind === "file") {
		if (rootMode === "folder") return `Folder: ${view.root}`;
		return `File: ${joinPath(view.root, view.rel)}`;
	}
	if (view.kind === "dir") return `Folder: ${view.root}`;
	return "";
}

export function ReviewPanel({
	message,
	held,
	unsent,
	onChanged,
}: {
	readonly message: Message;
	readonly held: InboxHeld;
	readonly unsent: Unsent;
	readonly onChanged: (message: Message | undefined, notice: string | undefined) => void;
}) {
	const read = held.can.read;
	const write = held.can.write;
	const loadAction = useAction(held);
	const pathAction = useAction(held);
	const sendAction = useAction(held);

	const hasReview = message.review != null;
	const [opened, setOpened] = useState<boolean>(hasReview);
	const [view, setView] = useState<ReviewView | undefined>();
	const [rootMode, setRootMode] = useState<RootMode>(
		hasReview ? (message.review?.kind === "diff" ? "diff" : "file") : "document",
	);
	const [loading, setLoading] = useState(false);
	const [viewError, setViewError] = useState<string | undefined>();
	const [loadedVersion, setLoadedVersion] = useState<number | undefined>();
	const [sourceView, setSourceView] = useState(false);
	const [notes, setNotes] = useState<Note[]>([]);
	const [general, setGeneral] = useState("");
	const [selection, setSelection] = useState<Selection | undefined>();
	const [added, setAdded] = useState<{ id: string; text: string; point: Point } | undefined>();
	const [card, setCard] = useState<{ id: string; point: Point } | undefined>();
	const contentRef = useRef<HTMLDivElement | null>(null);
	const popupRef = useRef<HTMLDivElement | null>(null);
	const clearAdded = useCallback(() => setAdded(undefined), []);

	const text = view?.kind === "file" || view?.kind === "document" ? view.text : undefined;
	const rendered = view?.kind === "document" || (view?.kind === "file" && view.markdown && !sourceView);
	const shownFile = annotationName(view, rootMode, message);
	const shownNotes = useMemo(() => notes.filter((note) => note.file === shownFile), [notes, shownFile]);
	const noteAt = useNoteHighlights(contentRef, shownNotes, text, rendered);
	const cardNote = card === undefined ? undefined : notes.find((note) => note.id === card.id);

	const loadReview = useEffectEvent(async () => {
		if (read === undefined) return;
		const id = message.id;
		const version = message.version;
		setLoading(true);
		setViewError(undefined);
		const result = await loadAction.overlap((ctx) => read.review({ id }, ctx));
		setLoading(false);
		if (result.kind === "done") {
			const next = result.value as ReviewView;
			setView(next);
			setLoadedVersion(version);
			if (next.kind === "dir") setRootMode("folder");
			else if (next.kind === "file") setRootMode("file");
			else if (next.kind === "diff") setRootMode("diff");
			else setRootMode("document");
		} else if (result.kind === "failed") {
			setViewError(result.error);
		}
	});

	// A different message starts clean; a message with a review request opens its review at once.
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the message id changes
	useEffect(() => {
		setView(undefined);
		setViewError(undefined);
		setLoadedVersion(undefined);
		setSourceView(false);
		setNotes([]);
		setGeneral("");
		setSelection(undefined);
		setAdded(undefined);
		setCard(undefined);
		setOpened(message.review != null);
		if (message.review != null) void loadReview();
	}, [message.id]);

	useEffect(() => {
		if (message.review != null && !opened) {
			setOpened(true);
			void loadReview();
		}
	}, [message.review, opened]);

	// The choices go away on a scroll, a press elsewhere or Escape; a comment with words in it only by its own buttons.
	const popupOpen = selection !== undefined || card !== undefined;
	const choosing = popupOpen && selection?.draft === undefined;
	const hasDraft = (selection?.draft ?? "").trim() !== "";
	// One made by touch stays while its text is selected: a finger down is also how one scrolls.
	const docked = selection?.point === "foot";
	useEffect(() => {
		if (!popupOpen || hasDraft) return;
		const hide = () => {
			setSelection(undefined);
			setCard(undefined);
		};
		const press = (event: Event) => {
			if (!(event.target instanceof Node && popupRef.current?.contains(event.target))) hide();
		};
		const key = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing) return;
			event.preventDefault();
			event.stopPropagation();
			hide();
		};
		window.addEventListener("keydown", key, true);
		if (docked) return () => window.removeEventListener("keydown", key, true);
		window.addEventListener("mousedown", press, true);
		window.addEventListener("pointerdown", press, true);
		if (choosing) window.addEventListener("scroll", hide, true);
		return () => {
			window.removeEventListener("mousedown", press, true);
			window.removeEventListener("pointerdown", press, true);
			window.removeEventListener("keydown", key, true);
			window.removeEventListener("scroll", hide, true);
		};
	}, [popupOpen, choosing, hasDraft, docked]);

	const openRelative = async (rel: string) => {
		if (read === undefined) return;
		setViewError(undefined);
		setSelection(undefined);
		const result = await pathAction.overlap((ctx) => read.readPath({ id: message.id, path: rel }, ctx));
		if (result.kind === "done") {
			setView(result.value as ReviewView);
			setSourceView(false);
		} else if (result.kind === "failed") {
			setViewError(result.error);
		}
	};

	const goUp = () => {
		if (view === undefined || (view.kind !== "file" && view.kind !== "dir")) return;
		const rel = view.kind === "file" ? view.rel : view.rel;
		const slash = rel.lastIndexOf("/");
		const parent = slash < 0 ? "" : rel.slice(0, slash);
		void openRelative(parent);
	};

	const canAnnotate = message.status !== "done" && write !== undefined;

	/** Offers to annotate what is selected in the document, at `point` or, for the keyboard, under the selection. */
	const captureSelection = (point?: Point) => {
		if (hasDraft) return;
		setSelection(undefined);
		const content = contentRef.current;
		const selected = window.getSelection();
		if (!canAnnotate || content === null || selected === null) return;
		if (selected.isCollapsed) {
			// A click on an annotated passage shows its note.
			if (point === undefined || point === "foot") return;
			const note = noteAt(point.x, point.y);
			if (note !== undefined) setCard({ id: note.id, point });
			return;
		}
		if (selected.rangeCount === 0 || view === undefined || (view.kind !== "file" && view.kind !== "document")) return;
		const range = selected.getRangeAt(0);
		if (!content.contains(range.startContainer) || !content.contains(range.endContainer)) return;
		const picked = selected.toString();
		const quote = restoreSemicolons(picked.trim());
		if (quote === "") return;
		const before = document.createRange();
		before.setStart(content, 0);
		before.setEnd(range.startContainer, range.startOffset);
		const shownBefore = before.toString();
		const located = rendered
			? locateRendered(view.text, quote, shownBefore)
			: locateInSource(view.text, picked.trim(), shownBefore.length + picked.length - picked.trimStart().length);
		const rect = point === undefined ? range.getBoundingClientRect() : undefined;
		setAdded(undefined);
		setSelection({
			shown: quote,
			quote: located?.quote ?? quote,
			lines: located?.lines,
			start: located?.start,
			words: located === undefined && rendered ? wordsSelected(quote, shownBefore) : undefined,
			point: point ?? { x: rect?.left ?? 0, y: rect?.bottom ?? 0 },
		});
	};

	const writing = selection?.draft !== undefined;
	const touched = useTouchSelection(
		popupRef,
		() => {
			if (!writing) captureSelection("foot");
		},
		() => {
			if (docked && !writing) setSelection(undefined);
		},
	);
	/** A tap on an annotated passage shows its note; the mouse has its own way (`startSelecting`). */
	const tapped = (event: ReactMouseEvent) => {
		if (!touched.current || !canAnnotate || window.getSelection()?.isCollapsed === false) return;
		if (event.target instanceof Element && event.target.closest("a, button") !== null) return;
		const note = noteAt(event.clientX, event.clientY);
		if (note !== undefined) setCard({ id: note.id, point: "foot" });
	};

	/** Follows a selection from its press to its release, which may be outside the document. */
	const startSelecting = (event: ReactMouseEvent) => {
		// A link or a button keeps its own click.
		if (event.button !== 0 || touched.current) return;
		const pressed = event.target instanceof Element ? event.target.closest("a, button") : null;
		const released = (up: MouseEvent) => {
			// A press on the old selection clears it only after the release.
			setTimeout(() => {
				if (pressed !== null && window.getSelection()?.isCollapsed !== false) return;
				captureSelection({ x: up.clientX, y: up.clientY });
			}, 0);
		};
		window.addEventListener("mouseup", released, { once: true });
	};

	const captureKeys = (event: ReactKeyboardEvent) => {
		if (event.shiftKey || event.key === "Shift") captureSelection();
	};

	const addNote = (kind: NoteKind, body: string) => {
		if (selection === undefined) return;
		const { quote, lines, start, words, point } = selection;
		const note: Note = {
			id: newNoteId(),
			kind,
			quote,
			body,
			file: shownFile,
			lines,
			start,
			words,
		};
		setNotes((before) => inDocumentOrder([...before, note]));
		setAdded({ id: note.id, text: `${KIND_LABELS[kind]} added · ${notes.length + 1} in total`, point });
		setSelection(undefined);
		window.getSelection()?.removeAllRanges();
	};

	/** Copies what is selected as the page shows it; it stays selected, as after the browser's own Copy. */
	const copySelected = async () => {
		if (selection === undefined) return;
		const { shown, point } = selection;
		const copied = await copyText(shown);
		setSelection(undefined);
		setAdded({ id: newNoteId(), text: copied ? "Copied" : "Couldn't copy: use the browser's own Copy", point });
	};

	const updateNote = (id: string, patch: Partial<Note>) => {
		setNotes((before) => before.map((note) => (note.id === id ? { ...note, ...patch } : note)));
	};

	const removeNote = (id: string) => {
		setNotes((before) => before.filter((note) => note.id !== id));
	};

	useUnsent(unsent, "review", notes.length > 0 || general.trim() !== "" || hasDraft);
	const sectionRef = useRef<HTMLElement | null>(null);
	const openReview = () => {
		setOpened(true);
		void loadReview();
	};
	useCommand(OpenReview, () => {
		if (!opened) openReview();
		sectionRef.current?.scrollIntoView({ block: "start" });
	});

	const stale = loadedVersion !== undefined && loadedVersion !== message.version;
	const commentIncomplete = notes.some((note) => note.kind === "comment" && note.body.trim() === "");
	const hasNotes = notes.length > 0 || general.trim() !== "";
	const canDecide =
		message.status !== "done" && write !== undefined && loadedVersion !== undefined && !stale && !sendAction.pending;
	const canApprove = canDecide && !commentIncomplete;
	const canSend = canDecide && hasNotes && !commentIncomplete;

	const send = async (finish: boolean) => {
		if (write === undefined || loadedVersion === undefined) return;
		if (
			finish &&
			message.questions.length > 0 &&
			!window.confirm("This message has unanswered questions. Approve and finish anyway?")
		) {
			return;
		}
		const version = loadedVersion;
		const defaultName = annotationName(view, rootMode, message);
		const rawFeedback = annotationsFeedback(notes, general, defaultName);
		if (finish && rawFeedback.trim() === "") {
			const result = await sendAction.run((ctx) => write.done({ id: message.id, if_version: version }, ctx));
			if (result.kind === "done") {
				const updated = result.value as Message;
				setLoadedVersion(updated.version);
				setNotes([]);
				setGeneral("");
				onChanged(updated, "Marked done");
			}
			return;
		}
		if (rawFeedback.trim() === "") return;

		let text: string;
		let notice: string;
		if (finish) {
			if (rootMode === "diff") {
				text = `# Code Review — Approved with Notes\n\n${rawFeedback}`;
				notice = "Approved with notes; marked done";
			} else {
				text = approvalMessage(contextLine(view, rootMode), rawFeedback);
				notice = "Approved with notes; marked done";
			}
		} else if (rootMode === "diff") {
			const scope = view?.kind === "diff" ? view.scope : "Changes";
			text = `# Code Review Feedback\n\n**Diff:** ${scope}\n\n${rawFeedback}`;
			notice = "Feedback sent; still pending";
		} else {
			text = rawFeedback;
			notice = "Annotations sent; still pending";
		}

		const result = await sendAction.run((ctx) =>
			write.reply({ id: message.id, text, if_version: version, finish }, ctx),
		);
		if (result.kind === "done") {
			const updated = result.value as Message;
			setLoadedVersion(updated.version);
			setNotes([]);
			setGeneral("");
			onChanged(updated, notice);
		}
	};

	const renderFile = (file: Extract<ReviewView, { kind: "file" }>) => (
		<div className={c("hci-review-body")}>
			<div className={c("hci-path-row")}>
				<span className={c("hci-path")}>{joinPath(file.root, file.rel)}</span>
				<span className={c("hci-muted")}>{formatBytes(file.size)}</span>
				{file.truncated && <span className={c("hci-badge hci-badge-warn")}>truncated</span>}
				{file.markdown && (
					<button
						type="button"
						className={c("hci-btn hci-btn-small")}
						onClick={() => setSourceView((before) => !before)}
					>
						{sourceView ? "Rendered" : "Source"}
					</button>
				)}
				{file.rel !== "" && rootMode === "folder" && (
					<button type="button" className={c("hci-btn hci-btn-small")} onClick={goUp}>
						↑ Up
					</button>
				)}
			</div>
			{file.binary ? (
				<div className={c("hci-muted")}>Binary file ({formatBytes(file.size)}).</div>
			) : file.markdown && !sourceView ? (
				// biome-ignore lint/a11y/noStaticElementInteractions: selecting text creates annotations
				<div
					className={c("hci-md hci-selectable")}
					ref={contentRef}
					onMouseDown={startSelecting}
					onClick={tapped}
					onKeyUp={captureKeys}
				>
					<InboxMarkdown text={file.text} />
				</div>
			) : (
				// biome-ignore lint/a11y/noStaticElementInteractions: selecting text creates annotations
				<div
					className={c("hci-code-wrap hci-selectable")}
					ref={contentRef}
					onMouseDown={startSelecting}
					onClick={tapped}
					onKeyUp={captureKeys}
				>
					<pre className={c("hci-code")}>{file.text}</pre>
				</div>
			)}
		</div>
	);

	const renderDir = (dir: Extract<ReviewView, { kind: "dir" }>) => (
		<div className={c("hci-review-body")}>
			<div className={c("hci-path-row")}>
				<span className={c("hci-path")}>{joinPath(dir.root, dir.rel)}</span>
				{dir.rel !== "" && (
					<button type="button" className={c("hci-btn hci-btn-small")} onClick={goUp}>
						↑ Up
					</button>
				)}
			</div>
			{dir.entries.length === 0 ? (
				<div className={c("hci-muted")}>This folder is empty.</div>
			) : (
				<div className={c("hci-files")}>
					{dir.entries.map((entry) => (
						<button
							type="button"
							key={entry.name}
							className={c("hci-file-row")}
							onClick={() => void openRelative(dir.rel === "" ? entry.name : `${dir.rel}/${entry.name}`)}
						>
							<span>
								<span className={c("hci-file-icon")}>{entry.dir ? "▸" : "·"}</span> {entry.name}
								{entry.dir ? "/" : ""}
							</span>
							<span className={c("hci-muted")}>{entry.dir ? "" : formatBytes(entry.size)}</span>
						</button>
					))}
				</div>
			)}
		</div>
	);

	const renderDiff = (diff: Extract<ReviewView, { kind: "diff" }>) => {
		const seen = new Map<string, number>();
		const lines = diff.diff.split("\n").map((line) => {
			const count = (seen.get(line) ?? 0) + 1;
			seen.set(line, count);
			return { line, key: `${count}:${line}` };
		});
		return (
			<div className={c("hci-review-body")}>
				<div className={c("hci-path-row")}>
					<span className={c("hci-path")}>{diff.repo}</span>
					<span className={c("hci-badge")}>{diff.scope}</span>
					{diff.truncated && <span className={c("hci-badge hci-badge-warn")}>truncated</span>}
				</div>
				{diff.empty ? (
					<div className={c("hci-muted")}>No changes to review.</div>
				) : (
					<div className={c("hci-diff-wrap")}>
						<pre className={c("hci-diff")}>
							{lines.map(({ line, key }) => {
								let kind = "hci-diff-plain";
								if (
									line.startsWith("diff --git") ||
									line.startsWith("index ") ||
									line.startsWith("--- ") ||
									line.startsWith("+++ ")
								) {
									kind = "hci-diff-meta";
								} else if (line.startsWith("@@")) {
									kind = "hci-diff-hunk";
								} else if (line.startsWith("+")) {
									kind = "hci-diff-add";
								} else if (line.startsWith("-")) {
									kind = "hci-diff-del";
								}
								return (
									<div key={key} className={c("hci-diff-line", kind)}>
										{line === "" ? " " : line}
									</div>
								);
							})}
						</pre>
					</div>
				)}
			</div>
		);
	};

	return (
		<section className={c("hci-card hci-review")} ref={sectionRef}>
			<div className={c("hci-card-head")}>
				<div className={c("hci-card-title")}>
					Review
					{message.review?.kind === "diff" && <span className={c("hci-muted")}> · diff</span>}
					{message.review?.kind === "file" && <span className={c("hci-muted")}> · file</span>}
				</div>
				<div className={c("hci-row-actions")}>
					{opened && view !== undefined && (
						<button
							type="button"
							className={c("hci-btn hci-btn-small")}
							onClick={() => void loadReview()}
							disabled={loading}
						>
							{loading ? "Loading…" : "Reload"}
						</button>
					)}
					{!opened && (
						<button type="button" className={c("hci-btn hci-btn-small")} onClick={openReview}>
							Open review
						</button>
					)}
				</div>
			</div>
			{opened && (
				<>
					{stale && message.status !== "done" && loadedVersion !== undefined && (
						<div className={c("hci-warn")}>
							This message changed since the review loaded (v{loadedVersion}, now v{message.version}).{" "}
							<button type="button" className={c("hci-link-btn")} onClick={() => void loadReview()}>
								Reload review
							</button>
						</div>
					)}
					{viewError !== undefined && <div className={c("hci-error")}>{viewError}</div>}
					{loading && view === undefined && <div className={c("hci-muted")}>Loading review…</div>}
					{view?.kind === "file" && renderFile(view)}
					{view?.kind === "dir" && renderDir(view)}
					{view?.kind === "diff" && renderDiff(view)}
					{view?.kind === "document" && (
						<div className={c("hci-review-body")}>
							{/* biome-ignore lint/a11y/noStaticElementInteractions: selecting text creates annotations */}
							<div
								className={c("hci-md hci-selectable")}
								ref={contentRef}
								onMouseDown={startSelecting}
								onClick={tapped}
								onKeyUp={captureKeys}
							>
								<InboxMarkdown text={view.text} />
							</div>
						</div>
					)}
					{view !== undefined && message.status !== "done" && write !== undefined && (
						<div className={c("hci-decision")}>
							{view.kind === "diff" ? (
								<label className={c("hci-field")}>
									<span className={c("hci-field-label")}>Review feedback</span>
									<textarea
										className={c("hci-textarea")}
										rows={4}
										value={general}
										onChange={(event) => setGeneral(event.target.value)}
										placeholder="What should change? Required to request changes; optional with an approval."
									/>
								</label>
							) : (
								<>
									{notes.length > 0 && (
										<div className={c("hci-notes")}>
											<div className={c("hci-section-label")}>Annotations ({notes.length})</div>
											{notes.map((note, index) => (
												<div className={c(`hci-note hci-kind-${note.kind}`)} key={note.id}>
													<div className={c("hci-note-head")}>
														<span className={c("hci-note-num")}>
															#{index + 1}
															{note.file != null && note.file !== "" && (
																<span className={c("hci-muted")}> · {note.file}</span>
															)}
															{note.lines !== undefined && (
																<span className={c("hci-muted")}>
																	{" "}
																	·{" "}
																	{note.lines[0] === note.lines[1]
																		? `line ${note.lines[0]}`
																		: `lines ${note.lines[0]}–${note.lines[1]}`}
																</span>
															)}
														</span>
														<select
															className={c("hci-select hci-select-small")}
															value={note.kind}
															onChange={(event) =>
																updateNote(note.id, { kind: event.target.value as NoteKind })
															}
														>
															<option value="good">{KIND_LABELS.good}</option>
															<option value="comment">{KIND_LABELS.comment}</option>
															<option value="delete">{KIND_LABELS.delete}</option>
														</select>
														<button
															type="button"
															className={c("hci-btn hci-btn-small hci-btn-quiet")}
															onClick={() => removeNote(note.id)}
														>
															Remove
														</button>
													</div>
													<blockquote className={c("hci-quote")}>{note.quote}</blockquote>
													<textarea
														className={c("hci-textarea")}
														rows={2}
														value={note.body}
														onChange={(event) => updateNote(note.id, { body: event.target.value })}
														placeholder={
															note.kind === "delete"
																? "I don't want this. (optional: say why)"
																: note.kind === "good"
																	? "Optional note…"
																	: "What should change?"
														}
													/>
												</div>
											))}
										</div>
									)}
									<label className={c("hci-field")}>
										<span className={c("hci-field-label")}>General notes (optional)</span>
										<textarea
											className={c("hci-textarea")}
											rows={3}
											value={general}
											onChange={(event) => setGeneral(event.target.value)}
											placeholder="Anything that isn't tied to a selection. Select text above to annotate it."
										/>
									</label>
								</>
							)}
							{commentIncomplete && (
								<div className={c("hci-warn")}>Write a note for every comment annotation.</div>
							)}
							<div className={c("hci-decision-actions")}>
								<button
									type="button"
									className={c("hci-btn hci-btn-primary")}
									disabled={!canApprove}
									onClick={() => void send(true)}
								>
									{sendAction.pending ? "Sending…" : hasNotes ? "Approve with notes" : "Approve"}
								</button>
								<button
									type="button"
									className={c("hci-btn")}
									disabled={!canSend}
									onClick={() => void send(false)}
								>
									{rootMode === "diff" ? "Request changes" : "Send annotations"}
								</button>
								{notes.length > 0 && (
									<button type="button" className={c("hci-btn hci-btn-quiet")} onClick={() => setNotes([])}>
										Discard annotations
									</button>
								)}
							</div>
							{sendAction.error !== undefined && <div className={c("hci-error")}>{sendAction.error}</div>}
						</div>
					)}
					{message.status === "done" && <div className={c("hci-muted hci-pad")}>This message is done.</div>}
				</>
			)}
			<div ref={popupRef} className={c("hci-pop-host")}>
				{selection !== undefined && (
					<AnnotatePopup
						point={selection.point}
						quote={selection.quote}
						draft={selection.draft}
						onDraft={(draft) => setSelection({ ...selection, draft })}
						onAdd={addNote}
						onCopy={() => void copySelected()}
						onClose={() => setSelection(undefined)}
					/>
				)}
				{card !== undefined && cardNote !== undefined && (
					<NoteCard
						point={card.point}
						kind={cardNote.kind}
						label={KIND_LABELS[cardNote.kind]}
						body={cardNote.body}
						onRemove={() => {
							removeNote(cardNote.id);
							setCard(undefined);
						}}
					/>
				)}
				{added !== undefined && (
					<AddedNotice key={added.id} point={added.point} text={added.text} onDone={clearAdded} />
				)}
			</div>
		</section>
	);
}
