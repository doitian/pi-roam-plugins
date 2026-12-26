import assert from "node:assert/strict";
import { it } from "node:test";
import { DEFAULT_SETTINGS, inOrg, parseSettings, usesJira } from "../settings.ts";

it("works without a settings file", () => {
	assert.deepEqual(parseSettings({}), { settings: DEFAULT_SETTINGS, problems: [] });
	assert.equal(inOrg("acme-co/web-app", DEFAULT_SETTINGS), false);
	assert.equal(usesJira("acme-co/web-app", DEFAULT_SETTINGS), false);
});

it("leaves out invalid entries and reports them without their values", () => {
	const { settings, problems } = parseSettings({
		org: "acme co",
		jiraUrl: "http://jira.example.com",
		riskReviewers: { L4: { name: "Alex", login: "alex-example" }, L9: { name: "Sam", login: "sam-example" } },
	});
	assert.equal(settings.org, null);
	assert.equal(settings.jiraUrl, null);
	assert.deepEqual(Object.keys(settings.riskReviewers), ["L4"]);
	assert.deepEqual(
		problems.map(({ at }) => at),
		["/org", "/jiraUrl", "/riskReviewers"],
	);
	assert.doesNotMatch(JSON.stringify(problems), /acme|example|Sam/);
});

it("matches the organization by its whole name, in any case", () => {
	const { settings } = parseSettings({ org: "Acme-Co", jiraUrl: "https://acme-co.atlassian.net/" });
	assert.equal(settings.jiraUrl, "https://acme-co.atlassian.net");
	assert.equal(usesJira("ACME-co/infra", settings), true);
	assert.equal(inOrg("acme-company/infra", settings), false);
});
