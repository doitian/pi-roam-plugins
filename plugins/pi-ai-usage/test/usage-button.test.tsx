// The button and its panel over a stand-in of the server's object: an owner sees every
// provider's limits and refreshes them; another person has no button.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { componentOf } from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { waitFor } from "@testing-library/dom";
import { AiUsage } from "../contract.ts";
import { type Reading, usageOf } from "../reading.ts";
import { UsageHold } from "../usage-button.tsx";
import usageWeb from "../web.tsx";

const pi = ids.workspace("pi");
const IN_TWO_DAYS = new Date(Date.now() + 2 * 86_400_000 + 30_000).toISOString();
const RAW: readonly Reading[] = [
	{
		id: "t1",
		provider: "claude",
		source: "pi",
		name: "",
		raw: { accounts: [{ limits: { seven_day: { remaining_percent: 12.7, resets_at: IN_TWO_DAYS } } }] },
	},
	{ id: "t2", provider: "codex", source: "pi", name: "", raw: { error: "auth_denied" } },
	{ id: "gemini", provider: "gemini", source: "local", name: "", raw: { error: "auth_missing" } },
	{
		id: "radius",
		provider: "radius",
		source: "local",
		name: "",
		raw: { accounts: [{ limits: { balance: { remaining_amount: 18.7, currency: "USD" } } }] },
	},
];

let page: PageStandIns | undefined;
let asked: number[] = [];
afterEach(() => page?.close(context));

async function opened(owner: boolean): Promise<PageStandIns> {
	asked = [];
	page = await pageStandIns(
		{
			as: { person: ids.person("ian"), name: "Ian", owner },
			tree: { workspace: pi, kind: ids.kind("pi.things.pi"), name: "Pi" },
			serve: [
				{
					serve: (host) =>
						host.serve(
							AiUsage,
							(_params, _principal, _admitted, self) => ({
								usage: standInValue(usageOf(RAW, null, Date.now())).watch(self),
								refresh: async ({ olderThan }) => {
									asked.push(olderThan);
									return null;
								},
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
			builtIns: ["things"],
			// The bar itself is the chrome's: here an item shows where it stands.
			components: [componentOf(TitleBarItem, ({ children }) => children)],
			facets: [{ name: "ian-ai-usage", facet: usageWeb }],
		},
		context,
	);
	page.render(<UsageHold />);
	return page;
}

it("shows an owner what is left, why a provider failed, and no provider without a login", async () => {
	const { user, screen, errors } = await opened(true);
	await user.click((await screen.findAllByRole("button", { name: "AI usage" }))[0]!);
	await screen.findByText("12% left");
	await screen.findByTitle("Resets in 2d 0h");
	await screen.findByText("$18.70 left");
	// 12.7% of the usage over 28.6% of the time.
	await screen.findByRole("img", { name: "Pace 0.4×: slow down" });
	await screen.findByText(/Sign in again at its model provider in Pi/);
	await screen.findByText("local login");
	assert.ok(screen.queryByText(/Gemini/) === null, "a provider nobody is signed in to is left out");
	assert.equal(
		document
			.querySelector("[data-ai-usage-provider=claude] [data-ai-usage-level]")
			?.getAttribute("data-ai-usage-level"),
		"out",
	);
	assert.deepEqual(asked, [5 * 60_000], "the opening asks for a reading of the last five minutes");
	assert.ok(screen.queryByText(/Too fast: runs out before the reset/) === null, "the tip shows only when asked for");
	await user.hover(screen.getByRole("button", { name: /^Updated/ }));
	await screen.findByText(/Too fast: runs out before the reset/);
	await user.click(screen.getByRole("button", { name: "Refresh" }));
	await waitFor(() => assert.deepEqual(asked, [5 * 60_000, 0]));
	assert.deepEqual(errors, []);
});

it("gives a person who isn't an owner no button", async () => {
	const { screen, errors } = await opened(false);
	await waitFor(() => assert.ok(screen.queryByRole("button", { name: "AI usage" }) === null));
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.ok(screen.queryByRole("button", { name: "AI usage" }) === null);
	assert.deepEqual(asked, []);
	assert.deepEqual(errors, []);
});
