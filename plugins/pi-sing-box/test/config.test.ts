import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigError, readConfig, runnable } from "../config.ts";

const OWN = { port: 4567, secret: "own" };
const TWO = `
[[inbounds]]
type = "mixed"
listen = "127.0.0.1"
listen_port = 2080

[[outbounds]]
type = "trojan"
tag = "Tokyo"
server = "tokyo.example"
server_port = 443
password = "hunter2"

[[outbounds]]
type = "shadowsocks"
tag = "Oslo"
server = "2001:db8::1"
server_port = 8388

[[outbounds]]
type = "direct"
tag = "direct"
`;
const ran = (toml: string, selected = {}) => {
	const { json, controller } = runnable(readConfig(toml), selected, OWN);
	return { body: JSON.parse(json), controller };
};

describe("a config without a selector", () => {
	it("gets one of its servers, starting with the default one", () => {
		const { groups, listens } = readConfig(TWO);
		assert.deepEqual(listens, ["127.0.0.1:2080 (mixed)"]);
		assert.deepEqual(groups, [
			{
				tag: "proxy",
				selected: "Tokyo",
				servers: [
					{ tag: "Tokyo", type: "trojan", address: "tokyo.example:443" },
					{ tag: "Oslo", type: "shadowsocks", address: "[2001:db8::1]:8388" },
				],
			},
		]);
		const { body } = ran(TWO, { proxy: "Oslo" });
		assert.equal(body.route.final, "proxy");
		assert.equal(body.outbounds.at(-1).default, "Oslo");
	});

	it("moves what named the default server to the selector, and nothing else", () => {
		const { body } = ran(`${TWO}
[route]
final = "Oslo"
rules = [{ domain = "a", outbound = "Oslo" }, { domain = "b", outbound = "Tokyo" }, { domain = "c", outbound = "direct" }]
[[dns.servers]]
tag = "far"
detour = "Oslo"
`);
		assert.deepEqual(
			body.route.rules.map((rule: { outbound: string }) => rule.outbound),
			["proxy", "Tokyo", "direct"],
		);
		assert.equal(body.dns.servers[0].detour, "proxy");
		assert.equal(body.outbounds.at(-1).default, "Oslo");
	});

	it("takes a tag nothing else has", () => {
		assert.equal(readConfig(TWO.replace("Oslo", "proxy")).groups[0]?.tag, "proxy-2");
	});

	it("is left as it is where its traffic goes direct by default", () => {
		const toml = `${TWO}\n[route]\nfinal = "direct"\n`;
		assert.deepEqual(readConfig(toml).groups, []);
		assert.equal(ran(toml).body.outbounds.length, 3);
	});
});

it("keeps a config's own selectors, with a pick as their default", () => {
	const toml = `${TWO}
[[outbounds]]
type = "selector"
tag = "Out"
outbounds = ["Oslo", "Tokyo", "direct"]
`;
	const { groups } = readConfig(toml);
	assert.deepEqual(
		groups.map(({ tag, selected, servers }) => [tag, selected, servers.length]),
		[["Out", "Oslo", 3]],
	);
	assert.equal(ran(toml, { Out: "Tokyo" }).body.outbounds.at(-1).default, "Tokyo");
});

it("reaches the config's own Clash API, else one of its own on this machine alone", () => {
	const mine = ran(TWO);
	assert.deepEqual(mine.controller, { url: "http://127.0.0.1:4567", secret: "own" });
	assert.equal(mine.body.experimental.clash_api.external_controller, "127.0.0.1:4567");
	const theirs = ran(`${TWO}\n[experimental.clash_api]\nexternal_controller = "0.0.0.0:9090"\nsecret = "s"\n`);
	assert.deepEqual(theirs.controller, { url: "http://127.0.0.1:9090", secret: "s" });
	assert.equal(theirs.body.experimental.clash_api.external_controller, "0.0.0.0:9090");
});

it("says what is wrong with a config without quoting it", () => {
	assert.throws(
		() => readConfig('password = "hunter2"\nserver = = 1\n'),
		(error) => error instanceof ConfigError && /line 2/.test(error.message) && !error.message.includes("hunter2"),
	);
	assert.throws(() => readConfig('server = "a"'), /no \[\[outbounds\]\]/);
});
