import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, LanIcon } from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { SingBox, SingBoxTile } from "./app.tsx";
import { messages, SingBoxApp } from "./contract.ts";
import { singBox } from "./plugin.ts";

export default defineFacet((_host, self) => {
	appView(self, { id: SingBoxApp, title: messages.message("title"), icon: LanIcon, component: SingBox });
	homePart(self, { slot: "tile", part: singBox.id("tile"), component: SingBoxTile });
	self.contribute(Translations, messages.translations);
});
