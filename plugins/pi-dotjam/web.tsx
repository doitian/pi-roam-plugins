import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, ImageIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { DotJam, DotJamTile, OpenApp } from "./app.tsx";
import { Board, DotJamApp, messages } from "./contract.ts";
import { dotjam } from "./plugin.ts";

export default defineFacet((_host, self) => {
	appView(self, { id: DotJamApp, title: messages.message("title"), icon: ImageIcon, component: DotJam });
	homePart(self, { slot: "tile", part: dotjam.id("tile"), component: DotJamTile });
	// No view: the coding app lists what has one in its sidebar and offers it as a session's tab.
	thingPage(self, Board, {
		title: messages.message("title"),
		icon: ImageIcon,
		views: [],
		settings: { component: OpenApp },
	});
	self.contribute(Translations, messages.translations);
});
