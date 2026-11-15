import { homedir } from "node:os";
import { join } from "node:path";

export function configDir(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
	if (platform === "win32") return join(env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "instant");
	return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "instant");
}
