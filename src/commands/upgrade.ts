import type { Command } from "commander";
import { Ui } from "../output/ui";
import { compareVersions, isStandalone, latestVersion, upgradeStandalone } from "../update";
import { NPM_PACKAGE, VERSION } from "../version";
import { examples } from "./help";

export function registerUpgrade(program: Command): void {
	examples(program.command("upgrade").description("Update instant to the latest version"), ["instant upgrade"]).action(async (_o, cmd: Command) => {
		const opts = cmd.optsWithGlobals<{ json?: boolean }>();
		const ui = new Ui({ json: Boolean(opts.json), yes: true });
		const standalone = isStandalone();
		if (!standalone) {
			const command = `npm i -g ${NPM_PACKAGE}@latest`;
			if (ui.json) return ui.data({ installedWith: "npm", command });
			ui.log(`Installed through npm. Run: ${command}`);
			return;
		}
		const latest = await latestVersion(true);
		if (compareVersions(VERSION, latest) >= 0) {
			if (ui.json) return ui.data({ current: VERSION, latest, upgraded: false });
			ui.log(`Already on the latest version (${VERSION}).`);
			return;
		}
		ui.log(`Upgrading ${VERSION} -> ${latest}...`);
		await upgradeStandalone(latest);
		if (ui.json) return ui.data({ current: VERSION, latest, upgraded: true });
		ui.log(`Upgraded to ${latest}.`);
	});
}
