import type { Pull, Queue } from "../contract.ts";

export const pr: Pull = {
	id: "gradual-inc/gradual-platform#5007",
	number: 5007,
	repo: "Gradual-Inc/gradual-platform",
	title: "SC-15491: Dashboard updates",
	draft: false,
	bucket: "mine",
	ci: "pass",
	review: "approved",
	approvals: 1,
	request: null,
	copilot: false,
	ticket: "SC-15491",
	jira: { key: "SC-15491", status: "Dev QA" },
};
export const other: Pull = {
	...pr,
	id: "gradual-inc/gradual-platform#6000",
	number: 6000,
	title: "Requested review",
	bucket: "review",
	author: "review-author",
	request: "Direct request",
	review: "commented",
	approvals: 0,
	jira: null,
};
export const queue: Queue = {
	pulls: [pr, other],
	login: "ian",
	updated: Date.now() as Queue["updated"],
	jiraUnavailable: false,
};
