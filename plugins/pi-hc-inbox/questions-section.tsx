// The questions of one message: choices, free-text "other", a note per question, saved answers from the server,
// saving partial answers and finishing (with a confirmation when some questions are left unanswered).

import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { InboxMarkdown } from "./markdown.tsx";
import type { Message, Question } from "./types.ts";
import { c, type InboxHeld } from "./web-shared.ts";

/** An answer being written: an own answer (`other`) stands instead of the choices, never beside them. */
type Draft = { selected: string[]; other: string; note: string };

function draftOf(message: Message, questionId: string): Draft {
	const answer = message.answers.find((entry) => entry.question === questionId);
	const other = answer?.other ?? "";
	return { selected: other.trim() === "" ? (answer?.selected ?? []) : [], other, note: answer?.note ?? "" };
}

function draftsFrom(message: Message): Record<string, Draft> {
	const out: Record<string, Draft> = {};
	for (const question of message.questions) out[question.id] = draftOf(message, question.id);
	return out;
}

function isAnswered(draft: Draft | undefined): boolean {
	if (draft === undefined) return false;
	return draft.selected.length > 0 || draft.other.trim() !== "";
}

type AnswerInput = { question: string; selected: string[]; other?: string; note?: string };

function completeAnswers(message: Message, draft: Record<string, Draft>): AnswerInput[] {
	const answers: AnswerInput[] = [];
	for (const question of message.questions) {
		const entry = draft[question.id];
		if (entry === undefined) continue;
		const selected = entry.selected;
		const other = entry.other.trim() === "" ? undefined : entry.other;
		if (selected.length === 0 && other === undefined) continue;
		const note = entry.note.trim() === "" ? undefined : entry.note;
		const answer: AnswerInput = { question: question.id, selected };
		if (other !== undefined) answer.other = other;
		if (note !== undefined) answer.note = note;
		answers.push(answer);
	}
	return answers;
}

