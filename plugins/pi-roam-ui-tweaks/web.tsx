// The terminal toggle's web facet: commands that toggle the Terminals pane and cycle the sessions beside the current
// one, and this device's terminal font (its section in the person's settings and the page hold that applies it).

import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import {
	command,
	type Command,
	pageHold,
	plugin,
	TerminalIcon,
	useCommand,
	useLinks,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { type SessionTabs, useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type ComposerButtonProps,
	composerPart,
	SessionParts,
	sidePart,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { TerminalsPane } from "@earendil-works/pi-roam/v1/web/terminals";
import { messages, uiTweaksPlugin } from "./plugin.ts";
import { TerminalFontHold, TerminalFontSection } from "./terminal-font.tsx";

const toggleWeb = plugin("pi-roam-ui-tweaks");
const TogglePart = toggleWeb.sidePart<undefined>("bridge");
const TERMINAL_PANE = `side:${TerminalsPane.part}`;

/** The session's tabs as last drawn in its area; the commands component reads them when the command runs. */
let currentTabs: SessionTabs | undefined;

export const ToggleTerminal: Command = {
	id: uiTweaksPlugin.id("toggle"),
	title: messages.message("toggle"),
	icon: TerminalIcon,
};

export const NextSession: Command = {
	id: uiTweaksPlugin.id("next-session"),
	title: messages.message("nextSession"),
};

export const PreviousSession: Command = {
	id: uiTweaksPlugin.id("previous-session"),
	title: messages.message("previousSession"),
};

type SiblingSession = { readonly session: SessionId; readonly name: string; readonly touchedAt: number };

const INFO = ["info"] as const;
const CHILDREN = ["children"] as const;

/** The sessions directly below the current session's place, in the rail's (newest activity first) order. */
function useSiblingSessions(workspace: SessionId | undefined): readonly SiblingSession[] {
	const own = useWorkspace(workspace, INFO);
	const info = own.kind === "ready" ? own.held.data.info : undefined;
	const place = info === undefined ? undefined : info.kind === SessionWorkspace.name ? info.parent : info.workspace;
	const hold = useWorkspace(place ?? undefined, CHILDREN);
	const children = hold.kind === "ready" ? hold.held.data.children.rows : undefined;
	if (children === undefined) return [];
	const rows: SiblingSession[] = [];
	for (const row of children) {
		if (row.kind !== SessionWorkspace.name) continue;
		rows.push({
			session: row.workspace as SessionId,
			name: row.name,
			touchedAt: row.presence.kind === "present" ? row.presence.touchedAt : 0,
		});
	}
	// The rail lists a place's sessions newest activity first (rail-model.ts newestFirst).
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
	const siblings = useSiblingSessions(session);
	useCommand(ToggleTerminal, () => {
		const tabs = currentTabs;
		if (tabs === undefined) return;
		const terminal = tabs.views.find((view) => view.pane === TERMINAL_PANE);
		if (terminal === undefined) side?.open(TerminalsPane);
		else tabs.close([terminal.pane]);
	});
	const cycle = (step: 1 | -1) => {
		if (siblings.length < 2) return;
		const at = siblings.findIndex((row) => row.session === session);
		const next =
			at === -1
				? siblings[step === 1 ? 0 : siblings.length - 1]
				: siblings[(at + step + siblings.length) % siblings.length];
		if (next !== undefined && next.session !== session)
			links.open({ kind: "workspace", workspace: next.session });
	};
	useCommand(NextSession, () => cycle(1));
	useCommand(PreviousSession, () => cycle(-1));
	return null;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, ToggleTerminal);
	command(self, NextSession);
	command(self, PreviousSession);
	pageHold(self, TerminalFontHold);
	preferenceSection(self, {
		name: "terminal-font",
		title: messages.message("terminalFont"),
		icon: TerminalIcon,
		component: TerminalFontSection,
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
