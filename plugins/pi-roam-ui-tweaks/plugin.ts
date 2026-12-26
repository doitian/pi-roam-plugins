// The maker of the plugin's names: each is `pi-roam-ui-tweaks.<short>`.

import { bool, plugin } from "@earendil-works/pi-roam/v1";

export const uiTweaksPlugin = plugin("pi-roam-ui-tweaks");

/** Whether a terminal whose program exits successfully (code 0) closes itself, for every page of the person. */
export const CloseOnSuccess = uiTweaksPlugin.preference<boolean>("close-on-success", {
	version: 1,
	schema: bool(),
	default: true,
});

export const messages = uiTweaksPlugin.messages({
	en: {
		toggle: "Toggle terminal pane",
		toggleFiles: "Toggle files pane",
		toggleChanges: "Toggle changes pane",
		nextSession: "Next session",
		previousSession: "Previous session",
		title: "Terminal toggle",
		terminalsGroup: "Terminals",
		closeOnSuccess: "Close terminal on success",
		closeOnSuccessHint:
			"Close a terminal when its program exits with code 0 (as Ctrl+D in its shell). An exit with another code leaves it in the list to read.",
		terminalFont: "Terminal font",
		fontFamily: "Font family",
		fontPlaceholder: "CartographCF Nerd Font",
		fontReset: "Reset",
		fontHint:
			"A font installed on this device, or several separated by commas (a Nerd Font draws the terminal's symbols). Saved on this device only; empty uses Pi Roam's own font.",
	},
});
