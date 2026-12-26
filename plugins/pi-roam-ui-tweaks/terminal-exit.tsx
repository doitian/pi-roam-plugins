// Closing a terminal when its program exits successfully (exit code 0): a person's preference, served from the
// preferences plugin, and the effect in every session view that watches its terminals and closes those that ended so.
// The pane's own remove button is pressed where it is drawn (so the pane clears the terminal from its address, as its ×
// does); elsewhere the terminal is closed through the terminals plugin's `Terminals` remote.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { SwitchRow, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type PreferenceControlProps, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useRef } from "react";
import { CloseOnSuccess } from "./plugin.ts";
import { Terminals } from "./terminals-remote.ts";

/** The terminals hold reads the list alone: the screens change far more often. */
const TERMINALS_READ = ["terminals"] as const;

/** The preferences hold reads the current value alone. */
const PREFERENCE_READ = ["current"] as const;

/**
 * The person's close-on-success preference once it is known (`undefined` while its hold loads, so a page never closes
 * a terminal by its default before the person's saved choice arrives).
 */
function useCloseOnSuccessKnown(): boolean | undefined {
	const hold = useHeld(MyPreferences, { key: CloseOnSuccess.name }, PREFERENCE_READ);
	return hold.kind === "ready" ? readPreferenceValue(CloseOnSuccess, hold.held.data.current) : undefined;
}

/**
 * Closes this session's terminal whose program exited with code 0 while `enabled` is true. One terminal a turn: its
 * pane's × is pressed when drawn (its own remove, clearing the address of a shown terminal), else `Terminals.close`.
 * A terminal is tried once (a refused close is not hammered every render); a busy call is tried again when free.
 */
export function useCloseOnSuccess(session: SessionId, enabled: boolean): void {
	const hold = useHeld(Terminals, enabled ? { session } : undefined, TERMINALS_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const tried = useRef(new Set<string>());
	useEffect(() => {
		if (!enabled || held === undefined) return;
		const row = held.data.terminals.rows.find(
			(each) => each.run.kind === "ended" && each.run.exitCode === 0 && !tried.current.has(each.terminal),
		);
		if (row === undefined) return;
		const terminal = row.terminal;
		const remove = document.querySelector<HTMLElement>(
			`[data-terminals-item="${CSS.escape(terminal)}"] [data-terminals-kill]`,
		);
		tried.current.add(terminal);
		if (remove instanceof HTMLButtonElement && !remove.disabled) {
			remove.click();
			return;
		}
		void action
			.run((ctx) => held.plain.close({ terminal }, ctx))
			.then((result) => {
				if (result.kind === "busy") tried.current.delete(terminal);
			});
	}, [enabled, held, action]);
}

/** Runs the terminal auto-close in the session view around it while the person's preference is on. */
export function CloseOnSuccessHold({ session }: { readonly session: SessionId }): null {
	const enabled = useCloseOnSuccessKnown();
	useCloseOnSuccess(session, enabled === true);
	return null;
}

/** The preference's row in the person's own preferences: a switch, saved at once. */
export function CloseOnSuccessToggle(named: PreferenceControlProps) {
	const [enabled, set] = usePreference(CloseOnSuccess);
	const action = useAction();
	return (
		<SwitchRow
			checked={enabled}
			data={{ "data-terminal-close-on-success": "" }}
			disabled={action.pending}
			{...named}
			onChange={(next) => void action.run((ctx) => set(next, ctx))}
		/>
	);
}
