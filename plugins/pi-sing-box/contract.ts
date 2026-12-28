import { arr, bool, method, nullable, obj, oneOf, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { singBox } from "./plugin.ts";

export const messages = singBox.messages({
	en: {
		title: "sing-box",
		loading: "Loading sing-box…",
		ownerOnly: "Only this Pi's owner can manage its proxy.",
		notInstalled: "Not installed",
		stopped: "Stopped",
		starting: "Starting…",
		running: "Running",
		start: "Start",
		stop: "Stop",
		needsInstall: "Install sing-box to start the proxy.",
		needsConfig: "Import a config to start the proxy.",
		program: "Program",
		version: (version: string) => `sing-box ${version}`,
		programHint: "Downloads the latest release from GitHub to this Pi.",
		install: "Install",
		installing: "Installing…",
		uninstall: "Uninstall",
		uninstallTitle: "Uninstall sing-box?",
		uninstallText: "This stops the proxy and removes the program. Your config stays.",
		config: "Config",
		noConfig: "No config yet",
		configHint: "A sing-box config written as TOML.",
		listens: (addresses: string) => `Listens on ${addresses}`,
		importConfig: "Import TOML…",
		replaceConfig: "Replace…",
		tooLarge: "That file is too large for a config.",
		servers: "Servers",
		noServers: "This config has no server to switch: add a selector outbound with your servers.",
	},
});

/** The app that manages the proxy: its one screen, opened from Home or Switch app. */
export const SingBoxApp = singBox.app("app");

/** The longest config taken, in characters. */
export const CONFIG_MAX = 1_000_000;

/** An outbound a group may use: what a person needs to tell it apart, never its credentials. */
export const ServerRow = obj({ tag: str(), type: str(), address: nullable(str()) });
export type ServerRow = Static<typeof ServerRow>;

/** A selector outbound: its servers and the one in use. */
export const Group = obj({ tag: str(), selected: str(), servers: arr(ServerRow) });
export type Group = Static<typeof Group>;

export const ProxyView = obj({
	/** The installed version; `null`: not installed. */
	version: nullable(str()),
	installing: bool(),
	run: oneOf("stopped", "starting", "running"),
	config: nullable(obj({ name: str(), listens: arr(str()), groups: arr(Group) })),
	/** Why the proxy isn't running though it was asked to, in sing-box's words. */
	problem: nullable(str()),
});
export type ProxyView = Static<typeof ProxyView>;

export const members = {
	/** `null` until the files were read. */
	view: nullable(ProxyView),
};
export const methods = {
	install: method(),
	uninstall: method(),
	start: method(),
	stop: method(),
	importConfig: method(obj({ name: str({ max: 255 }), toml: str({ max: CONFIG_MAX }) })),
	select: method(obj({ group: str(), server: str() })),
};

/** The Pi's proxy, for its owner alone: it runs a program on the Pi's machine and its config holds credentials. */
export const Panel = singBox.remote("panel", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: members,
	methods,
});
