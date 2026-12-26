import type { Pull } from "./contract.ts";

type Phase = "queue" | "work" | "qa" | "release" | "done" | "other";

// Gradual's Jira statuses in the usual forward direction, based on SC issue histories.
// Review, Dev QA, and merge can loop in Jira; the board keeps them in a stable order.
const WORKFLOW = [
	["Product Icebox", "queue"],
	["Pending Triage", "queue"],
	["Backlog", "queue"],
	["Product", "queue"],
	["Draft", "queue"],
	["Specification", "queue"],
	["Design", "queue"],
	["Pending Eng Review", "queue"],
	["To Do", "queue"],
	["Development", "work"],
	["In Progress", "work"],
	["Pending Code Review", "work"],
	["Test Case Design", "qa"],
	["Dev QA", "qa"],
	["QA Follow-up", "qa"],
	["Dev Verified", "qa"],
	["Pending Code Merge", "work"],
	["Merge Follow-up", "work"],
	["Code Merged", "release"],
	["Staging Deployed", "release"],
	["Staging QA", "qa"],
	["Pending UAT QA", "qa"],
	["Pending Prod Deployment", "release"],
	["Pending Prod Verification", "release"],
	["Done", "done"],
	["Closed", "done"],
	["Rejected", "other"],
] as const satisfies readonly (readonly [string, Phase])[];
const stages = new Map<string, { title: string; order: number; phase: Phase }>(
	WORKFLOW.map(([title, phase], order) => [title.toLowerCase(), { title, order, phase }]),
);

export interface Lane {
	id: string;
	title: string;
	phase: Phase;
	pulls: Pull[];
}

/** Only populated columns. Keep the original recency order of cards within a Jira status. */
export function jiraLanes(pulls: readonly Pull[], jiraLoading = false): Lane[] {
	const lanes = new Map<string, Lane & { order: number }>();
	for (const pr of pulls) {
		const status = pr.jira?.status?.trim();
		const missing = pr.jira?.missing === true;
		const waiting =
			jiraLoading &&
			!status &&
			!missing &&
			(pr.jira || (pr.detailsPending && pr.repo.toLowerCase().startsWith("gradual-inc/")));
		const id = status
			? `status:${status.toLowerCase()}`
			: missing
				? "missing"
				: waiting
					? "loading"
					: pr.jira
						? "unavailable"
						: "unlinked";
		let lane = lanes.get(id);
		if (!lane) {
			const stage = status && stages.get(status.toLowerCase());
			lane = {
				id,
				title: stage
					? stage.title
					: status ||
						(missing
							? "Jira ticket not found"
							: waiting
								? "Loading Jira statuses"
								: pr.jira
									? "Jira status unavailable"
									: "No linked Jira ticket"),
				phase: stage ? stage.phase : "other",
				order: stage ? stage.order : WORKFLOW.length + (status ? 0 : waiting ? 1 : missing ? 3 : pr.jira ? 2 : 4),
				pulls: [],
			};
			lanes.set(id, lane);
		}
		lane.pulls.push(pr);
	}
	return [...lanes.values()].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
}
