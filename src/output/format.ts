const UNITS = ["B", "KB", "MB", "GB", "TB"];

export function bytes(n: number): string {
	let value = n;
	let unit = 0;
	while (value >= 1024 && unit < UNITS.length - 1) {
		value /= 1024;
		unit++;
	}
	const digits = unit === 0 || value >= 100 ? 0 : 1;
	return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
	if (!iso) return "-";
	const then = Date.parse(iso);
	if (Number.isNaN(then)) return "-";
	const seconds = Math.round((now - then) / 1000);
	if (seconds < 0) return "just now";
	if (seconds < 45) return "just now";
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 48) return `${hours}h ago`;
	const days = Math.round(hours / 24);
	if (days < 60) return `${days}d ago`;
	const months = Math.round(days / 30);
	if (months < 24) return `${months}mo ago`;
	return `${Math.round(days / 365)}y ago`;
}

export function clock(iso: string | null | undefined): string {
	if (!iso) return "        ";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "        ";
	return d.toLocaleTimeString("en-GB", { hour12: false });
}

export function number(n: number, digits = 2): string {
	if (Number.isInteger(n)) return String(n);
	return n.toFixed(digits).replace(/\.?0+$/, "");
}
