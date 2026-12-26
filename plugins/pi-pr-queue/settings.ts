import { arr, map, nullable, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";

const Phase = oneOf("queue", "work", "qa", "release", "done", "other");
export type Phase = Static<typeof Phase>;
const Stage = obj({ status: str(), phase: Phase });
const Reviewer = obj({ name: str(), login: str() });

/** `ian.prqueue.json` as written. */
export const SettingsInput = obj({
	org: opt(str()),
	jiraUrl: opt(str()),
	workflow: opt(arr(Stage)),
	riskReviewers: opt(map(Reviewer)),
});

export const Settings = obj({
	org: nullable(str()),
	jiraUrl: nullable(str()),
	workflow: arr(Stage),
	riskReviewers: map(Reviewer),
});
export type Settings = Static<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = {
	org: null,
	jiraUrl: null,
	workflow: [
		{ status: "Backlog", phase: "queue" },
		{ status: "To Do", phase: "queue" },
		{ status: "In Progress", phase: "work" },
		{ status: "In Review", phase: "work" },
		{ status: "Done", phase: "done" },
	],
	riskReviewers: {},
};

const loginPattern = /^[a-z\d-]+$/i;

function jiraOrigin(value: string): string | null {
	try {
		const url = new URL(value);
		return url.protocol === "https:" && url.pathname === "/" && !url.username && !url.search && !url.hash
			? url.origin
			: null;
	} catch {
		return null;
	}
}

/** Invalid entries are left out and reported without their values. */
export function parseSettings(input: Static<typeof SettingsInput>): {
	settings: Settings;
	problems: { at: string; text: string }[];
} {
	const problems: { at: string; text: string }[] = [];
	const org = input.org !== undefined && loginPattern.test(input.org) ? input.org : null;
	if (input.org !== undefined && !org) problems.push({ at: "/org", text: "not a GitHub organization name" });
	const jiraUrl = input.jiraUrl === undefined ? null : jiraOrigin(input.jiraUrl);
	if (input.jiraUrl !== undefined && !jiraUrl)
		problems.push({ at: "/jiraUrl", text: "not an https address without a path" });
	const riskReviewers: Settings["riskReviewers"] = {};
	for (const [level, reviewer] of Object.entries(input.riskReviewers ?? {})) {
		if (/^L[1-5]$/.test(level) && loginPattern.test(reviewer.login)) riskReviewers[level] = reviewer;
		else problems.push({ at: "/riskReviewers", text: "a reviewer needs a level from L1 to L5 and a GitHub login" });
	}
	return {
		settings: { org, jiraUrl, workflow: input.workflow ?? DEFAULT_SETTINGS.workflow, riskReviewers },
		problems,
	};
}

export function inOrg(repo: string, { org }: Settings): boolean {
	return org !== null && repo.toLowerCase().startsWith(`${org.toLowerCase()}/`);
}

export function usesJira(repo: string, settings: Settings): boolean {
	return settings.jiraUrl !== null && inOrg(repo, settings);
}
