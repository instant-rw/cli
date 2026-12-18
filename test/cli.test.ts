import { describe, expect, test } from "bun:test";
import { Command } from "commander";
import { buildProgram, reportError } from "../src/cli";
import { UsageError } from "../src/errors";

function parse(args: string[]) {
	const program = buildProgram();
	let captured: { name: string; args: unknown[]; opts: Record<string, unknown> } | undefined;
	const visit = (cmd: Command) => {
		for (const sub of cmd.commands) {
			if (sub.commands.length === 0 || sub.name() === "env") {
				// replace handlers so nothing runs
			}
			sub.action(function (this: Command, ...a: unknown[]) {
				captured = { name: this.name(), args: a.slice(0, -2), opts: this.optsWithGlobals() };
			});
			visit(sub);
		}
	};
	visit(program);
	program.parse(["bun", "instant", ...args]);
	return captured;
}

describe("argument parsing", () => {
	test("deploy takes a path and flags", () => {
		const r = parse(["deploy", "./site", "--app", "x", "-m", "hi", "--detach", "--json"]);
		expect(r?.name).toBe("deploy");
		expect(r?.args).toEqual(["./site"]);
		expect(r?.opts).toMatchObject({ app: "x", message: "hi", detach: true, json: true });
	});

	test("global flags work before and after the subcommand", () => {
		expect(parse(["--json", "-y", "apps"])?.opts).toMatchObject({ json: true, yes: true });
		expect(parse(["apps", "--api-url", "http://x", "--org", "o"])?.opts).toMatchObject({ apiUrl: "http://x", org: "o" });
	});

	test("env subcommands and the list form", () => {
		expect(parse(["env", "set", "A=1", "B=2", "--secret"])).toMatchObject({ name: "set", args: [["A=1", "B=2"]], opts: { secret: true } });
		expect(parse(["env", "my-site", "--reveal"])).toMatchObject({ name: "env", args: ["my-site"], opts: { reveal: true } });
		expect(parse(["env", "pull"])?.args).toEqual([".env"]);
	});

	test("logs flags", () => {
		expect(parse(["logs", "app", "-f", "-n", "50", "--build", "d1"])).toMatchObject({ args: ["app"], opts: { follow: true, lines: "50", build: "d1" } });
	});

	test("db and apps create", () => {
		expect(parse(["db", "create", "main", "--engine", "postgres", "--connect", "web"])).toMatchObject({ args: ["main"], opts: { engine: "postgres", connect: "web" } });
		expect(parse(["apps", "create", "--repo", "a/b", "--root-dir", "x"])?.opts).toMatchObject({ repo: "a/b", rootDir: "x" });
	});

	test("db public takes a database and a state", () => {
		expect(parse(["db", "public", "main", "on"])).toMatchObject({ name: "public", args: ["main", "on"] });
		expect(parse(["db", "public", "main"])?.args).toEqual(["main"]);
	});

	test("buckets create takes a region", () => {
		expect(parse(["buckets", "create", "uploads", "--region", "ams", "--public"])).toMatchObject({ args: ["uploads"], opts: { region: "ams", public: true } });
	});

	test("mcp install takes a client", () => {
		expect(parse(["mcp", "install", "cursor", "--print"])).toMatchObject({ name: "install", args: ["cursor"], opts: { print: true } });
	});

	test("usage mistakes exit with 2, failures with 1", () => {
		const program = buildProgram();
		program.configureOutput({ writeErr: () => {}, writeOut: () => {} });
		for (const sub of program.commands) sub.configureOutput({ writeErr: () => {}, writeOut: () => {} });
		let error: unknown;
		try {
			program.parse(["bun", "instant", "db", "create", "x"]);
		} catch (e) {
			error = e;
		}
		expect(reportError(error, false)).toBe(2);
		expect(reportError(new UsageError("bad"), true)).toBe(2);
		expect(reportError(new Error("boom"), true)).toBe(1);
	});
});
