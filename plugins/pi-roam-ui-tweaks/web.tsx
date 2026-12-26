// The terminal toggle's web facet: commands that toggle the Terminals pane and cycle the sessions beside the current
// one, and this device's terminal font (its section in the person's settings and the page hold that applies it).

import { defineFacet, PI_WORKSPACE, RolePlaces, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	CallSplitIcon,
	type Command,
	command,
	FolderIcon,
	pageHold,
	plugin,
	TerminalIcon,
	useCommand,
	useHeld,
	useLinks,
} from "@earendil-works/pi-roam/v1/web";
import { type SessionTabs, useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { FilesPane } from "@earendil-works/pi-roam/v1/web/files";
import { preferenceSection, preferenceView } from "@earendil-works/pi-roam/v1/web/preferences";
import { TerminalsPane } from "@earendil-works/pi-roam/v1/web/terminals";
import {
	type ComposerButtonProps,
	composerPart,
	SessionParts,
	sidePart,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { ChangesPaneToken } from "@earendil-works/pi-roam/v1/web/vcs";
import { CloseOnSuccess, messages, uiTweaksPlugin } from "./plugin.ts";
import { CloseOnSuccessHold, CloseOnSuccessToggle } from "./terminal-exit.tsx";
import { TerminalFontHold, TerminalFontSection } from "./terminal-font.tsx";

const toggleWeb = plugin("pi-roam-ui-tweaks");
const TogglePart = toggleWeb.sidePart<undefined>("bridge");
const TERMINALS_PANE_ID = `side:${TerminalsPane.part}`;
const FILES_PANE = `side:${FilesPane.part}`;
const CHANGES_PANE = `side:${ChangesPaneToken.part}`;

/** The terminals plugin's marks: the pane, a terminal shown, the empty pane, New's button, nowhere to open, refused. */
const TERMINALS_PANE = "[data-terminals-pane]";
const TERMINAL_SHOWN = "[data-terminal]";
const EMPTY_PANE = "[data-terminals-empty]";
const NEW_TERMINAL = "[data-terminals-new]";
const NOWHERE = "[data-terminals-nowhere]";
const REFUSED = "[data-terminals-refused]";
const CREATE_TIMEOUT_MS = 10_000;
const CREATE_POLL_MS = 50;

/** The poll a toggle left waiting for the Terminals pane to load; a new toggle stops it. */
let stopTerminalCreate: (() => void) | undefined;

/** Stops waiting for the Terminals pane's answer, if a toggle is waiting. */
function cancelTerminalCreate(): void {
	stopTerminalCreate?.();
}

/**
 * Presses the empty Terminals pane's New terminal button once the pane has loaded and shows no terminal: the toggle's
 * answer to a session without one. Waits while the pane loads and looks up where the session works and the person's
 * access there; stops at a terminal already shown (also an ended one), where the session works nowhere, where the pane
 * is refused, and where the person may only watch (no New button).
 */
function createTerminalWhenNone(area: HTMLElement | null): void {
	cancelTerminalCreate();
	const startedAt = Date.now();
	const root = area ?? document;
	const timer = window.setInterval(look, CREATE_POLL_MS);
	const stop = () => {
		window.clearInterval(timer);
		if (stopTerminalCreate === stop) stopTerminalCreate = undefined;
	};
	function look(): void {
		const pane = root.querySelector(TERMINALS_PANE);
		if (pane === null) {
			if (Date.now() - startedAt > CREATE_TIMEOUT_MS) stop();
			return;
		}
		if (pane.querySelector(TERMINAL_SHOWN) !== null) {
			stop();
			return;
		}
		if (pane.querySelector(REFUSED) !== null || pane.querySelector(NOWHERE) !== null) {
			stop();
			return;
		}
		const empty = pane.querySelector(EMPTY_PANE);
		if (empty === null) {
			// The pane still loads its terminals, or shows a terminal the machines' answer is not drawn around yet.
			if (Date.now() - startedAt > CREATE_TIMEOUT_MS) stop();
			return;
		}
		const button = empty.querySelector<HTMLButtonElement>(NEW_TERMINAL);
		if (button === null) {
			stop();
			return;
		}
		if (button.disabled) {
			// Still loading where the session works.
			if (Date.now() - startedAt > CREATE_TIMEOUT_MS) stop();
			return;
		}
		stop();
		button.click();
	}
	stopTerminalCreate = stop;
	look();
}

/** The session's tabs as last drawn in its area; the commands component reads them when the command runs. */
let currentTabs: SessionTabs | undefined;

export const ToggleTerminal: Command = {
	id: uiTweaksPlugin.id("toggle"),
	title: messages.message("toggle"),
	icon: TerminalIcon,
};

export const ToggleFiles: Command = {
	id: uiTweaksPlugin.id("toggle-files"),
	title: messages.message("toggleFiles"),
	icon: FolderIcon,
};

export const ToggleChanges: Command = {
	id: uiTweaksPlugin.id("toggle-changes"),
	title: messages.message("toggleChanges"),
	icon: CallSplitIcon,
};

export const NextSession: Command = {
	id: uiTweaksPlugin.id("next-session"),
	title: messages.message("nextSession"),
};

export const PreviousSession: Command = {
	id: uiTweaksPlugin.id("previous-session"),
	title: messages.message("previousSession"),
};

type NavigableSession = { readonly session: SessionId; readonly touchedAt: number };

/** All sessions the person has a role in below Pi, with activity: across every project (as Cmd+K's session search). */
const SESSION_PLACES = {
	under: PI_WORKSPACE,
	kind: SessionWorkspace.name,
	containers: false,
	makes: "",
	activity: true,
};
const PLACES_READ = ["list"] as const;

/** Every session the person has a role in, across projects, newest activity first, wrapping at the ends. */
function useNavigableSessions(): readonly NavigableSession[] {
	const hold = useHeld(RolePlaces, SESSION_PLACES, PLACES_READ);
	const places = hold.kind === "ready" ? hold.held.data.list.rows : undefined;
	if (places === undefined) return [];
	const rows: NavigableSession[] = [];
	for (const place of places) {
		if (place.kind !== SessionWorkspace.name) continue;
		rows.push({ session: place.workspace as SessionId, touchedAt: place.activity?.touchedAt ?? 0 });
	}
	rows.sort((a, b) => b.touchedAt - a.touchedAt);
	return rows;
}

/** Draws nothing; keeps the area's tabs at hand for the command (the panel command sits outside the tabs provider). */
function TabsBridge(_props: ComposerButtonProps) {
	currentTabs = useSessionTabs();
	return null;
}

/** Mounted by SessionCommands in the session's scope, so it works from every pane and the rail. */
function SessionCommands({ session }: { readonly session: SessionId }) {
	const side = useSessionSide();
	const links = useLinks();
	const sessions = useNavigableSessions();
	useCommand(ToggleTerminal, () => {
		const tabs = currentTabs;
		if (tabs === undefined) return;
		const terminal = tabs.views.find((view) => view.pane === TERMINALS_PANE_ID);
		if (terminal !== undefined) {
			cancelTerminalCreate();
			tabs.close([terminal.pane]);
			return;
		}
		side?.open(TerminalsPane);
		if (side !== undefined) createTerminalWhenNone(tabs.area.current);
	});
	const togglePane = (pane: string, open: () => void) => {
		const tabs = currentTabs;
		if (tabs === undefined) return;
		const view = tabs.views.find((each) => each.pane === pane);
		if (view !== undefined) tabs.close([view.pane]);
		else open();
	};
	useCommand(ToggleFiles, () => togglePane(FILES_PANE, () => side?.open(FilesPane)));
	useCommand(ToggleChanges, () => togglePane(CHANGES_PANE, () => side?.open(ChangesPaneToken)));
	const cycle = (step: 1 | -1) => {
		if (sessions.length < 2) return;
		const at = sessions.findIndex((row) => row.session === session);
		const next =
			at === -1
				? sessions[step === 1 ? 0 : sessions.length - 1]
				: sessions[(at + step + sessions.length) % sessions.length];
		if (next !== undefined && next.session !== session) links.open({ kind: "workspace", workspace: next.session });
	};
	useCommand(NextSession, () => cycle(1));
	useCommand(PreviousSession, () => cycle(-1));
	return <CloseOnSuccessHold session={session} />;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, ToggleTerminal);
	command(self, ToggleFiles);
	command(self, ToggleChanges);
	command(self, NextSession);
	command(self, PreviousSession);
	pageHold(self, TerminalFontHold);
	preferenceSection(self, {
		name: "terminal-font",
		title: messages.message("terminalFont"),
		icon: TerminalIcon,
		component: TerminalFontSection,
	});
	preferenceView(self, {
		preference: CloseOnSuccess,
		title: messages.message("closeOnSuccess"),
		group: messages.message("terminalsGroup"),
		description: messages.message("closeOnSuccessHint"),
		component: CloseOnSuccessToggle,
	});
	composerPart(self, { slot: "controls", part: uiTweaksPlugin.id("tabs"), component: TabsBridge });
	self.contribute(SessionParts, [
		sidePart({
			token: TogglePart,
			title: messages.message("title"),
			icon: TerminalIcon,
			component: () => null,
			opens: "open",
			commands: SessionCommands,
		}),
	]);
});
