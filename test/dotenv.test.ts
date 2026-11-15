import { describe, expect, test } from "bun:test";
import { parseDotenv, serializeDotenv } from "../src/dotenv";

describe("dotenv", () => {
	test("parses plain, export, quoted and commented values", () => {
		const { values, order } = parseDotenv(
			[
				"# comment",
				"A=1",
				"export B=two words",
				'C="quoted # not a comment"',
				"D='single $HOME'",
				"E=value # trailing comment",
				'F="line1\\nline2"',
				"G=",
				"H=a=b=c",
				"",
			].join("\n"),
		);
		expect(values).toEqual({ A: "1", B: "two words", C: "quoted # not a comment", D: "single $HOME", E: "value", F: "line1\nline2", G: "", H: "a=b=c" });
		expect(order).toEqual(["A", "B", "C", "D", "E", "F", "G", "H"]);
	});

	test("parses multi-line quoted values and CRLF", () => {
		const { values } = parseDotenv('KEY="-----BEGIN\r\nabc\r\n-----END"\r\nNEXT=1\r\n');
		expect(values.KEY).toBe("-----BEGIN\nabc\n-----END");
		expect(values.NEXT).toBe("1");
	});

	test("later duplicates win", () => {
		expect(parseDotenv("A=1\nA=2").values.A).toBe("2");
	});

	test("serialize round-trips tricky values", () => {
		const entries: Array<[string, string]> = [
			["PLAIN", "abc"],
			["SPACES", "a b"],
			["HASH", "x#y"],
			["QUOTE", 'say "hi"'],
			["NEWLINE", "a\nb"],
			["BACKSLASH", "c:\\dir"],
			["EMPTY", ""],
		];
		expect(Object.entries(parseDotenv(serializeDotenv(entries)).values)).toEqual(entries);
	});
});
