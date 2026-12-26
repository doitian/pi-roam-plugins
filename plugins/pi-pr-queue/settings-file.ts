import type { Static } from "@earendil-works/pi-roam/v1";
import { contribute, type FacetHost, type PiRoamPrincipal, type Self } from "@earendil-works/pi-roam/v1";
import { type ConfigState, configFile, defineConfigFile } from "@earendil-works/pi-roam/v1/server";
import { prQueue } from "./plugin.ts";
import { parseSettings, SettingsInput } from "./settings.ts";

const REPORTER = prQueue.id("settings");
type Input = Static<typeof SettingsInput>;

export const SettingsFile = defineConfigFile({
	name: "ian.prqueue.json",
	format: "jsonc",
	schema: SettingsInput,
	display: { "/org": "present", "/jiraUrl": "present", "/workflow": "present", "/riskReviewers": "present" },
	reporters: [REPORTER],
});

/** The Pi's own fields win over the device policy's. An unreadable layer keeps its last good value. */
function parsed({ layers }: ConfigState<Input, Input>) {
	const [admin, pi] = [layers.admin, layers.pi].map((layer) =>
		layer.kind === "read" ? layer.value : layer.kind === "unreadable" ? layer.held?.value : undefined,
	);
	return parseSettings({ ...admin, ...pi });
}

export function reportSettings(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, REPORTER, (self) => {
		const file = configFile(self, SettingsFile);
		self.on(self.follow(file.attach), ({ value: state }) => {
			file.report({
				generation: state.generation,
				reporter: REPORTER,
				entries: parsed(state).problems.map((problem) => ({ ...problem, status: "not-applied" })),
			});
		});
	});
}

export function followSettings(self: Self<PiRoamPrincipal>) {
	return self.derive([self.follow(configFile(self, SettingsFile).attach)], ([state]) => parsed(state).settings);
}
