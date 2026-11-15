import pkg from "../package.json" with { type: "json" };

export const VERSION: string = pkg.version;
export const DEFAULT_API_URL = "https://api.instant.rw";
export const GITHUB_REPO = "instant-rw/cli";
export const NPM_PACKAGE = "instant-cloud";
