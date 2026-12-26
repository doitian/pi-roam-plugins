import assert from "node:assert/strict";
import { it } from "node:test";
import type { Queue } from "../contract.ts";
import { agentsFor, focusHerdr, readHerdr, type Terminal } from "../herdr.ts";
import { type Command, type Details, readGitHub, readJira, ticketKey, toPull } from "../sources.ts";
import { other, pr } from "./fixture.ts";

const details: Details = {
	number: 5007,
	title: "SC-15491: Dashboard updates",
	state: "OPEN",
	isDraft: false,
	updatedAt: "2026-12-26T00:00:00Z",
	headRefName: "SC-15491-dashboard-updates",
	body: "",
	author: { login: "someone" },
	reviewDecision: null,
	reviewRequests: { nodes: [{ requestedReviewer: { login: "ian" } }] },
	latestOpinionatedReviews: { nodes: [] },
	reviews: { nodes: [] },
	commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
};
const ref = { id: pr.id, repo: pr.repo, number: pr.number, requested: true, mine: false };
const submitted = { state: "COMMENTED", submittedAt: "2026-12-25T00:00:00Z" };

it("includes direct requests or prior reviews in every Gradual-Inc repo, but not team-only requests", () => {
	for (const repo of [ref.repo, "GRADUAL-inc/infra"]) {
		const target = { ...ref, repo };
		const team = {
			...details,
			reviewRequests: { nodes: [{ requestedReviewer: { slug: "admin", organization: { login: "Gradual-Inc" } } }] },
		};
		const reviewed = { reviews: { nodes: [{ ...submitted, state: "APPROVED" }] } };
		assert.equal(toPull(details, target, "ian")?.request, "Direct request");
		assert.equal(toPull(details, target, "ian")?.author, "someone");
		assert.equal(toPull(team, target, "ian"), null);
		assert.equal(toPull({ ...team, ...reviewed }, target, "ian")?.request, "Previously reviewed");
		const unrequested = { ...details, ...reviewed, reviewRequests: { nodes: [] } };
		assert.equal(toPull(unrequested, { ...target, requested: false }, "ian")?.review, "approved");
		assert.equal(
			toPull({ ...details, reviewRequests: { nodes: [] } }, { ...target, mine: true }, "ian")?.bucket,
			"mine",
		);
	}
});

it("uses an active team request elsewhere, but not when already approved unless requested directly", () => {
	const outside = { ...ref, repo: "another-org/infra" };
	const team = {
		...details,
		reviewRequests: { nodes: [{ requestedReviewer: { slug: "admin", organization: { login: "Gradual-Inc" } } }] },
	};
	assert.equal(toPull(team, outside, "ian")?.request, "Gradual-Inc/admin");
	assert.equal(toPull(team, { ...outside, requested: false }, "ian"), null);
	const reviewed = { reviews: { nodes: [{ ...submitted, state: "APPROVED" }] } };
	assert.equal(toPull({ ...team, ...reviewed }, outside, "ian"), null);
	assert.equal(toPull({ ...details, ...reviewed }, outside, "ian")?.review, "approved");
});

it("does not turn a dismissed review into an approval", () => {
	const row = toPull(
		{
			...details,
			reviews: { nodes: [{ ...submitted, state: "APPROVED" }, { ...submitted, state: "DISMISSED" }, submitted] },
		},
		ref,
		"ian",
	);
	assert.equal(row?.review, "dismissed");
	assert.equal(row?.ci, "pass");
});

it("reports required reviewers' formal decisions separately from overall approval", () => {
	const pull = toPull(
		{
			...details,
			latestOpinionatedReviews: { nodes: [{ state: "APPROVED" }] },
			hao: { nodes: [{ state: "DISMISSED" }] },
			allen: { nodes: [{ state: "CHANGES_REQUESTED" }] },
		},
		{ ...ref, mine: true },
		"ian",
	);
	assert.equal(pull?.review, "approved");
	assert.deepEqual(pull?.gateReviews, { hao: "dismissed", allen: "changes" });
	const gates = toPull({ ...details, hao: { nodes: [] }, allen: { nodes: [{ state: "APPROVED" }] } }, ref, "ian");
	assert.deepEqual(gates?.gateReviews, { hao: "not-approved", allen: "approved" });
});

