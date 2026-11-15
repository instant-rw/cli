import type { Command } from "commander";
import type { DnsRecord, Domain } from "../api/types";
import { createContext, type Context } from "../context";
import { c, status } from "../output/colors";
import { table } from "../output/table";
import { examples } from "./help";

interface DomainResult {
	domain: Domain;
	records: DnsRecord[] | { records?: DnsRecord[] } | null;
}

export function extractRecords(records: DomainResult["records"]): DnsRecord[] {
	if (!records) return [];
	return Array.isArray(records) ? records : (records.records ?? []);
}

function printDomain(ctx: Context, domain: Domain): void {
	ctx.ui.log(`${c.bold(domain.hostname)}  ${domain.verified ? c.green("DNS verified") : c.yellow("waiting for DNS")}  certificate: ${status(domain.certificate)}`);
	if (domain.verificationError) ctx.ui.log(c.dim(domain.verificationError));
}

function printRecords(ctx: Context, records: DnsRecord[]): void {
	if (records.length === 0) return;
	ctx.ui.log(table(["Type", "Name", "Value", ""], records.map((r) => [r.type, r.fullName ?? r.name, r.value, r.found === undefined ? "" : r.found ? c.green("found") : c.yellow("missing")]), { maxCell: 90 }));
}

export function registerDomains(program: Command): void {
	const domains = examples(program.command("domains").description("List an app's domains").argument("[app]"), ["instant domains", "instant domains add www.example.com"]).action(
		async (app: string | undefined, _o, cmd: Command) => {
			const ctx = await createContext(cmd);
			const res = await ctx.api.call<{ items: Domain[] }>("GET /apps/{app}/domains", { params: { app: ctx.resolveApp(app) } });
			if (ctx.ui.json) return ctx.ui.data(res);
			ctx.ui.log(table(["Hostname", "Type", "DNS", "Certificate"], res.items.map((d) => [d.hostname + (d.primary ? c.dim(" (primary)") : ""), d.type, d.verified ? c.green("verified") : c.yellow("pending"), status(d.certificate)])));
		},
	);

	examples(domains.command("add").description("Add a custom domain and show the DNS records to create").argument("<hostname>"), [
		"instant domains add www.example.com --app my-site",
	]).action(async (hostname: string, _o, cmd: Command) => {
		const ctx = await createContext(cmd);
		const res = await ctx.api.call<DomainResult>("POST /apps/{app}/domains", { params: { app: ctx.resolveApp() }, body: { hostname } });
		if (ctx.ui.json) return ctx.ui.data(res);
		printDomain(ctx, res.domain);
		ctx.ui.log("\nCreate these records at your DNS provider:\n");
		printRecords(ctx, extractRecords(res.records));
		ctx.ui.hint(`\nInstant checks every minute and issues HTTPS once they resolve. Check now with \`instant domains check ${hostname}\`.`);
	});

	examples(domains.command("check").description("Check a domain's DNS records now").argument("<hostname>"), ["instant domains check www.example.com"]).action(
		async (hostname: string, _o, cmd: Command) => {
			const ctx = await createContext(cmd);
			const res = await ctx.api.call<DomainResult | Domain>("POST /domains/{hostname}/verify", { params: { hostname } });
			if (ctx.ui.json) return ctx.ui.data(res);
			const domain = "domain" in res ? res.domain : res;
			printDomain(ctx, domain);
			const records = "records" in res ? extractRecords(res.records) : [];
			if (!domain.verified && records.length) {
				ctx.ui.log();
				printRecords(ctx, records);
			}
		},
	);
}
