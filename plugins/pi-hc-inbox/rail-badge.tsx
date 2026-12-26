// The inbox's row in the coding app's rail: how many messages wait for the person, live whether or not the inbox is open.
// It reads that number alone: only an inbox in view follows the lists (`InboxKind`'s `inbox`).

import { idOf } from "@earendil-works/pi-roam/v1";
import { useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import type { CodingRailRow, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { InboxKind } from "./contract.ts";
import { rowPressed } from "./focus.ts";
import { messages } from "./messages.ts";
import { c } from "./web-shared.ts";

const READ = ["waiting"] as const;
const MOST = 99;

export function WaitingBadge({ row }: { readonly row: RailRow }) {
	const { t } = useMessages(messages);
	const thing =
		row.kind === "thing" && row.letIn ? idOf(InboxKind, { thing: row.thing, kind: row.thingKind }) : undefined;
	const hold = useThing(InboxKind, row.workspace, thing, READ);
	const waiting = hold.kind === "ready" ? hold.held.data.waiting : 0;
	if (waiting === 0) return null;
	return (
		<span className={c("hci-rail-badge")} title={t("waiting", waiting)}>
			{waiting > MOST ? `${MOST}+` : waiting}
		</span>
	);
}

export const INBOX_ROW: CodingRailRow = { kind: InboxKind.name, line: WaitingBadge, prehold: rowPressed };