it("chooses ticket refs from title or branch over body links, and skips ambiguous body links", () => {
	const one = "https://gradual-inc.atlassian.net/browse/SC-1";
	const two = "https://gradual-inc.atlassian.net/browse/SC-2";
	assert.equal(ticketKey({ ...details, body: one }), "SC-15491");
	assert.equal(ticketKey({ title: "Fix", headRefName: "fix/sc-123-improve", body: one }), "SC-123");
	assert.equal(ticketKey({ title: "Fix", headRefName: "fix", body: `${one} ${one}` }), "SC-1");
	assert.equal(ticketKey({ title: "Fix", headRefName: "fix", body: `${one} ${two}` }), null);
});

it("publishes My PRs before GraphQL details and never reads reviews or Jira on that first path", async () => {
	const gate = Promise.withResolvers<void>();
	const preview = Promise.withResolvers<Queue>();
	const searches: string[] = [];
	const command: Command = async <T>(name: Parameters<Command>[0], args: string[]) => {
		assert.equal(name, "gh");
		const input = args.join(" ");
		if (input.includes("search/issues")) {
			searches.push(input);
			const items = [
				{
					repository_url: `https://api.github.com/repos/${ref.repo}`,
					number: 5007,
					title: details.title,
					updated_at: details.updatedAt,
				},
			];
			return [{ total_count: items.length, incomplete_results: false, items }] as T;
		}
		const viewer = { login: "ian" };
		if (!input.includes("query($login")) return { data: { viewer } } as T;
		await gate.promise;
		return { data: { viewer, r0: { pullRequest: details } } } as T;
	};
	const final = readGitHub("mine", preview.resolve, command);
	try {
		const early = await preview.promise;
		assert.equal(early.pulls[0]?.title, details.title);
		assert.equal(early.pulls[0]?.detailsPending, true);
		assert.equal(searches.length, 1);
		assert.match(searches[0] ?? "", /author:ian/);
	} finally {
		gate.resolve();
	}
	const queue = await final;
	assert.equal(queue.pulls[0]?.ci, "pass");
	assert.equal(queue.pulls[0]?.detailsPending, undefined);
});

it("negative-caches only omitted keys in a successful complete Jira response", async () => {
	const keys = ["SC-1", "SC-2"];
	const jira =
		(isLast: boolean): Command =>
		async <T>() =>
			({
				successful: true,
				data: { isLast, issues: [{ key: "SC-1", status: { name: "Dev QA" } }] },
			}) as T;
	assert.deepEqual(await readJira(keys, jira(true)), {
		results: [
			{ key: "SC-1", status: "Dev QA" },
			{ key: "SC-2", status: null },
		],
		unavailable: false,
	});
	assert.deepEqual(await readJira(keys, jira(false)), {
		results: [{ key: "SC-1", status: "Dev QA" }],
		unavailable: true,
	});
	assert.deepEqual(
		await readJira(keys, async () => {
			throw new Error("unavailable");
		}),
		{ results: [], unavailable: true },
	);
});

it("queries Gradual direct requests and prior reviews separately from other orgs", async () => {
	const qualifiers: string[] = [];
	const command: Command = async <T>(_name: Parameters<Command>[0], args: string[]) => {
		const q = args.find((arg) => arg.startsWith("q="));
		if (!q) return { data: { viewer: { login: "ian" } } } as T;
		qualifiers.push(q);
		return [{ total_count: 0, incomplete_results: false, items: [] }] as T;
	};
	await readGitHub("review", undefined, command);
	assert.equal(qualifiers.length, 3);
	assert.ok(qualifiers.some((q) => q.includes(" org:Gradual-Inc user-review-requested:ian")));
	assert.ok(qualifiers.some((q) => q.includes(" org:Gradual-Inc reviewed-by:ian")));
	assert.ok(qualifiers.some((q) => q.includes(" -org:Gradual-Inc review-requested:ian")));
});

const terminals: Terminal[] = [
	{ address: "t1", agent: "claude-code", state: "live", status: "done", cwd: "/tree/sc-15491-update" },
	{
		address: "mac/t2",
		agent: "omp",
		state: "live",
		status: "working",
		cwd: "/tree/SC-15491_update/src",
		name: "reviewer",
	},
	{ address: "t3", agent: "pi", state: "finished", status: "done", cwd: "/tree/sc-15491-update" },
	{ address: "t4", agent: "pi", state: "live", status: "working", cwd: "/tree/sc-154910-update" },
	{ address: "t5", agent: "npm", state: "live", cwd: "/tree/sc-15491-update" },
	{ address: "t6", agent: "pi", state: "live", status: "working", cwd: "/tree/not-a-ticket", name: "sc-15491" },
];

