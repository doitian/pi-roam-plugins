// The usage button in the title bar: a popover under it on a desktop, a sheet on a phone. The page holds the usage for
// its whole life, so the panel shows the last reading at once; opening it asks for a newer one if that one is old.

import { IconButton } from "@earendil-works/elanor-react";
import {
	type Command,
	MonitoringIcon,
	Popover,
	SheetFrame,
	useAction,
	useCommand,
	useHeld,
	useMe,
	useMessages,
	useNarrowViewport,
	usePopup,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { AiUsage } from "./contract.ts";
import { messages } from "./messages.ts";
import { aiUsagePlugin } from "./plugin.ts";
import styles from "./usage-button.module.css";
import { UsagePanel, type UsagePanelProps } from "./usage-panel.tsx";

export const ShowUsage: Command = {
	id: aiUsagePlugin.id("show"),
	title: messages.message("show"),
	icon: MonitoringIcon,
};

const USAGE = ["usage"] as const;

/** A reading older than this is read again as the panel opens. */
const OPEN_FRESH_MS = 5 * 60_000;

/** The button on every page; nothing for a person who isn't an owner. */
export function UsageHold() {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const hold = useHeld(AiUsage, owner ? {} : undefined, USAGE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const narrow = useNarrowViewport();
	if (held === undefined) return null;
	const refresh = (olderThan: number) => void action.run((ctx) => held.plain.refresh({ olderThan }, ctx));
	const props: UsagePanelProps = {
		usage: held.data.usage,
		pending: action.pending,
		error: action.error,
		onRefresh: () => refresh(0),
	};
	const Form = narrow ? UsageSheet : UsagePopover;
	return (
		<TitleBarItem id={aiUsagePlugin.id("button")}>
			<Form onOpen={() => refresh(OPEN_FRESH_MS)} panel={props} />
		</TitleBarItem>
	);
}

type FormProps = { readonly panel: UsagePanelProps; readonly onOpen: () => void };

function UsagePopover({ panel, onOpen }: FormProps) {
	const { t } = useMessages(messages);
	const own = usePopup();
	const popup = {
		...own,
		onOpenChange: (open: boolean) => {
			if (open) onOpen();
			own.onOpenChange(open);
		},
	};
	useCommand(ShowUsage, () => popup.onOpenChange(true));
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger render={<IconButton aria-label={t("title")} data-ai-usage-button="" hierarchy="tertiary" />}>
				<MonitoringIcon />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" sideOffset={4}>
					<Popover.Popup aria-label={t("title")} className={styles.popup}>
						<UsagePanel {...panel} />
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function UsageSheet({ panel, onOpen }: FormProps) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const open = () => {
		onOpen();
		sheet.open("usage");
	};
	useCommand(ShowUsage, open);
	return (
		<>
			<IconButton aria-label={t("title")} data-ai-usage-button="" hierarchy="tertiary" onClick={open}>
				<MonitoringIcon />
			</IconButton>
			{sheet.isOpen("usage") ? (
				<SheetFrame onClose={sheet.close} title={t("title")}>
					<UsagePanel {...panel} />
				</SheetFrame>
			) : null}
		</>
	);
}