export function QuestionsSection({
	message,
	held,
	onChanged,
}: {
	readonly message: Message;
	readonly held: InboxHeld;
	readonly onChanged: (message: Message | undefined, notice: string | undefined) => void;
}) {
	const write = held.can.write;
	const action = useAction(held);
	const [draft, setDraft] = useState<Record<string, Draft>>(() => draftsFrom(message));
	const [localError, setLocalError] = useState<string | undefined>();
	const dirty = useRef<Set<string>>(new Set());

	const serverKey = JSON.stringify(message.answers) + JSON.stringify(message.questions);
	// biome-ignore lint/correctness/useExhaustiveDependencies: serverKey stands for answers and questions
	useEffect(() => {
		setDraft((current) => {
			let changed = false;
			const next = { ...current };
			for (const question of message.questions) {
				if (dirty.current.has(question.id)) continue;
				const value = draftOf(message, question.id);
				const before = current[question.id];
				if (before === undefined || JSON.stringify(before) !== JSON.stringify(value)) {
					next[question.id] = value;
					changed = true;
				}
			}
			return changed ? next : current;
		});
	}, [serverKey]);

	const update = (questionId: string, patch: Partial<Draft>) => {
		dirty.current.add(questionId);
		setLocalError(undefined);
		setDraft((before) => {
			const value = before[questionId] ?? { selected: [], other: "", note: "" };
			return { ...before, [questionId]: { ...value, ...patch } };
		});
	};

	const choose = (question: Question, choice: string) => {
		const current = draft[question.id] ?? { selected: [], other: "", note: "" };
		if (question.multi) {
			const selected = current.selected.includes(choice)
				? current.selected.filter((item) => item !== choice)
				: [...current.selected, choice];
			update(question.id, { selected, other: "" });
		} else {
			update(question.id, { selected: [choice], other: "" });
		}
	};

	const writeOther = (question: Question, other: string) => {
		update(question.id, other.trim() === "" ? { other } : { other, selected: [] });
	};

	const allAnswered = message.questions.every((question) => isAnswered(draft[question.id]));
	const answers = completeAnswers(message, draft);

	const submit = async (finish: boolean) => {
		if (write === undefined) return;
		if (!finish && answers.length === 0) {
			setLocalError("Choose an answer or write something first.");
			return;
		}
		if (finish && !allAnswered && !window.confirm("Some questions are unanswered. Finish the message anyway?")) {
			return;
		}
		setLocalError(undefined);
		const result = await action.run((ctx) =>
			write.answer({ id: message.id, if_version: message.version, answers, done: finish }, ctx),
		);
		if (result.kind === "done") {
			dirty.current.clear();
			onChanged(
				result.value as Message,
				finish ? (answers.length > 0 ? "Answers sent; marked done" : "Marked done") : "Answers saved",
			);
		}
	};

	if (message.status === "done" || write === undefined) {
		const answered = message.questions.filter((question) => message.answers.some((a) => a.question === question.id));
		if (answered.length === 0 && write !== undefined) return null;
		return (
			<section className={c("hci-card")}>
				<div className={c("hci-card-title")}>{write === undefined ? "Questions" : "Answers"}</div>
				{answered.length === 0 && <div className={c("hci-muted")}>No answers yet.</div>}
				{message.questions.map((question, index) => {
					const answer = message.answers.find((entry) => entry.question === question.id);
					if (answer === undefined) return null;
					return (
						<div className={c("hci-question hci-question-readonly")} key={question.id}>
							<div className={c("hci-question-head")}>
								<span className={c("hci-q-num")}>Question {index + 1}</span>
							</div>
							<div className={c("hci-question-prompt")}>{question.prompt}</div>
							<div className={c("hci-answer-value")}>
								{answer.other ?? answer.selected.join(", ")}
								{answer.note != null && answer.note !== "" && (
									<span className={c("hci-muted")}> — {answer.note}</span>
								)}
							</div>
						</div>
					);
				})}
			</section>
		);
	}

	return (
		<section className={c("hci-card")}>
			<div className={c("hci-card-title")}>Questions</div>
			{message.questions.map((question, index) => {
				const value = draft[question.id] ?? { selected: [], other: "", note: "" };
				const saved = message.answers.some((entry) => entry.question === question.id);
				const choices = question.choices ?? [];
				return (
					<div className={c("hci-question")} key={question.id}>
						<div className={c("hci-question-head")}>
							<span className={c("hci-q-num")}>
								Question {index + 1}
								{message.questions.length > 1 ? ` of ${message.questions.length}` : ""}
							</span>
							{question.multi && <span className={c("hci-badge")}>Select all that apply</span>}
							{saved && <span className={c("hci-badge hci-badge-positive")}>answered</span>}
						</div>
						<div className={c("hci-question-prompt")}>{question.prompt}</div>
						{question.context != null && question.context.trim() !== "" && (
							<div className={c("hci-md hci-context")}>
								<InboxMarkdown text={question.context} />
							</div>
						)}
						{choices.length > 0 && (
							<div className={c("hci-choices")}>
								{choices.map((choice) => {
									const checked = value.selected.includes(choice);
									const recommended = question.recommended === choice;
									return (
										<label className={c("hci-choice", checked && "hci-choice-on")} key={choice}>
											<input
												type={question.multi ? "checkbox" : "radio"}
												name={`${message.id}-${question.id}`}
												checked={checked}
												onChange={() => choose(question, choice)}
											/>
											<span className={c("hci-choice-text")}>{choice}</span>
											{recommended && <span className={c("hci-badge hci-badge-positive")}>Recommended</span>}
										</label>
									);
								})}
							</div>
						)}
						<div className={c("hci-field-grid")}>
							<label className={c("hci-field")}>
								<span className={c("hci-field-label")}>
									{choices.length > 0 ? "Other (your own answer)" : "Your answer"}
								</span>
								<input
									className={c("hci-input")}
									value={value.other}
									onChange={(event) => writeOther(question, event.target.value)}
									placeholder={choices.length > 0 ? "Something else…" : "Write your answer…"}
								/>
							</label>
							<label className={c("hci-field")}>
								<span className={c("hci-field-label")}>Note (optional)</span>
								<input
									className={c("hci-input")}
									value={value.note}
									onChange={(event) => update(question.id, { note: event.target.value })}
									placeholder="Anything to add"
								/>
							</label>
						</div>
					</div>
				);
			})}
			<div className={c("hci-row-actions hci-pad-top")}>
				{allAnswered ? (
					<button
						type="button"
						className={c("hci-btn hci-btn-primary")}
						disabled={action.pending}
						onClick={() => void submit(true)}
					>
						{action.pending ? "Sending…" : "Send answers & finish"}
					</button>
				) : (
					<button
						type="button"
						className={c("hci-btn hci-btn-primary")}
						disabled={action.pending || answers.length === 0}
						onClick={() => void submit(false)}
					>
						{action.pending ? "Saving…" : "Save answers"}
					</button>
				)}
				{!allAnswered && (
					<button
						type="button"
						className={c("hci-btn")}
						disabled={action.pending}
						onClick={() => void submit(true)}
					>
						Finish with unanswered…
					</button>
				)}
			</div>
			{localError !== undefined && <div className={c("hci-error")}>{localError}</div>}
			{action.error !== undefined && <div className={c("hci-error")}>{action.error}</div>}
		</section>
	);
}
