// The DotJam app: the one board, full screen, whatever place the address names. It has no view in the coding app, so
// the board is no row of its sidebar and no tab of a session: people open it from Home's tile or Switch app.

import { PI_WORKSPACE, ThingPlace } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	homePath,
	redirect,
	type ThingSettingsProps,
	useHeld,
	useLinks,
	useMessages,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { type ReactNode, useEffect, useLayoutEffect } from "react";
import c from "./board.module.css";
import { Board, DotJamApp, messages, TheBoard } from "./contract.ts";
import { Studio } from "./studio.tsx";

const READ = ["pixels", "status", "saved", "loop", "reel"] as const;
const BOARD = ["board"] as const;
const PLACE = ["workspace"] as const;

/** The board and where it lives, for a reader let in on it: `unavailable` for anyone else, and while there is none. */
function useBoard() {
	const the = useHeld(TheBoard, {}, BOARD);
	const board = the.kind === "ready" && the.held.data.board !== "" ? the.held.data.board : undefined;
	const place = useHeld(ThingPlace, board && { thing: board }, PLACE);
	if (the.kind !== "ready") return the;
	if (board === undefined) return { kind: "unavailable" } as const;
	if (place.kind !== "ready") return place;
	return { kind: "ready", thing: board, workspace: place.held.data.workspace } as const;
}

export function DotJam() {
	const { t } = useMessages(messages);
	const links = useLinks();
	const at = useBoard();
	const hold = useThing(
		Board,
		at.kind === "ready" ? at.workspace : PI_WORKSPACE,
		at.kind === "ready" ? at.thing : undefined,
		READ,
	);
	const state = at.kind === "ready" ? hold : at;
	if (state.kind === "unavailable") return <Notice>{t("noBoard")}</Notice>;
	if (state.kind === "failed")
		return (
			<Notice>
				<ErrorLine text={state.error} />
			</Notice>
		);
	if (at.kind !== "ready" || hold.kind !== "ready") return <Notice>{t("loading")}</Notice>;
	const { workspace, thing } = at;
	return (
		<Studio
			workspace={workspace}
			thing={thing}
			held={hold.held}
			// Sharing is an Admin's, as clearing is.
			shareHref={hold.held.can.reset && links.href({ kind: "thing", workspace, thing }, { kind: "settings" })}
		/>
	);
}

/** A line in the board's place. */
function Notice({ children }: { readonly children: ReactNode }) {
	return (
		<div className={c.page}>
			<div className={c.notice} aria-live="polite">
				{children}
			</div>
		</div>
	);
}

/**
 * The board's part of its Settings face, where an invite, or a link from before DotJam was an app, lands: an Admin, who
 * shares the board here, gets the way into the app; anyone else has nothing to set and goes straight to it.
 */
export function OpenApp({ held }: ThingSettingsProps<typeof Board>) {
	const { t } = useMessages(messages);
	const app = homePath([], DotJamApp);
	const admin = held.can.reset !== undefined;
	useEffect(() => {
		// In place, so Back doesn't land here again.
		if (!admin) redirect(app);
	}, [admin, app]);
	return (
		<a className={c.open} href={app}>
			{t("open")}
		</a>
	);
}

/** The rocket, on Home's pixel grid. */
const ROCKET: PixelGlyph = {
	columns: 6,
	cells: [
		[0, 2, "coral"],
		[1, 0, "yellow"],
		[1, 2, "blue"],
		[1, 3, "blue"],
		[1, 4, "blue"],
		[2, 0, "coral"],
		[2, 1, "yellow"],
		[2, 2, "blue"],
		[2, 3, "cyan"],
		[2, 4, "blue"],
		[2, 5, "coral"],
		[3, 0, "yellow"],
		[3, 2, "blue"],
		[3, 3, "blue"],
		[3, 4, "blue"],
		[4, 2, "coral"],
	],
};

/** Tells Home DotJam's tile, for those let in on the board; draws nothing itself. */
export function DotJamTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("title");
	const shown = useBoard().kind === "ready";
	useLayoutEffect(() => {
		onTile(shown ? { title, glyph: ROCKET, path: homePath([], DotJamApp) } : null);
	}, [onTile, shown, title]);
	return null;
}
