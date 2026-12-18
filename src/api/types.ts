export interface Discovery {
	name: string;
	version: string;
	openapi: string;
	mcp: string;
	dashboard: string;
	oauth: { issuer: string; cliClientId: string; apiResource: string };
}

export interface Me {
	user: { id: string; name: string; email: string };
	organization: { id: string; name: string; slug: string; role: string } | null;
	access: "read" | "write";
	credential: { type: "oauth" | "token"; client: string | null; boundToOrganization: boolean };
	dashboardUrl?: string;
}

export interface Organization {
	id: string;
	name: string;
	slug: string;
	role: string;
	current?: boolean;
}

export interface Failure {
	reason: string;
	message: string;
}

export interface Deployment {
	id: string;
	appId: string;
	status: "queued" | "building" | "deploying" | "active" | "unhealthy" | "failed" | "cancelled" | "superseded" | (string & {});
	source: "git" | "upload" | (string & {});
	commit: { sha: string | null; message: string | null; author: string | null; branch: string | null } | null;
	createdAt: string;
	finishedAt: string | null;
	failure: Failure | null;
	dashboardUrl: string;
	serving?: boolean;
}

export interface Domain {
	id?: string;
	hostname: string;
	type: "subdomain" | "custom" | (string & {});
	primary: boolean;
	verified: boolean;
	certificate: string | null;
	verificationError?: string | null;
}

export interface App {
	id: string;
	name: string;
	slug: string;
	url: string | null;
	status: string;
	source: "github" | "upload" | (string & {});
	repository: { fullName: string; branch: string } | null;
	region: { code: string; name: string } | null;
	compute: { vcpu: number; memoryMb: number; replicas: number };
	autoDeploy?: boolean;
	activeDeploymentId: string | null;
	latestDeployment: Deployment | null;
	domains?: Domain[];
	dashboardUrl?: string;
	createdAt: string;
	updatedAt: string;
}

export interface LogLine {
	id?: string;
	timestamp: string;
	source?: string;
	level: string;
	message: string;
	cursor?: string;
}

export interface Upload {
	id: string;
	url: string;
	method: "PUT";
	headers: Record<string, string>;
	expiresAt: string;
}

export interface FixSuggestion {
	pluginId: string;
	title: string;
	description: string;
	kind: "auto" | "manual";
	matchedSnippet?: string;
	steps: string[];
	alreadyApplied?: boolean;
	action: { type: "set_env"; variables: Array<{ key: string; value: string | null; isSecret: boolean; hint: string | null }> } | null;
}

export interface Variable {
	key: string;
	value: string | null;
	secret: boolean;
}

export interface Database {
	id: string;
	name: string;
	engine: "postgres" | "mysql" | "redis" | (string & {});
	version: string | null;
	status: string;
	size: { vcpu: number; memoryMb: number; storageMb: number };
	region: { code: string; name: string } | null;
	host: string | null;
	port: number | null;
	/** Whether the database has an address reachable from the internet. */
	publicAccess: boolean;
	/** Only set while public access is on. */
	publicHost: string | null;
	publicPort: number | null;
	lastError: string | null;
	createdAt: string;
	dashboardUrl: string;
}

export interface DatabaseCredentials {
	DATABASE_URL: string;
	DATABASE_HOST: string;
	DATABASE_PORT: string;
	/** The DATABASE_PUBLIC_* values exist only while public access is on. */
	DATABASE_PUBLIC_URL?: string;
	DATABASE_PUBLIC_HOST?: string;
	DATABASE_PUBLIC_PORT?: string;
	DATABASE_NAME: string;
	DATABASE_USER: string;
	DATABASE_PASSWORD: string;
}

export interface DatabaseTunnel {
	/** A single-use wss:// address that carries one connection to the database. */
	url: string;
	expiresAt: string;
}

export interface QueryResult {
	columns: string[];
	rows: unknown[][] | Array<Record<string, unknown>>;
	rowCount: number;
	truncated: boolean;
}

export interface Bucket {
	id: string;
	name: string;
	status: string;
	public: boolean;
	bytes: number;
	objects: number;
	lastError: string | null;
	createdAt: string;
	dashboardUrl: string;
}

export interface DnsRecord {
	type: string;
	name: string;
	fullName?: string;
	value: string;
	found?: boolean;
}

export interface MetricSeries {
	latest: number;
	average: number;
	peak: number;
	points: Array<{ at: string; value: number }>;
}

export interface Metrics {
	app: { id: string; slug: string };
	window: string;
	running: boolean;
	limits?: { cpuCores: number; memoryMb: number; replicas: number };
	[series: string]: unknown;
}
