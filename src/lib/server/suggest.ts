// Trips that could be made from the names of folders: photos with no position of their own, in
// folders named after places ("01_rome", "2013-02-09 tulum vacation"). Each photo is put at the
// place its folder names, and the runs of those away from home that the rules in trips.ts would
// call trips are suggested. Nothing is stored until the user makes one (`makeTrip`), which gives
// the photos those positions, with `geo_src = 'folder'`, and lets the trips be worked out again.
import { basename, dirname, relative, sep } from 'node:path';
import { db, FILE, getSetting, setSetting } from './db';
import { distanceKm, placesNamed } from './places';
import { setPositions } from './positions';
import { possibleTrips, renameTrip, tripCovering, tripSpan, tripSpans } from './trips';
import type { NamedPlace, TripSuggestion } from '../trips';

/** Folders named for what is in them and not for where it was: the name to go by is the one above. */
const GENERIC = /^(photos?|pictures?|pics|images?|jpe?g|raw|originals?|edited|export(ed)?|video|videos|movies|misc|[\d\s._-]*)$/i;
/** With this many places in a suggestion, one this far from the middle of them is looked at again. */
const COHERENT_STOPS = 3;
const COHERENT_KM = 2000;
const COVERS = 4;

type Folder = {
	dir: string;
	/** The folder whose name gave the place: this one, or one above it. */
	named: string;
	/** Photos in it without a position. */
	ids: number[];
	/** The `taken_at` of those with a date from the file, in order. */
	dated: { id: number; at: string }[];
	candidates: NamedPlace[];
	place: NamedPlace | null;
};

