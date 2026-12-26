import assert from "node:assert/strict";
import { it } from "node:test";
import { jiraLanes } from "../workflow.ts";
import { other, pr } from "./fixture.ts";

const card = (id: string, status: string | null) => ({ ...pr, id, jira: { key: "SC-1", status } });

it("puts Jira workflow stages in forward order rather than alphabetically, preserving card order", () => {
	const columns = jiraLanes([
		card("prod", "Pending Prod Verification"),
		card("qa1", "Dev QA"),
		card("merge", "Pending Code Merge"),
		card("review", "Pending Code Review"),
		card("qa2", "dev qa "),
		card("todo", "To Do"),
		card("triage", "Pending Triage"),
	]);
	assert.deepEqual(
		columns.map(({ title }) => title),
		["Pending Triage", "To Do", "Pending Code Review", "Dev QA", "Pending Code Merge", "Pending Prod Verification"],
	);
	assert.deepEqual(
		columns.find(({ title }) => title === "Dev QA")?.pulls.map(({ id }) => id),
		["qa1", "qa2"],
	);
});

it("keeps unexpected statuses, unavailable statuses and unlinked PRs in separate columns at the end", () => {
	assert.deepEqual(
		jiraLanes([other, card("none", null), card("x", "A custom step"), card("done", "Done")]).map(
			({ title }) => title,
		),
		["Done", "A custom step", "Jira status unavailable", "No linked Jira ticket"],
	);
	assert.deepEqual(jiraLanes([]), []);
});

it("renders cached hits and misses as settled lanes while Jira refreshes", () => {
	const miss = { ...pr, id: "miss", jira: { key: "SC-12", status: null, missing: true } };
	assert.deepEqual(
		jiraLanes([card("hit", "Dev QA"), miss, card("unknown", null)], true).map(({ title }) => title),
		["Dev QA", "Loading Jira statuses", "Jira ticket not found"],
	);
});
