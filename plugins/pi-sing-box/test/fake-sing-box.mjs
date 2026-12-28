#!/usr/bin/env node
// Stands in for sing-box: its `version`, `check` and `run` with the selectors of its Clash API. A config whose outbound
// has the type "nope" is refused, and one with an inbound of type "tun" ends as it starts, as without root.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const [command, ...args] = process.argv.slice(2);
const fail = (text) => {
	console.error(`FATAL[0000] ${text}`);
	process.exit(1);
};
if (command === "version") {
	console.log("sing-box version 9.8.7\n\nEnvironment: fake");
	process.exit(0);
}
const config = JSON.parse(readFileSync(args[args.indexOf("-c") + 1], "utf8"));
config.outbounds.forEach((one, i) => {
	if (one.type === "nope")
		fail(`decode config at ${args[args.indexOf("-c") + 1]}: outbounds[${i}]: unknown outbound type: nope`);
});
if (command === "check") process.exit(0);
if (config.inbounds?.some((one) => one.type === "tun"))
	fail("start service: configure tun interface: operation not permitted");

const { external_controller, secret } = config.experimental.clash_api;
const now = Object.fromEntries(
	config.outbounds.filter((one) => one.type === "selector").map((one) => [one.tag, one.default ?? one.outbounds[0]]),
);
createServer(async (request, response) => {
	const answer = (status, body) => response.writeHead(status).end(body && JSON.stringify(body));
	if (secret && request.headers.authorization !== `Bearer ${secret}`) return answer(401);
	if (request.method === "GET")
		return answer(200, {
			proxies: Object.fromEntries(
				config.outbounds.map(({ tag, type }) => [
					tag,
					{ type: type === "selector" ? "Selector" : type, now: now[tag] },
				]),
			),
		});
	let body = "";
	for await (const chunk of request) body += chunk;
	now[decodeURIComponent(request.url.split("/")[2])] = JSON.parse(body).name;
	answer(204);
}).listen(Number(external_controller.split(":").at(-1)), "127.0.0.1");
process.on("SIGTERM", () => process.exit(0));
