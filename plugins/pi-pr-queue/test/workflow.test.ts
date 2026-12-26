import assert from "node:assert/strict";
import { it } from "node:test";
import { jiraLanes } from "../workflow.ts";
import { other, pr, settings } from "./fixture.ts";

const card = (id: string, status: string | null) => ({ ...pr, id, jira: { key: "ABC-1", status } });

it("puts Jira workflow stages in forward order rather than alphabetically, preserving card order", () => {
	const columns = jiraLanes(
		[
			card("prod", "Released"),
			card("qa1", "Testing"),
			card("merge", "Ready to Merge"),
			card("review", "In Review"),
			card("qa2", "testing "),
			card("todo", "To Do"),
			card("triage", "Backlog"),
		],
		settings,
	);
	assert.deepEqual(
		columns.map(({ title }) => title),
		["Backlog", "To Do", "In Review", "Testing", "Ready to Merge", "Released"],
	);
	assert.deepEqual(
		columns.find(({ title }) => title === "Testing")?.pulls.map(({ id }) => id),
		["qa1", "qa2"],
	);
});

it("keeps unexpected statuses, unavailable statuses and unlinked PRs in separate columns at the end", () => {
	assert.deepEqual(
		jiraLanes([other, card("none", null), card("x", "A custom step"), card("done", "Done")], settings).map(
			({ title }) => title,
		),
		["Done", "A custom step", "Jira status unavailable", "No linked Jira ticket"],
	);
	assert.deepEqual(jiraLanes([], settings), []);
});

it("renders cached hits and misses as settled lanes while Jira refreshes", () => {
	const miss = { ...pr, id: "miss", jira: { key: "ABC-12", status: null, missing: true } };
	assert.deepEqual(
		jiraLanes([card("hit", "Testing"), miss, card("unknown", null)], settings, true).map(({ title }) => title),
		["Testing", "Loading Jira statuses", "Jira ticket not found"],
	);
});