it("uses exact ticket tokens for My PRs, independently of review matching", async () => {
	assert.deepEqual(
		agentsFor("SC-15491", terminals).map(({ terminal }) => terminal),
		["mac/t2", "t1"],
	);
	const command: Command = async <T>() => ({ terminals }) as T;
	const result = await readHerdr([pr, other], command);
	assert.deepEqual(
		result.rows.map(({ id }) => id),
		[pr.id, other.id],
	);
	assert.deepEqual(result.rows[1]?.agents, []);
});

it("revalidates the ticket match, selects the requested terminal, then raises Herdr", async () => {
	const commands: string[][] = [];
	const command: Command = async <T>(name: Parameters<Command>[0], args: string[]) => {
		commands.push([name, ...args]);
		return (name === "hc" ? { terminals } : {}) as T;
	};
	const raise = async () => {
		commands.push(["raise"]);
	};
	assert.match((await focusHerdr(pr, "t4", command, raise)) ?? "", /no longer/);
	assert.deepEqual(commands, [["hc", "ls"]]);
	assert.equal(await focusHerdr(pr, "mac/t2", command, raise), null);
	assert.deepEqual(commands.slice(1), [
		["hc", "ls"],
		["herdr-app", "do", "agent.focus", "--terminal", "mac/t2"],
		["raise"],
	]);
});

it("does not raise after a failed focus, and reports a partial success if raising fails", async () => {
	const refuses: Command = async <T>(name: Parameters<Command>[0]) =>
		(name === "hc" ? { terminals } : { error: "absent" }) as T;
	const accepts: Command = async <T>(name: Parameters<Command>[0]) => (name === "hc" ? { terminals } : {}) as T;
	let raises = 0;
	const raise = async () => {
		raises++;
		throw new Error("desktop session unavailable");
	};
	assert.match((await focusHerdr(pr, "t1", refuses, raise)) ?? "", /Could not focus/);
	assert.equal(raises, 0);
	assert.match(
		(await focusHerdr(pr, "t1", accepts, raise)) ?? "",
		/focused in Herdr.*could not be brought to the front/,
	);
	assert.equal(raises, 1);
});

it("matches a guided review by its exact name, current linked worktree and GitHub origin", async () => {
	const guided = "guided-review-pr-6000";
	const reviewTerm = {
		address: "t7",
		cwd: "/launch-dir",
		agent: "pi",
		name: guided,
		state: "live",
		status: "working",
	};
	const reviewTerminals = [
		reviewTerm,
		{ ...reviewTerm, address: "vps/t8" },
		{ ...reviewTerm, address: "t9" },
		{ ...reviewTerm, address: "t10", name: `${guided}-backup` },
	];
	const calls: string[][] = [];
	const command: Command = async <T>(name: Parameters<Command>[0], args: string[]) => {
		calls.push([name, ...args]);
		if (name === "herdr-app") return {} as T;
		if (args[0] === "ls") return { terminals: reviewTerminals } as T;
		if (args[0] === "get") {
			const item = reviewTerminals.find((term) => term.address === args[1]);
			return { ...item, foreground: { cwd: `/tree/${item?.address.replace("/", "-")}` } } as T;
		}
		const cwd = args[args.indexOf("--cwd") + 1];
		const common = `${cwd}/.git`;
		const checks = args.includes("rev-parse")
			? `true\n${cwd === "/tree/t9" ? common : `${common}/worktrees/${guided}`}\n${common}`
			: cwd === "/tree/vps-t8"
				? "https://github.com/another-org/gradual-platform.git"
				: "git@github.com:Gradual-Inc/gradual-platform.git";
		return { code: 0, stdout: Buffer.from(checks).toString("base64") } as T;
	};
	const sameNumber = { ...other, id: "another-org/gradual-platform#6000", repo: "another-org/gradual-platform" };
	const boards = await readHerdr([other, sameNumber], command);
	assert.deepEqual(
		boards.rows.map((row) => row.agents.map((agent) => agent.terminal)),
		[["t7"], ["vps/t8"]],
	);
	assert.equal(
		calls.filter((args) => args[1] === "get").length,
		3,
		"don't recheck shared candidates or prefix matches",
	);
	assert.ok(calls.some((args) => args.includes("/tree/vps-t8") && args.includes("--on") && args.includes("vps")));
	assert.ok(calls.every((args) => !args.includes("/launch-dir")));
	const quiet = async () => {};
	assert.match((await focusHerdr(other, "vps/t8", command, quiet)) ?? "", /no longer on this PR/);
	assert.equal(
		calls.some(([name]) => name === "herdr-app"),
		false,
	);
	assert.equal(await focusHerdr(other, "t7", command, quiet), null);
	assert.deepEqual(calls.at(-1), ["herdr-app", "do", "agent.focus", "--terminal", "t7"]);
});
