const url = process.argv[2] ?? process.env.INSTANT_OPENAPI_URL ?? "https://api.instant.rw/v1/openapi.json";
const res = await fetch(url);
if (!res.ok) {
	console.error(`GET ${url} answered ${res.status}`);
	process.exit(1);
}
const doc = (await res.json()) as { openapi?: string; paths?: Record<string, unknown> };
if (!doc.openapi || !doc.paths) {
	console.error(`${url} is not an OpenAPI document`);
	process.exit(1);
}
await Bun.write("src/api/openapi.json", `${JSON.stringify(doc, null, "\t")}\n`);
console.log(`Wrote src/api/openapi.json (${Object.keys(doc.paths).length} paths) from ${url}`);
export {};
