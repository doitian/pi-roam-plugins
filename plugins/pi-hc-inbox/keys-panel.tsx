// The inbox's keys, as they are in effect: a person may have changed them.

import { type Command, useCommandKeys, useMessages, useMessageText } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { LISTED, PickChoice } from "./commands.ts";
import { messages } from "./messages.ts";
import { c } from "./web-shared.ts";

function KeyRow({ command }: { readonly command: Command<unknown> }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const key = useCommandKeys(command);
	return (
		<div className={c("hci-key-row")}>
			<dt>{text(command.title)}</dt>
			<dd>
				{key === null ? (
					<span className={c("hci-muted")}>{t("keysMenu")}</span>
				) : (
					<kbd className={c("hci-kbd")}>{command.id === PickChoice.id && key === "1" ? "1 – 9" : key}</kbd>
				)}
			</dd>
		</div>
	);
}

export function KeysPanel({ onClose }: { readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const close = useRef<HTMLButtonElement | null>(null);
	useEffect(() => close.current?.focus({ preventScroll: true }), []);
	return (
		<div className={c("hci-keys")} role="dialog" aria-label={t("keysTitle")}>
			<div className={c("hci-keys-head")}>
				<span className={c("hci-card-title")}>{t("keysTitle")}</span>
				<button ref={close} type="button" className={c("hci-btn hci-btn-small")} onClick={onClose}>
					{t("keysClose")}
				</button>
			</div>
			<dl className={c("hci-keys-list")}>
				{LISTED.map((command) => (
					<KeyRow key={command.id} command={command as Command<unknown>} />
				))}
			</dl>
		</div>
	);
}
