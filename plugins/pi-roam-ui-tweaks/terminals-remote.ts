// A page's copy of the terminals plugin's `Terminals` remote (target-api terminals; built-in,
// `plugins/terminals/own.ts`), which its contract files do not export: reading a session's terminals (their run and
// exit code) and closing one. A remote binds by its name, version, params and schema fingerprint, so this declaration
// must stay identical to the built-in's: if a Pi update changes it, the hold simply stops binding (no terminal closes)
// until this copy is brought up to date.

import {
	bool,
	Caller,
	EpochMs,
	int,
	listOf,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	TypedPath,
	union,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Location } from "@earendil-works/pi-roam/v1/harness";
import { TerminalId } from "@earendil-works/pi-roam/v1/terminals";
import { plugin } from "@earendil-works/pi-roam/v1/web";

/** A terminal's size in cells. */
const TERMINAL_SIZE = { cols: int({ min: 1, max: 1000 }), rows: int({ min: 1, max: 1000 }) };

/** A terminal's size in cells. */
const TerminalSize = obj(TERMINAL_SIZE);

/** A terminal's program: running, or ended with its exit code (none when the machine could not tell). */
const TerminalRun = union([
	obj({ kind: lit("running") }),
	obj({ kind: lit("ended"), at: EpochMs, exitCode: union([int(), nul()]) }),
]);

/** One terminal of a session as its list shows it. */
const TerminalRow = obj({
	terminal: TerminalId,
	number: int({ min: 1 }),
	name: str(),
	location: Location,
	opener: Caller,
	openedAt: EpochMs,
	run: TerminalRun,
});

/** One terminal of a session (see the built-in's `TerminalRow`). */
export type TerminalRow = Static<typeof TerminalRow>;

/** A held terminal's screen as it changes. */
const TerminalScreen = obj({
	terminal: TerminalId,
	title: str(),
	reachable: bool(),
	outputAt: EpochMs,
});

/** Where a person opens a terminal elsewhere than a conversation works. */
const TerminalPlace = obj({ machine: MachineId, folder: opt(TypedPath) });

/** Whether a page is light or dark. */
const ColorScheme = oneOf("light", "dark");

/** A terminal's name as it is opened with one. */
const TerminalName = str({ min: 1, max: 60, pattern: "^[^\\n\\r]+$" });

/** What closing a terminal did. */
const Closed = union([obj({ kind: lit("closed") }), obj({ kind: lit("busy"), program: str() })]);

/** Who sizes a terminal. */
const ResizeBy = union([obj({ kind: lit("drive"), drive: int({ min: 1 }) }), obj({ kind: lit("fit") })]);

/** A page's colours as the server takes them. */
const PAGE_COLORS = { foreground: int({ min: 0, max: 0xffffff }), background: int({ min: 0, max: 0xffffff }) };

/**
 * A session's terminals for a person or an agent present in the session: the page's `Terminals` remote (its `state`
 * and `methods` as built-in `plugins/terminals/own.ts` declares them; methods this plugin does not call are kept so the
 * fingerprint matches).
 */
export const Terminals = plugin("pi.terminals").remote("terminals", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		terminals: listOf(TerminalRow),
		screens: listOf(TerminalScreen),
	},
	methods: {
		open: method(
			obj({
				at: TerminalPlace,
				name: opt(TerminalName),
				size: TerminalSize,
				scheme: opt(ColorScheme),
			}),
			obj({ terminal: TerminalId }),
		),
		attach: method(obj({ terminal: TerminalId }), obj({ url: str() })),
		close: method(obj({ terminal: TerminalId, force: opt(bool()) }), Closed),
		rename: method(obj({ terminal: TerminalId, name: union([TerminalName, lit("")]) })),
		resize: method(obj({ terminal: TerminalId, ...TERMINAL_SIZE, by: ResizeBy })),
		theme: method(obj({ terminal: TerminalId, ...PAGE_COLORS })),
	},
});
