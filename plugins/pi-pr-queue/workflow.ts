import type { Pull } from "./contract.ts";
import { type Phase, type Settings, usesJira } from "./settings.ts";

export interface Lane {
	id: string;
	title: string;
	phase: Phase;
	pulls: Pull[];
}

/** Only populated columns. Keep the original recency order of cards within a Jira status. */
export function jiraLanes(pulls: readonly Pull[], settings: Settings, jiraLoading = false): Lane[] {
	const { workflow } = settings;
	const stages = new Map(
		workflow.map(({ status, phase }, order) => [status.toLowerCase(), { title: status, order, phase }]),
	);
	const lanes = new Map<string, Lane & { order: number }>();
	for (const pr of pulls) {
		const status = pr.jira?.status?.trim();
		const missing = pr.jira?.missing === true;
		const waiting =
			jiraLoading && !status && !missing && (pr.jira || (pr.detailsPending && usesJira(pr.repo, settings)));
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
				order: stage ? stage.order : workflow.length + (status ? 0 : waiting ? 1 : missing ? 3 : pr.jira ? 2 : 4),
				pulls: [],
			};
			lanes.set(id, lane);
		}
		lane.pulls.push(pr);
	}
	return [...lanes.values()].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
}
