import type { Pull, Queue } from "../contract.ts";
import type { Settings } from "../settings.ts";

export const settings: Settings = {
	org: "Acme-Co",
	jiraUrl: "https://acme-co.atlassian.net",
	workflow: [
		{ status: "Backlog", phase: "queue" },
		{ status: "To Do", phase: "queue" },
		{ status: "In Progress", phase: "work" },
		{ status: "In Review", phase: "work" },
		{ status: "Testing", phase: "qa" },
		{ status: "Ready to Merge", phase: "work" },
		{ status: "Released", phase: "release" },
		{ status: "Done", phase: "done" },
	],
	riskReviewers: {
		L4: { name: "Alex", login: "alex-example" },
		L5: { name: "Sam", login: "sam-example" },
	},
};

export const pr: Pull = {
	id: "acme-co/web-app#101",
	number: 101,
	repo: "Acme-Co/web-app",
	title: "ABC-421: Dashboard updates",
	draft: false,
	bucket: "mine",
	ci: "pass",
	review: "approved",
	approvals: 1,
	request: null,
	copilot: false,
	ticket: "ABC-421",
	jira: { key: "ABC-421", status: "Testing" },
};
export const other: Pull = {
	...pr,
	id: "acme-co/web-app#202",
	number: 202,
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
