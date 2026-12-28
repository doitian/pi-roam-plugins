// A sing-box config as TOML: the same keys and tables as sing-box's JSON, which has no TOML reader of its own. Read here,
// given a selector to switch servers with where it has none, and written as the JSON sing-box runs.

import { parse, TomlError } from "smol-toml";
import type { Group, ServerRow } from "./contract.ts";

type Table = Record<string, unknown>;

export type Config = {
	readonly body: Table;
	/** The selectors, each with the server its config starts with. */
	readonly groups: readonly Group[];
	/** Where the proxy listens, for the person to point programs at. */
	readonly listens: readonly string[];
};

/** Where sing-box's Clash API answers, which switches servers while it runs. */
export type Controller = { readonly url: string; readonly secret: string };

/** What is wrong with a config, for the person. Never quotes the config, which holds passwords. */
export class ConfigError extends Error {}

/** Outbounds that are no server: the built-in ways out, the groups, and the half of a server another one dials through. */
const NOT_SERVERS = new Set(["direct", "block", "dns", "selector", "urltest", "shadowtls"]);

const isTable = (value: unknown): value is Table =>
	typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date);
const tablesOf = (value: unknown): Table[] => (Array.isArray(value) ? value.filter(isTable) : []);
const textOf = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

export function readConfig(toml: string): Config {
	const body = parsed(toml);
	const outbounds = tablesOf(body.outbounds);
	const endpoints = tablesOf(body.endpoints);
	if (outbounds.length + endpoints.length === 0)
		throw new ConfigError("This isn't a sing-box config: it has no [[outbounds]].");
	// sing-box names an outbound without a tag by its place in the list.
	const named = outbounds.map((outbound, i) => ({ ...outbound, tag: textOf(outbound.tag) ?? String(i) }));
	const switchable = named.some((outbound) => typeOf(outbound) === "selector")
		? { ...body, outbounds: named }
		: withSelector({ ...body, outbounds: named }, named, endpoints);
	return { body: switchable, groups: groupsOf(switchable), listens: listensOf(body) };
}

/** The JSON sing-box runs: `selected` servers first in use, and a Clash API to switch them, the config's own if it has one. */
export function runnable(
	{ body }: Config,
	selected: Readonly<Record<string, string>>,
	own: { readonly port: number; readonly secret: string },
): { readonly json: string; readonly controller: Controller } {
	const experimental = isTable(body.experimental) ? body.experimental : {};
	const clash = isTable(experimental.clash_api) ? experimental.clash_api : {};
	const address = textOf(clash.external_controller);
	const api =
		address === undefined
			? { ...clash, external_controller: `127.0.0.1:${own.port}`, secret: textOf(clash.secret) ?? own.secret }
			: clash;
	const outbounds = tablesOf(body.outbounds).map((outbound) => {
		const server = typeOf(outbound) === "selector" ? selected[String(outbound.tag)] : undefined;
		return server === undefined ? outbound : { ...outbound, default: server };
	});
	return {
		json: JSON.stringify({ ...body, outbounds, experimental: { ...experimental, clash_api: api } }, null, 2),
		controller: { url: controllerUrl(String(api.external_controller)), secret: textOf(api.secret) ?? "" },
	};
}

/** Whether the config has a Clash API of its own, which other programs may switch servers through. */
export function hasOwnController({ body }: Config): boolean {
	const clash = isTable(body.experimental) ? body.experimental.clash_api : undefined;
	return isTable(clash) && textOf(clash.external_controller) !== undefined;
}

function parsed(toml: string): Table {
	try {
		return parse(toml);
	} catch (error) {
		if (!(error instanceof TomlError)) throw error;
		// Its message goes on with the lines around the mistake.
		const [first = ""] = error.message.split("\n");
		throw new ConfigError(`${first} (line ${error.line}, column ${error.column})`);
	}
}

const typeOf = (outbound: Table): string => textOf(outbound.type) ?? "";

/**
 * `body` with a selector in place of the server its traffic goes to by default, so that server can be switched; `body`
 * itself where the default is no server. Whatever named that server follows the switch too: the rules, and the DNS
 * servers and rule sets reached through it, which would otherwise still need it once it is down.
 */
function withSelector(body: Table, outbounds: readonly Table[], endpoints: readonly Table[]): Table {
	const route = isTable(body.route) ? body.route : {};
	const first = textOf(route.final) ?? textOf((outbounds[0] ?? endpoints[0])?.tag);
	const servers = [
		...outbounds.filter((outbound) => !NOT_SERVERS.has(typeOf(outbound)) || typeOf(outbound) === "urltest"),
		...endpoints,
	].flatMap((outbound) => textOf(outbound.tag) ?? []);
	if (first === undefined || !servers.includes(first)) return body;
	const taken = new Set([...outbounds, ...endpoints].map((outbound) => outbound.tag));
	let tag = "proxy";
	for (let i = 2; taken.has(tag); i++) tag = `proxy-${i}`;
	const following = (rows: unknown, key: string) =>
		Array.isArray(rows)
			? rows.map((row: unknown) => (isTable(row) && row[key] === first ? { ...row, [key]: tag } : row))
			: rows;
	const { dns } = body;
	return {
		...body,
		outbounds: [
			...outbounds,
			{ type: "selector", tag, outbounds: servers, default: first, interrupt_exist_connections: true },
		],
		route: {
			...route,
			final: tag,
			...(route.rules !== undefined && { rules: following(route.rules, "outbound") }),
			...(route.rule_set !== undefined && { rule_set: following(route.rule_set, "download_detour") }),
		},
		...(isTable(dns) && { dns: { ...dns, servers: following(dns.servers, "detour") } }),
	};
}

function groupsOf(body: Table): Group[] {
	const outbounds = tablesOf(body.outbounds);
	const rows = new Map(
		[...outbounds, ...tablesOf(body.endpoints)].map((outbound) => [String(outbound.tag), rowOf(outbound)]),
	);
	return outbounds.flatMap((outbound) => {
		if (typeOf(outbound) !== "selector" || !Array.isArray(outbound.outbounds)) return [];
		const servers = outbound.outbounds.flatMap((tag) => rows.get(String(tag)) ?? []);
		const selected = textOf(outbound.default) ?? servers[0]?.tag;
		return selected === undefined ? [] : [{ tag: String(outbound.tag), selected, servers }];
	});
}

function rowOf(outbound: Table): ServerRow {
	const server = textOf(outbound.server);
	return {
		tag: String(outbound.tag),
		type: typeOf(outbound),
		address: server === undefined ? null : hostPort(server, outbound.server_port),
	};
}

function listensOf(body: Table): string[] {
	return tablesOf(body.inbounds).map((inbound) => {
		const type = typeOf(inbound);
		return inbound.listen_port === undefined
			? type
			: `${hostPort(textOf(inbound.listen) ?? "127.0.0.1", inbound.listen_port)} (${type})`;
	});
}

function hostPort(host: string, port: unknown): string {
	if (typeof port !== "number") return host;
	return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

/** The address to reach a listening address at: this machine's own where it listens on every one. */
function controllerUrl(address: string): string {
	const at = address.lastIndexOf(":");
	const host = address.slice(0, at);
	return `http://${["", "0.0.0.0", "[::]"].includes(host) ? "127.0.0.1" : host}:${address.slice(at + 1)}`;
}
