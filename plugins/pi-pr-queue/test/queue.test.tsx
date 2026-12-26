import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor, within } from "@testing-library/dom";
import { type Bucket, EMPTY_TAB, type Herdr, ReviewQueue, type TabFeed } from "../contract.ts";
import { QueueSidebarScreen } from "../screen.tsx";
import { other, pr, queue, settings } from "./fixture.ts";

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(ctx);
	page = undefined;
});

it("shows two Kanban tabs with ordered Jira columns, linked PRs, Herdr actions, and Ignore/Restore", async () => {
	const todo = {
		...pr,
		id: "acme-co/web-app#102",
		number: 102,
		title: "Another PR",
		jira: { key: "ABC-12", status: "To Do" },
	};
	const ignores = standInValue<{ login: string; ids: string[] }[]>([]);
	const tabs = { mine: standInValue<TabFeed>(EMPTY_TAB), review: standInValue<TabFeed>(EMPTY_TAB) };
	const loads: { bucket: Bucket; force: boolean }[] = [];
	const jiraRelease = Promise.withResolvers<void>();
	const focused: { login: string; id: string; terminal: string }[] = [];
	const herdr: Herdr = {
		available: true,
		rows: [{ id: pr.id, agents: [{ terminal: "t1", program: "claude-code", name: null, status: "working" }] }],
	};
	page = await pageStandIns(
		{
			as: { person: ids.person("ian"), name: "Ian", owner: true },
			tree: { workspace: ids.workspace("pi"), kind: ids.kind("pi.things.pi"), name: "Pi" },
			serve: [
				{
					serve: (host) =>
						host.serve(
							ReviewQueue,
							(_params, _principal, _admitted, self) => ({
								mine: tabs.mine.watch(self),
								review: tabs.review.watch(self),
								ignored: ignores.watch(self),
								settings: constant(settings),
								load: async (args) => {
									loads.push(args);
									if (args.bucket === "review") {
										tabs.review.set({
											...EMPTY_TAB,
											queue: {
												...queue,
												pulls: [
													{
														...other,
														risk: { level: "L5" },
														gateReviews: { L4: "not-approved", L5: "changes" },
													},
												],
											},
											herdr: {
												available: true,
												rows: [
													{
														id: other.id,
														agents: [
															{
																terminal: "t2",
																program: "pi",
																name: "guided-review-pr-202",
																status: "working",
															},
														],
													},
												],
											},
										});
									} else {
										const early = { ...pr, detailsPending: true, jira: { key: "ABC-421", status: null } };
										tabs.mine.set({
											...EMPTY_TAB,
											queue: { ...queue, pulls: [early] },
											githubLoading: true,
											jiraLoading: true,
											herdrLoading: true,
										});
										await jiraRelease.promise;
										tabs.mine.set({
											...EMPTY_TAB,
											queue: {
												...queue,
												pulls: [
													{
														...pr,
														risk: { level: "L4", commentId: "123" },
														gateReviews: { L4: "approved", L5: "not-approved" },
													},
													todo,
												],
											},
											herdr,
										});
									}
									return null;
								},
								setIgnored: async ({ id, ignored: hide }) => {
									const ids = new Set(ignores.value[0]?.ids);
									if (hide) ids.add(id);
									else ids.delete(id);
									ignores.set([{ login: queue.login, ids: [...ids] }]);
									return null;
								},
								focusAgent: async (input) => {
									focused.push(input);
									return null;
								},
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
			builtIns: ["things"],
		},
		ctx,
	);
	page.render(<QueueSidebarScreen />);
	const { screen, user } = page;
	assert.equal(
		(await screen.findByRole("link", { name: pr.title })).getAttribute("href"),
		`https://github.com/${pr.repo}/pull/${pr.number}`,
	);
	assert.equal(
		screen.getByRole("link", { name: "ABC-421" }).getAttribute("href"),
		"https://acme-co.atlassian.net/browse/ABC-421",
	);
	const board = () => within(screen.getByRole("region", { name: "Jira workflow board" }));
	try {
		assert.equal(screen.getByRole("tab", { name: "My PRs" }).getAttribute("aria-selected"), "true");
		assert.ok(board().getByRole("heading", { name: "Loading Jira statuses" }));
		assert.ok(screen.getByText("Finding Herdr agents…"));
		assert.equal(screen.queryByRole("link", { name: other.title }), null);
		assert.deepEqual(loads, [{ bucket: "mine", force: false }]);
		await user.click(screen.getByRole("tab", { name: "Pending reviews" }));
		assert.equal(screen.getByRole("tab", { name: "Pending reviews" }).getAttribute("aria-selected"), "true");
		assert.ok(await screen.findByRole("link", { name: other.title }));
		assert.ok(board().getByText("@review-author"));
		assert.ok(board().getByText("Risk L5"));
		assert.ok(board().getByText("Sam: Changes requested"));
		const filter = screen.getByRole("searchbox", { name: "Filter pull requests" });
		await user.type(filter, "@review-author");
		assert.ok(screen.getByRole("link", { name: other.title }));
		await user.clear(filter);
		assert.ok(board().getByRole("heading", { name: "No linked Jira ticket" }));
		const agents = within(board().getByRole("list", { name: "Herdr agents on PR #202" }));
		await user.click(agents.getByRole("button", { name: /guided-review-pr-202/ }));
		await waitFor(() => assert.deepEqual(focused, [{ login: "ian", id: other.id, terminal: "t2" }]));
		assert.equal(screen.queryByRole("link", { name: pr.title }), null);
		assert.deepEqual(loads, [
			{ bucket: "mine", force: false },
			{ bucket: "review", force: false },
		]);
	} finally {
		jiraRelease.resolve();
	}
	await user.click(screen.getByRole("tab", { name: "My PRs" }));
	await screen.findByRole("heading", { name: "Testing" });
	assert.equal(
		board().getByRole("link", { name: "Risk L4" }).getAttribute("href"),
		`https://github.com/${pr.repo}/pull/${pr.number}#issuecomment-123`,
	);
	assert.ok(board().getByText("Alex: Approved"));
	assert.deepEqual(
		board()
			.getAllByRole("heading")
			.map((node) => node.textContent?.replace(/\d+$/, "")),
		["To Do", "Testing"],
	);
	await user.click(screen.getByRole("button", { name: /claude-code.*t1.*working/i }));
	await waitFor(() =>
		assert.deepEqual(focused, [
			{ login: "ian", id: other.id, terminal: "t2" },
			{ login: "ian", id: pr.id, terminal: "t1" },
		]),
	);
	await user.click(screen.getByRole("button", { name: /ignore.*#101/i }));
	await waitFor(() => assert.equal(screen.queryByRole("link", { name: pr.title }), null));
	await user.click(screen.getByRole("button", { name: /ignored 1/i }));
	await user.click(await screen.findByRole("button", { name: /restore.*#101/i }));
	await waitFor(() => assert.ok(screen.getByText("No open PRs are ignored in this tab.")));
	await user.click(screen.getByRole("button", { name: "Refresh" }));
	await waitFor(() =>
		assert.deepEqual(loads, [
			{ bucket: "mine", force: false },
			{ bucket: "review", force: false },
			{ bucket: "mine", force: true },
		]),
	);
});
