import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { BLANK, paint } from "../board.ts";
import { Board, view } from "../contract.ts";
import web from "../web.tsx";

function Page() {
	return <PageView current page={usePageView()} />;
}
it("paints and erases, requires confirmation for reset and tracks permissions", async () => {
	const pi = ids.workspace("pi"),
		board = ids.thing("dotjam", Board);
	const pixels = standInValue(BLANK),
		status = standInValue("Synced");
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Global",
				things: [{ thing: board, kind: Board.name, name: "DotJam", ticks: ["read", "draw", "reset"] }],
			},
			serve: [
				standIn(Board, ({ self }) => ({
					pixels: () => pixels.watch(self),
					status: () => status.watch(self),
					paint: async (patch) => {
						pixels.set(paint(pixels.value, patch));
						return null;
					},
					clear: async () => {
						pixels.set(BLANK);
						return null;
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "dotjam", facet: web }],
			address: `/w/${pi}/t/${board}?view=${view}`,
		},
		context,
	);
	try {
		page.render(<Page />);
		const surface = await page.screen.findByRole("button", { name: /52 by 16/ });
		surface.focus();
		await page.user.keyboard("{ArrowRight} ");
		await waitFor(() => assert.equal(pixels.value[1], "9"));
		const erase = page.screen.getByRole("button", { name: "Eraser" });
		await page.user.click(erase);
		surface.focus();
		await page.user.keyboard(" ");
		await waitFor(() => assert.equal(pixels.value, BLANK));
		await page.user.click(page.screen.getByRole("button", { name: "#ff4855" }));
		surface.focus();
		await page.user.keyboard(" ");
		await page.user.click(page.screen.getByRole("button", { name: "Clear…" }));
		assert.notEqual(pixels.value, BLANK);
		await page.user.click(page.screen.getByRole("button", { name: "Clear for everyone" }));
		await waitFor(() => assert.equal(pixels.value, BLANK));
		// Stand-ins don't lay out a page or emulate pointer capture. Drag fast across row 2.
		surface.getBoundingClientRect = () => new DOMRect(0, 0, 520, 160);
		surface.setPointerCapture = () => {};
		await page.user.pointer([
			{ keys: "[MouseLeft>]", target: surface, coords: { x: 5, y: 15 } },
			{ target: surface, coords: { x: 105, y: 15 } },
			{ keys: "[/MouseLeft]" },
		]);
		await waitFor(() => assert.equal(pixels.value.slice(52, 63), "7".repeat(11)));
		// Turn the editor clockwise: top right is the first cell; down advances X.
		const rotate = page.screen.getByRole("button", { name: "Rotate" });
		const before = pixels.value;
		await page.user.click(rotate);
		assert.equal(rotate.getAttribute("aria-pressed"), "true");
		assert.equal(pixels.value, before);
		surface.getBoundingClientRect = () => new DOMRect(30, 70, 160, 520);
		await page.user.pointer([
			{ keys: "[TouchA>]", target: surface, coords: { x: 185, y: 75 } },
			{ pointerName: "TouchA", target: surface, coords: { x: 185, y: 125 } },
			{ keys: "[/TouchA]" },
		]);
		await waitFor(() => assert.equal(pixels.value.slice(0, 6), "777777"));
		await page.user.pointer({ keys: "[TouchA]", target: surface, coords: { x: 35, y: 585 } });
		await waitFor(() => assert.equal(pixels.value.at(-1), "7"));
		await page.user.click(rotate);
		assert.equal(rotate.getAttribute("aria-pressed"), "false");
		page.behavior.setTicks(board, ["read"]);
		await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Eraser" }) === null));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
