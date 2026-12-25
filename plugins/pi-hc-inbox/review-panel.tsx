// The review side of one message: a file/folder/document rendered as Markdown (with Mermaid diagrams via Pi's
// Markdown engines), a git diff, and annotations/feedback that go back to the sender as a reply (approving with notes
// finishes the message; sending annotations leaves it pending, as the TUI does).

import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { InboxMarkdown } from "./markdown.tsx";
import { restoreSemicolons } from "./markdown-source.ts";
import {
	annotationsFeedback,
	approvalMessage,
	findLines,
	type Note,
	type NoteKind,
	newNoteId,
} from "./review-format.ts";
import type { Message, ReviewView } from "./types.ts";
import { c, type InboxHeld } from "./web-shared.ts";

type RootMode = "file" | "folder" | "document" | "diff";

type Selection = { quote: string; x: number; y: number; source: string };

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
	onChanged,
}: {
	readonly message: Message;
	readonly held: InboxHeld;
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
	const [focusNote, setFocusNote] = useState<string | undefined>();
	const contentRef = useRef<HTMLDivElement | null>(null);
	const noteRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());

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
		setFocusNote(undefined);
		setOpened(message.review != null);
		if (message.review != null) void loadReview();
	}, [message.id]);

	useEffect(() => {
		if (message.review != null && !opened) {
			setOpened(true);
			void loadReview();
		}
	}, [message.review, opened]);

	useEffect(() => {
		if (focusNote === undefined) return;
		const element = noteRefs.current.get(focusNote);
		if (element !== undefined) {
			element.focus();
			noteRefs.current.delete(focusNote);
		}
		setFocusNote(undefined);
	}, [focusNote]);

	const selectionOpen = selection !== undefined;
	useEffect(() => {
		if (!selectionOpen) return;
		const hide = () => setSelection(undefined);
		window.addEventListener("scroll", hide, true);
		window.addEventListener("resize", hide);
		return () => {
			window.removeEventListener("scroll", hide, true);
			window.removeEventListener("resize", hide);
		};
	}, [selectionOpen]);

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

	const captureSelection = () => {
		const el = contentRef.current;
		const sel = window.getSelection();
		if (el === null || sel === null || sel.isCollapsed || sel.rangeCount === 0) {
			setSelection(undefined);
			return;
		}
		const anchor = sel.anchorNode;
		const focus = sel.focusNode;
		if (anchor === null || focus === null || !el.contains(anchor) || !el.contains(focus)) {
			setSelection(undefined);
			return;
		}
		const quote = restoreSemicolons(sel.toString()).replace(/^\s+|\s+$/g, "");
		if (quote === "") {
			setSelection(undefined);
			return;
		}
		const rect = sel.getRangeAt(0).getBoundingClientRect();
		const source = view !== undefined && (view.kind === "file" || view.kind === "document") ? view.text : "";
		setSelection({ quote, x: rect.left + rect.width / 2, y: rect.top, source });
	};

	const addNoteFromSelection = () => {
		if (selection === undefined) return;
		const current = view;
		const file = annotationName(current, rootMode, message);
		const note: Note = {
			id: newNoteId(),
			kind: "comment",
			quote: selection.quote,
			body: "",
			file,
			lines: findLines(selection.source, selection.quote),
		};
		setNotes((before) => [...before, note]);
		setFocusNote(note.id);
		setSelection(undefined);
		window.getSelection()?.removeAllRanges();
	};

	const updateNote = (id: string, patch: Partial<Note>) => {
		setNotes((before) => before.map((note) => (note.id === id ? { ...note, ...patch } : note)));
	};

	const removeNote = (id: string) => {
		setNotes((before) => before.filter((note) => note.id !== id));
	};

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
					onMouseDown={() => setSelection(undefined)}
					onMouseUp={captureSelection}
					onKeyUp={captureSelection}
				>
					<InboxMarkdown text={file.text} />
				</div>
			) : (
				// biome-ignore lint/a11y/noStaticElementInteractions: selecting text creates annotations
				<div
					className={c("hci-code-wrap hci-selectable")}
					ref={contentRef}
					onMouseDown={() => setSelection(undefined)}
					onMouseUp={captureSelection}
					onKeyUp={captureSelection}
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
		<section className={c("hci-card hci-review")}>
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
						<button
							type="button"
							className={c("hci-btn hci-btn-small")}
							onClick={() => {
								setOpened(true);
								void loadReview();
							}}
						>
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
								onMouseDown={() => setSelection(undefined)}
								onMouseUp={captureSelection}
								onKeyUp={captureSelection}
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
												<div className={c("hci-note")} key={note.id}>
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
															<option value="comment">Comment</option>
															<option value="delete">Remove</option>
															<option value="good">Looks good</option>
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
														ref={(element) => {
															if (element === null) noteRefs.current.delete(note.id);
															else noteRefs.current.set(note.id, element);
														}}
														className={c("hci-textarea")}
														rows={2}
														value={note.body}
														onChange={(event) => updateNote(note.id, { body: event.target.value })}
														placeholder={
															note.kind === "delete"
																? "Why remove it? (optional)"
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
			{selection !== undefined && (
				<button
					type="button"
					className={c("hci-float-btn")}
					onMouseDown={(event) => event.preventDefault()}
					onClick={addNoteFromSelection}
				>
					＋ Annotate
				</button>
			)}
		</section>
	);
}
