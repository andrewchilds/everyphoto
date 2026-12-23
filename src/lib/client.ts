export type Tag = { id: number; type: string; name: string; auto: number; count: number };
export type Photo = { id: number; taken_at: string; width: number | null; height: number | null; starred: number; video: number; faces?: number[] };
export type Face = { id: number; quality: number; tag_id: number | null; name: string | null; auto: number | null };
export type Geo = { lat: number; lon: number; km: number };

export function parseGeo(v: string | null): Geo | null {
	if (!v) return null;
	const [lat, lon, km] = v.split(',').map(Number);
	return [lat, lon, km].every(Number.isFinite) && km > 0 ? { lat, lon, km } : null;
}

export type PhotoDetail = Photo & {
	lat: number | null;
	lon: number | null;
	/** Where the position came from when it isn't the file's: `manual` or `folder`. */
	geo_src: string | null;
	/** The town the position is in or nearest to. */
	place: string | null;
	path: string;
	taken_src: string;
	size: number;
	online_only: number;
	from_dropbox: boolean;
	/** A video whose file can be played: it is on this Mac, or Dropbox can stream it. */
	playable: boolean;
	text: string;
	tags: (Tag & { confidence: number })[];
	faces: Face[];
	collections: { id: number; name: string }[];
	/** The trip it was taken on, if any. */
	trip: { id: number; name: string } | null;
};
export type Status = {
	counts: { pending: number; done: number; error: number; offline: number; removed: number; doneOnlineOnly: number };
	paused: boolean;
	mode: 'gentle' | 'balanced' | 'fast';
	scanning: boolean;
	current: string | null;
	perMinute: number;
	helperAvailable: boolean;
	faceModelAvailable: boolean;
	lastError: string | null;
};

export const TAG_TYPES = ['person', 'theme', 'object', 'text', 'color'] as const;

export async function api<T>(path: string, body?: unknown, method?: string): Promise<T> {
	const res = await fetch(path, {
		method: method ?? (body === undefined ? 'GET' : 'POST'),
		headers: body === undefined ? undefined : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	if (!res.ok) {
		const detail = await res.json().catch(() => null);
		throw new Error(detail?.message ?? `Request failed (${res.status})`);
	}
	return res.json();
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Resolve a range preset to inclusive from/to dates. Relative presets are computed from today. */
export function rangeDates(range: string, from: string | null, to: string | null): { from?: string; to?: string } {
	const now = new Date();
	if (range === '30d') {
		const d = new Date(now);
		d.setDate(d.getDate() - 30);
		return { from: ymd(d) };
	}
	if (range === '12m') {
		const d = new Date(now);
		d.setFullYear(d.getFullYear() - 1);
		return { from: ymd(d) };
	}
	const year = range.match(/^y(\d{4})$/)?.[1];
	if (year) return { from: `${year}-01-01`, to: `${year}-12-31` };
	if (range === 'custom') return { from: from || undefined, to: to || undefined };
	return {};
}

export function formatDate(iso: string): string {
	const d = new Date(iso);
	if (isNaN(d.getTime())) return iso;
	return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
