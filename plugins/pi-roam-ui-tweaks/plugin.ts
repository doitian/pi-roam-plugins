// The maker of the plugin's names: each is `pi-roam-ui-tweaks.<short>`.

import { plugin } from "@earendil-works/pi-roam/v1";

export const uiTweaksPlugin = plugin("pi-roam-ui-tweaks");

export const messages = uiTweaksPlugin.messages({
	en: {
		toggle: "Toggle terminal pane",
		nextSession: "Next session",
		previousSession: "Previous session",
		title: "Terminal toggle",
		terminalFont: "Terminal font",
		fontFamily: "Font family",
		fontPlaceholder: "CartographCF Nerd Font",
		fontReset: "Reset",
		fontHint:
			"A font installed on this device, or several separated by commas (a Nerd Font draws the terminal's symbols). Saved on this device only; empty uses Pi Roam's own font.",
	},
});
