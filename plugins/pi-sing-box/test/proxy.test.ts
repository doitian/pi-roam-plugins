import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { ProxyView } from "../contract.ts";
import { ProxySupervisor, Refused } from "../proxy.ts";

const FAKE = fileURLToPath(new URL("fake-sing-box.mjs", import.meta.url));
const TOML = `
[[outbounds]]
type = "trojan"
tag = "Tokyo"
server = "tokyo.example"
password = "hunter2"

[[outbounds]]
type = "trojan"
tag = "Oslo"
`;

let folder: string;
let proxy: ProxySupervisor;
let view: ProxyView;
let told: (() => void) | undefined;

function supervisor(download = (program: string) => copyFile(FAKE, program)) {
	return new ProxySupervisor(
		() => folder,
		(next) => {
			view = next;
			told?.();
		},
		download,
	);
}

/** Waits until the view says `is`. */
async function shows(is: (view: ProxyView) => boolean): Promise<void> {
	while (!is(view)) {
		const next = Promise.withResolvers<void>();
		told = next.resolve;
		await next.promise;
	}
}
const running = () => shows(({ run }) => run === "running");
const pid = async () => JSON.parse(await readFile(join(folder, "state.json"), "utf8")).pid as number;
const isAlive = (one: number) => {
	try {
		return process.kill(one, 0);
	} catch {
		return false;
	}
};
/** What the running program answers for its group. */
async function inUse(): Promise<string> {
	const { experimental } = JSON.parse(await readFile(join(folder, "run.json"), "utf8"));
	const { external_controller, secret } = experimental.clash_api;
	const response = await fetch(`http://${external_controller}/proxies`, {
		headers: { authorization: `Bearer ${secret}` },
	});
	return ((await response.json()) as { proxies: { proxy: { now: string } } }).proxies.proxy.now;
}

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "sing-box-"));
	proxy = supervisor();
	await proxy.open();
});
afterEach(async () => {
	await proxy.close();
	await rm(folder, { recursive: true, force: true });
});

describe("installing", () => {
	it("puts the program there and takes it away again, keeping the config", async () => {
		assert.equal(view.version, null);
		await proxy.install();
		assert.equal(view.version, "9.8.7");
		await proxy.importConfig("home.toml", TOML);
		await proxy.start();
		await running();
		const child = await pid();
		await proxy.uninstall();
		assert.deepEqual([view.version, view.run, view.config?.name], [null, "stopped", "home.toml"]);
		assert.ok(!isAlive(child));
		assert.ok(!(await readdir(folder)).includes("sing-box"));
	});

	it("leaves nothing behind when the download fails, and can be tried again", async () => {
		await proxy.close();
		proxy = supervisor(async () => {
			throw new Error("GitHub answered 503");
		});
		await proxy.open();
		await assert.rejects(proxy.install(), /couldn't be installed: GitHub answered 503/);
		assert.deepEqual([view.version, view.installing], [null, false]);
		assert.deepEqual(await readdir(folder), ["work"]);
	});
});

describe("starting", () => {
	it("needs the program and a config", async () => {
		await assert.rejects(proxy.start(), Refused);
		await proxy.install();
		await assert.rejects(proxy.start(), /Import a config/);
	});

	it("says in sing-box's words why it ended", async () => {
		await proxy.install();
		await proxy.importConfig("tun.toml", `${TOML}\n[[inbounds]]\ntype = "tun"\n`);
		await proxy.start();
		await shows(({ run }) => run === "stopped");
		assert.equal(view.problem, "start service: configure tun interface: operation not permitted");
	});

	it("runs again with the server if it ran, not if it was stopped", async () => {
		await proxy.install();
		await proxy.importConfig("home.toml", TOML);
		await proxy.start();
		await running();
		const first = await pid();
		await proxy.close();
		assert.ok(!isAlive(first));
		proxy = supervisor();
		await proxy.open();
		await running();
		await proxy.stop();
		await proxy.close();
		proxy = supervisor();
		await proxy.open();
		assert.equal(view.run, "stopped");
	});

	it("ends the process a killed server left before it starts another", async () => {
		await proxy.install();
		await proxy.importConfig("home.toml", TOML);
		await proxy.start();
		await running();
		const left = await pid();
		const next = supervisor();
		await next.open();
		assert.ok(!isAlive(left));
		assert.notEqual(await pid(), left);
		await next.close();
	});
});

describe("importing a config", () => {
	it("keeps the one before when sing-box refuses the new one", async () => {
		await proxy.install();
		await proxy.importConfig("home.toml", TOML);
		await assert.rejects(
			proxy.importConfig("bad.toml", TOML.replace('"trojan"', '"nope"')),
			/doesn't accept this config: outbounds\[0\]: unknown outbound type: nope/,
		);
		assert.equal(view.config?.name, "home.toml");
		assert.ok((await readFile(join(folder, "config.toml"), "utf8")) === TOML);
	});

	it("keeps passwords from the page and from other users", async () => {
		await proxy.install();
		await proxy.importConfig("home.toml", TOML);
		await proxy.start();
		await running();
		assert.ok(!JSON.stringify(view).includes("hunter2"));
		for (const name of ["config.toml", "run.json", "state.json"])
			assert.equal((await stat(join(folder, name))).mode & 0o777, 0o600, name);
	});

	it("restarts a running proxy with it", async () => {
		await proxy.install();
		await proxy.importConfig("home.toml", TOML);
		await proxy.start();
		await running();
		const before = await pid();
		await proxy.importConfig("work.toml", TOML.replaceAll("Tokyo", "Lima"));
		await running();
		assert.ok(!isAlive(before));
		assert.equal(await inUse(), "Lima");
	});
});

describe("switching the server", () => {
	beforeEach(async () => {
		await proxy.install();
		await proxy.importConfig("home.toml", TOML);
	});

	it("switches a running proxy without restarting it, and keeps the pick", async () => {
		await proxy.start();
		await running();
		const child = await pid();
		assert.equal(await inUse(), "Tokyo");
		await proxy.select("proxy", "Oslo");
		assert.equal(await inUse(), "Oslo");
		assert.equal(await pid(), child);
		await proxy.stop();
		await proxy.start();
		await running();
		assert.equal(await inUse(), "Oslo");
	});

	it("takes a pick while stopped or starting, and refuses a server the config hasn't", async () => {
		await assert.rejects(proxy.select("proxy", "Nowhere"), Refused);
		await assert.rejects(proxy.select("constructor", "Oslo"), Refused);
		await proxy.start();
		await proxy.select("proxy", "Oslo");
		await running();
		assert.equal(await inUse(), "Oslo");
		assert.equal(view.config?.groups[0]?.selected, "Oslo");
	});
});
