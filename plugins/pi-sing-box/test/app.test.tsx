import assert from "node:assert/strict";
import { it } from "node:test";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { SingBoxApp } from "../contract.ts";
import { serveRelease } from "./github.node.ts";

const TOML = `
[[inbounds]]
type = "mixed"
listen = "127.0.0.1"
listen_port = 2080

[[outbounds]]
type = "trojan"
tag = "Tokyo"
server = "tokyo.example"
server_port = 443

[[outbounds]]
type = "vless"
tag = "Oslo"
`;

function Page() {
	return <PageView current page={usePageView()} />;
}

async function open(as: "owner" | "editor"): Promise<ComponentPage> {
	const page = await componentPage({ as, address: `/?app=${SingBoxApp}` });
	page.render(<Page />);
	return page;
}

/** Picks a file as the browser's file dialog would, which a test can't open. */
function pick(name: string, text: string): void {
	const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
	const files = new DataTransfer();
	files.items.add(new File([text], name));
	input.files = files.files;
	input.dispatchEvent(new Event("change", { bubbles: true }));
}

it("installs, imports, starts, switches, stops and uninstalls", async () => {
	await serveRelease({ tampered: false });
	const { screen, user } = await open("owner");
	const button = (name: string) => screen.findByRole("button", { name });
	await screen.findByText("Install sing-box to start the proxy.");
	await user.click(await button("Install"));
	await screen.findByText("sing-box 9.8.7");

	pick("notes.toml", "a = 1");
	await screen.findByText(/no \[\[outbounds\]\]/);
	pick("home.toml", TOML);
	await screen.findByText("home.toml");
	await screen.findByText("Listens on 127.0.0.1:2080 (mixed)");
	assert.ok(screen.queryByText(/no \[\[outbounds\]\]/) === null, "the refusal is gone");

	await user.click(await button("Start"));
	await screen.findByText("Running");
	const oslo = () => screen.getByRole("radio", { name: /Oslo/ }).getAttribute("aria-checked");
	assert.equal(oslo(), "false");
	await user.click(screen.getByRole("radio", { name: /Oslo/ }));
	await waitFor(() => assert.equal(oslo(), "true"));

	await user.click(await button("Stop"));
	await screen.findByText("Stopped");
	await user.click(await button("Uninstall"));
	await screen.findByText("Uninstall sing-box?");
	await user.click(screen.getAllByRole("button", { name: "Uninstall" }).at(-1)!);
	await screen.findByText("Install sing-box to start the proxy.");
	await screen.findByText("home.toml");
});

it("ends a running proxy with its server, reporting nothing", async () => {
	await serveRelease({ tampered: false });
	const { screen, user } = await open("owner");
	await user.click(await screen.findByRole("button", { name: "Install" }));
	await screen.findByText("sing-box 9.8.7");
	pick("home.toml", TOML);
	await screen.findByText("home.toml");
	await user.click(await screen.findByRole("button", { name: "Start" }));
	await screen.findByText("Running");
});

it("refuses a download that isn't what GitHub's digest says", async () => {
	await serveRelease({ tampered: true });
	const { screen, user } = await open("owner");
	await user.click(await screen.findByRole("button", { name: "Install" }));
	await screen.findByText(/doesn't match its digest/);
	await screen.findByRole("button", { name: "Install" });
});

it("offers nothing to someone who isn't the owner", async () => {
	const { screen } = await open("editor");
	await screen.findByText("Only this Pi's owner can manage its proxy.");
	assert.ok(screen.queryByRole("button", { name: "Install" }) === null);
});
