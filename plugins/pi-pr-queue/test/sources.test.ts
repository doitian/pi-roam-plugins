import assert from "node:assert/strict";
import { it } from "node:test";
import type { Queue } from "../contract.ts";
import { agentsFor, focusHerdr, readHerdr, type Terminal } from "../herdr.ts";
import { type Command, type Details, readGitHub, readJira, ticketKey, toPull } from "../sources.ts";
import { other, pr, settings } from "./fixture.ts";

const details: Details = {
	number: 101,
	title: "ABC-421: Dashboard updates",
	state: "OPEN",
	isDraft: false,
	updatedAt: "2026-12-26T00:00:00Z",
	headRefName: "ABC-421-dashboard-updates",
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

it("includes direct requests or unapproved prior reviews in every Acme-Co repo, but not team-only requests or already approved PRs", () => {
	for (const repo of [ref.repo, "ACME-co/infra"]) {
		const target = { ...ref, repo };
		const team = {
			...details,
			reviewRequests: { nodes: [{ requestedReviewer: { slug: "reviewers", organization: { login: "Acme-Co" } } }] },
		};
		const commented = { reviews: { nodes: [submitted] } };
		const approved = { reviews: { nodes: [{ ...submitted, state: "APPROVED" }] } };
		assert.equal(toPull(details, target, "ian", settings)?.request, "Direct request");
		assert.equal(toPull(details, target, "ian", settings)?.author, "someone");
		assert.equal(toPull(team, target, "ian", settings), null);
		assert.equal(toPull({ ...team, ...commented }, target, "ian", settings)?.request, "Previously reviewed");
		assert.equal(toPull({ ...team, ...approved }, target, "ian", settings), null);
		const unrequested = { ...details, ...approved, reviewRequests: { nodes: [] } };
		assert.equal(toPull(unrequested, { ...target, requested: false }, "ian", settings), null);
		assert.equal(toPull({ ...details, ...approved }, target, "ian", settings)?.request, "Re-requested directly");
		assert.equal(
			toPull({ ...details, reviewRequests: { nodes: [] } }, { ...target, mine: true }, "ian", settings)?.bucket,
			"mine",
		);
	}
});

it("uses an active team request elsewhere, but not when already approved unless requested directly", () => {
	const outside = { ...ref, repo: "another-org/infra" };
	const team = {
		...details,
		reviewRequests: { nodes: [{ requestedReviewer: { slug: "reviewers", organization: { login: "Acme-Co" } } }] },
	};
	assert.equal(toPull(team, outside, "ian", settings)?.request, "Acme-Co/reviewers");
	assert.equal(toPull(team, { ...outside, requested: false }, "ian", settings), null);
	const reviewed = { reviews: { nodes: [{ ...submitted, state: "APPROVED" }] } };
	assert.equal(toPull({ ...team, ...reviewed }, outside, "ian", settings), null);
	assert.equal(toPull({ ...details, ...reviewed }, outside, "ian", settings)?.review, "approved");
});

it("does not turn a dismissed review into an approval", () => {
	const row = toPull(
		{
			...details,
			reviews: { nodes: [{ ...submitted, state: "APPROVED" }, { ...submitted, state: "DISMISSED" }, submitted] },
		},
		ref,
		"ian",
		settings,
	);
	assert.equal(row?.review, "dismissed");
	assert.equal(row?.ci, "pass");
});

it("reports required reviewers' formal decisions and level: risk labels separately from overall approval", () => {
	const pull = toPull(
		{
			...details,
			labels: { nodes: [{ name: "bug" }, { name: "level:L4" }] },
			latestOpinionatedReviews: { nodes: [{ state: "APPROVED" }] },
			gate_L4: { nodes: [{ state: "DISMISSED" }] },
			gate_L5: { nodes: [{ state: "CHANGES_REQUESTED" }] },
		},
		{ ...ref, mine: true },
		"ian",
		settings,
	);
	assert.equal(pull?.review, "approved");
	assert.deepEqual(pull?.risk, { level: "L4" });
	assert.deepEqual(pull?.gateReviews, { L4: "dismissed", L5: "changes" });
	const gates = toPull(
		{ ...details, gate_L4: { nodes: [] }, gate_L5: { nodes: [{ state: "APPROVED" }] } },
		ref,
		"ian",
		settings,
	);
	assert.deepEqual(gates?.gateReviews, { L4: "not-approved", L5: "approved" });
	assert.equal(gates?.risk, undefined);
});

it("chooses ticket refs from title or branch over body links, and skips ambiguous body links", () => {
	const one = "https://acme-co.atlassian.net/browse/ABC-1";
	const two = "https://acme-co.atlassian.net/browse/ABC-2";
	assert.equal(ticketKey({ ...details, body: one }, settings), "ABC-421");
	assert.equal(ticketKey({ title: "Fix", headRefName: "fix/abc-123-improve", body: one }, settings), "ABC-123");
	assert.equal(ticketKey({ title: "Fix", headRefName: "fix", body: `${one} ${one}` }, settings), "ABC-1");
	assert.equal(ticketKey({ title: "Fix", headRefName: "fix", body: `${one} ${two}` }, settings), null);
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
					number: 101,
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
	const final = readGitHub("mine", preview.resolve, command, undefined, settings);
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
	const keys = ["ABC-1", "ABC-2"];
	const jira =
		(isLast: boolean): Command =>
		async <T>() =>
			({
				successful: true,
				data: { isLast, issues: [{ key: "ABC-1", status: { name: "Testing" } }] },
			}) as T;
	assert.deepEqual(await readJira(keys, jira(true)), {
		results: [
			{ key: "ABC-1", status: "Testing" },
			{ key: "ABC-2", status: null },
		],
		unavailable: false,
	});
	assert.deepEqual(await readJira(keys, jira(false)), {
		results: [{ key: "ABC-1", status: "Testing" }],
		unavailable: true,
	});
	assert.deepEqual(
		await readJira(keys, async () => {
			throw new Error("unavailable");
		}),
		{ results: [], unavailable: true },
	);
});

it("queries the organization's direct requests and prior reviews separately from other orgs", async () => {
	const qualifiers: string[] = [];
	const command: Command = async <T>(_name: Parameters<Command>[0], args: string[]) => {
		const q = args.find((arg) => arg.startsWith("q="));
		if (!q) return { data: { viewer: { login: "ian" } } } as T;
		qualifiers.push(q);
		return [{ total_count: 0, incomplete_results: false, items: [] }] as T;
	};
	await readGitHub("review", undefined, command, undefined, settings);
	assert.equal(qualifiers.length, 3);
	assert.ok(qualifiers.some((q) => q.includes(" org:Acme-Co user-review-requested:ian")));
	assert.ok(qualifiers.some((q) => q.includes(" org:Acme-Co reviewed-by:ian")));
	assert.ok(qualifiers.some((q) => q.includes(" -org:Acme-Co review-requested:ian")));
	qualifiers.length = 0;
	await readGitHub("review", undefined, command);
	assert.deepEqual(qualifiers, ["q=is:pr is:open review-requested:ian -author:ian"]);
});

const terminals: Terminal[] = [
	{ address: "t1", agent: "claude-code", state: "live", status: "done", cwd: "/tree/abc-421-update" },
	{
		address: "mac/t2",
		agent: "omp",
		state: "live",
		status: "working",
		cwd: "/tree/ABC-421_update/src",
		name: "reviewer",
	},
	{ address: "t3", agent: "pi", state: "finished", status: "done", cwd: "/tree/abc-421-update" },
	{ address: "t4", agent: "pi", state: "live", status: "working", cwd: "/tree/abc-4210-update" },
	{ address: "t5", agent: "npm", state: "live", cwd: "/tree/abc-421-update" },
	{ address: "t6", agent: "pi", state: "live", status: "working", cwd: "/tree/not-a-ticket", name: "abc-421" },
];

it("uses exact ticket tokens for My PRs, independently of review matching", async () => {
	assert.deepEqual(
		agentsFor("ABC-421", terminals).map(({ terminal }) => terminal),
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
	const guided = "guided-review-pr-202";
	const reviewTerm = {
		address: "t7",
		cwd: "/launch-dir",
		agent: "pi",
		name: guided,
		state: "live",
		status: "working",
	};
	const reviewTerminals: Terminal[] = [
		reviewTerm,
		{ ...reviewTerm, address: "vps/t8" },
		{ ...reviewTerm, address: "t9" },
		{ ...reviewTerm, address: "t10", name: `${guided}-backup` },
		{ address: "t11", cwd: `/worktrees/web-app/${guided}`, agent: "pi", state: "live", status: "done" },
		{
			address: "t12",
			cwd: `/worktrees/web-app/${guided}-backup`,
			agent: "pi",
			state: "live",
			status: "done",
		},
	];
	const calls: string[][] = [];
	const command: Command = async <T>(name: Parameters<Command>[0], args: string[]) => {
		calls.push([name, ...args]);
		if (name === "herdr-app") return {} as T;
		if (args[0] === "ls") return { terminals: reviewTerminals } as T;
		if (args[0] === "get") {
			const item = reviewTerminals.find((term) => term.address === args[1]);
			const cwd = item?.address === "t11" ? item.cwd : `/tree/${item?.address.replace("/", "-")}`;
			return { ...item, name: item?.name ?? null, foreground: { cwd } } as T;
		}
		const cwd = args[args.indexOf("--cwd") + 1];
		const common = `${cwd}/.git`;
		const checks = args.includes("rev-parse")
			? `true\n${cwd === "/tree/t9" ? common : `${common}/worktrees/${guided}`}\n${common}`
			: cwd === "/tree/vps-t8"
				? "https://github.com/another-org/web-app.git"
				: "git@github.com:Acme-Co/web-app.git";
		return { code: 0, stdout: Buffer.from(checks).toString("base64") } as T;
	};
	const sameNumber = { ...other, id: "another-org/web-app#202", repo: "another-org/web-app" };
	const boards = await readHerdr([other, sameNumber], command);
	assert.deepEqual(
		boards.rows.map((row) => row.agents.map((agent) => agent.terminal)),
		[["t7", "t11"], ["vps/t8"]],
	);
	assert.equal(
		calls.filter((args) => args[1] === "get").length,
		4,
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
