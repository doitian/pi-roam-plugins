// The maker of the plugin's names: each is `pi-roam-ui-tweaks.<short>`.

import { plugin } from "@earendil-works/pi-roam/v1";

export const uiTweaksPlugin = plugin("pi-roam-ui-tweaks");

export const messages = uiTweaksPlugin.messages({
	en: {
		toggle: "Toggle terminal pane",
		nextSession: "Next session",
		previousSession: "Previous session",
		title: "Terminal toggle",
	},
});