/** Every folder with photos that have no position, and the place its name, or one above it, gives. */
function folders(): { byDir: Map<string, Folder>; roots: string[] } {
	const roots = (db.prepare('SELECT path FROM roots').pluck().all() as string[]).sort((a, b) => b.length - a.length);
	const rows = db
		.prepare(`SELECT id, ${FILE}, taken_at, taken_src = 'exif' FROM photos WHERE status = 'done' AND lat IS NULL ORDER BY taken_at, id`)
		.raw()
		.all() as [number, string, string, number][];
	const byDir = new Map<string, Folder>();
	for (const [id, path, at, dated] of rows) {
		const dir = dirname(path);
		let f = byDir.get(dir);
		if (!f) {
			// The names from the photo's folder up to the library folder it is in, the nearest first.
			const root = roots.find((r) => dir === r || dir.startsWith(r + sep));
			let candidates: NamedPlace[] = [];
			let named = dir;
			for (let up = dir; !candidates.length; up = dirname(up)) {
				candidates = placesNamed(basename(up));
				named = up;
				if (!root || up === root || dirname(up) === up) break;
			}
			byDir.set(dir, (f = { dir, named, ids: [], dated: [], candidates, place: candidates[0] ?? null }));
		}
		f.ids.push(id);
		if (dated) f.dated.push({ id, at });
	}
	return { byDir, roots };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/**
 * Towns in different countries share names, and the biggest is not always the one meant. Where
 * the other folders of a run agree on a part of the world, a folder far from it takes the
 * biggest place of its name that is near them, if there is one.
 */
function cohere(run: Folder[]) {
	const placed = run.filter((f) => f.place);
	if (new Set(placed.map((f) => f.place!.label)).size < COHERENT_STOPS) return;
	const lat = median(placed.map((f) => f.place!.lat));
	const lon = median(placed.map((f) => f.place!.lon));
	for (const f of placed) {
		if (distanceKm(f.place!.lat, f.place!.lon, lat, lon) <= COHERENT_KM) continue;
		const nearer = f.candidates.find((c) => distanceKm(c.lat, c.lon, lat, lon) <= COHERENT_KM);
		if (nearer) f.place = nearer;
	}
}

/** The folder that holds all of these, and the nearest one at or above it with a name of its own. */
function shared(dirs: string[], roots: string[]): string | null {
	let top = dirs[0];
	for (const dir of dirs) while (dir !== top && !dir.startsWith(top + sep)) top = dirname(top);
	const root = roots.find((r) => top === r || top.startsWith(r + sep));
	if (!root) return null;
	while (top !== root && GENERIC.test(basename(top))) top = dirname(top);
	return top === root ? null : top;
}

/** "2010 - european vacation" as a trip's name: "European Vacation 2010". */
function title(folder: string, year: string): string {
	const words = basename(folder)
		.split(/[\s_.-]+/)
		.filter((w) => w && !/^\d+$/.test(w) && !GENERIC.test(w))
		.map((w) => (w === w.toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w));
	return [...words, year].join(' ');
}

type Found = TripSuggestion & { folders: Folder[] };

function find(): Found[] {
	const { byDir, roots } = folders();
	const points = [...byDir.values()]
		.filter((f) => f.place)
		.flatMap((f) => f.dated.map((d) => ({ at: d.at, lat: f.place!.lat, lon: f.place!.lon, folder: f })))
		.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
	const trips = tripSpans();
	const dismissed = new Set(JSON.parse(getSetting('trips.dismissed', '[]')) as string[]);
	const out: Found[] = [];
	for (const run of possibleTrips(points)) {
		const start_at = run[0].at;
		const end_at = run[run.length - 1].at;
		// Photos that some of them have GPS for have made this trip already.
		if (trips.some((t) => t.start_at <= end_at && t.end_at >= start_at)) continue;
		const matched = [...new Set(run.map((p) => p.folder))];
		cohere(matched);
		const top = shared(matched.map((f) => f.named), roots);
		const biggest = matched.reduce((a, b) => (b.ids.length > a.ids.length ? b : a));
		// Known by its folder's path below the library folder, like a photo, so that the ones the
		// user turned down stay turned down when the library folder is somewhere else.
		const folder = top ?? biggest.dir;
		const root = roots.find((r) => folder === r || folder.startsWith(r + sep));
		const key = `${root ? relative(root, folder) : folder}|${start_at.slice(0, 10)}`;
		if (dismissed.has(key)) continue;
		// The folders beside them that no place was found for, so that they can be given one.
		const rest = top ? [...byDir.values()].filter((f) => !f.place && (f.dir === top || f.dir.startsWith(top + sep))) : [];
		const all = [...matched, ...rest].sort((a, b) => ((a.dated[0]?.at ?? '9') < (b.dated[0]?.at ?? '9') ? -1 : 1));
		const ids = matched.flatMap((f) => f.dated.map((d) => d.id));
		const base = top ?? dirname(biggest.dir);
		out.push({
			key,
			name: title(top ?? biggest.named, start_at.slice(0, 4)),
			folder: top ?? biggest.dir,
			start_at,
			end_at,
			count: all.reduce((n, f) => n + f.ids.length, 0),
			covers: Array.from({ length: Math.min(COVERS, ids.length) }, (_, i) => ids[Math.floor(((i + 0.5) * ids.length) / Math.min(COVERS, ids.length))]),
			stops: all.map((f) => ({
				dir: f.dir,
				folder: f.dir === base ? basename(f.dir) : f.dir.slice(base.length + 1),
				count: f.ids.length,
				start_at: f.dated[0]?.at ?? null,
				end_at: f.dated.at(-1)?.at ?? null,
				place: f.place
			})),
			folders: all
		});
	}
	return out.sort((a, b) => b.count - a.count || (a.start_at < b.start_at ? 1 : -1));
}

/** The trips that could be made, the ones with the most photos first. */
export function suggestTrips(): TripSuggestion[] {
	return find().map(({ folders: _, ...s }) => s);
}

/** A place for one of a suggestion's folders: the user's in place of the one found, or `null` for none. */
export type StopPlace = { dir: string; lat: number; lon: number } | { dir: string; lat: null };

/**
 * Make a suggested trip: give the photos in its folders their places and work the trips out
 * again. `places` overrides the places found, for the folders it names. Returns the trip's id,
 * or `null` if what came of it isn't a trip (every place taken away, or changed to ones at home).
 */
export function makeTrip(key: string, name: string, places: StopPlace[]): number | null {
	const found = find().find((s) => s.key === key);
	if (!found) throw new Error('That suggestion is no longer there');
	const given = new Map(places.map((p) => [p.dir, p]));
	const before = new Set(tripSpans().map((t) => t.start_at));
	let first: string | undefined;
	db.transaction(() => {
		for (const f of found.folders) {
			const at = given.get(f.dir) ?? f.place;
			if (!at || at.lat == null) continue;
			setPositions(f.ids, at.lat, at.lon, 'folder');
			if (f.dated.length && (!first || f.dated[0].at < first)) first = f.dated[0].at;
		}
	})();
	const trip = first ? tripCovering(first) : null;
	// Named after the folder, unless the photos joined a trip that was there already.
	if (trip != null && name.trim() && !before.has(tripSpan(trip)!.start_at)) renameTrip(trip, name);
	return trip;
}

/** Stop suggesting a trip. */
export function dismissTrip(key: string) {
	const dismissed = new Set(JSON.parse(getSetting('trips.dismissed', '[]')) as string[]);
	dismissed.add(key);
	setSetting('trips.dismissed', JSON.stringify([...dismissed]));
}
