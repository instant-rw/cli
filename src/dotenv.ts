export interface DotenvResult {
	values: Record<string, string>;
	order: string[];
}

const KEY_LINE = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*=[ \t]*/ym;
const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" };

function closingQuote(src: string, from: number, quote: string): number {
	for (let k = from; k < src.length; k++) {
		if (quote === '"' && src[k] === "\\") k++;
		else if (src[k] === quote) return k;
	}
	return -1;
}

function nextLine(src: string, from: number): number {
	const nl = src.indexOf("\n", from);
	return nl === -1 ? src.length : nl + 1;
}

/** Parses dotenv text: `export` prefixes, single and double quotes, escapes inside double quotes, multi-line quoted values, inline comments after unquoted values. */
export function parseDotenv(text: string): DotenvResult {
	const values: Record<string, string> = {};
	const order: string[] = [];
	const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
	let i = 0;

	while (i < src.length) {
		KEY_LINE.lastIndex = i;
		const match = KEY_LINE.exec(src);
		if (!match) {
			i = nextLine(src, i);
			continue;
		}
		const key = match[1] as string;
		const valueStart = KEY_LINE.lastIndex;
		const quote = src[valueStart];
		let value: string;
		let next: number;

		const close = quote === '"' || quote === "'" ? closingQuote(src, valueStart + 1, quote) : -1;
		if (close !== -1) {
			const raw = src.slice(valueStart + 1, close);
			value = quote === '"' ? raw.replace(/\\([nrt"\\])/g, (_, ch: string) => ESCAPES[ch] ?? ch) : raw;
			next = nextLine(src, close);
		} else {
			const lineEnd = src.indexOf("\n", valueStart);
			const end = lineEnd === -1 ? src.length : lineEnd;
			value = src.slice(valueStart, end).replace(/\s+#.*$/, "").trim();
			next = nextLine(src, valueStart);
		}
		if (!(key in values)) order.push(key);
		values[key] = value;
		i = next;
	}
	return { values, order };
}

function needsQuotes(value: string): boolean {
	return value === "" || /[\s#"'\\$`=]/.test(value) || value.includes("\n");
}

export function serializeDotenv(entries: Array<[string, string]>): string {
	const lines = entries.map(([key, value]) => {
		if (!needsQuotes(value)) return `${key}=${value}`;
		const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r");
		return `${key}="${escaped}"`;
	});
	return `${lines.join("\n")}\n`;
}
