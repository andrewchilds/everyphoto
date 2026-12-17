// Trips: stretches of time spent away from home, worked out from the photos that have a position:
// from GPS, or one the user gave them (positions.ts, suggest.ts). A trip is stored as the time
// from its first photo to its last, so photos without a position taken in between belong to it too.
import { db, getSetting, setSetting } from './db';
import { distanceKm, placeAt, type Place } from './places';
import type { Trip } from '../trips';

/** Part of the signature below: raise it when a change here should make every library recompute. */
const VERSION = 1;

/** Photos this close to a home are at home. */
const HOME_KM = 50;
/** A trip is at least this long, unless it went at least DAY_TRIP_KM from home. */
const MIN_HOURS = 18;
const DAY_TRIP_KM = 150;
const MIN_PHOTOS = 4;
/** Days without a located photo that end a trip: GAP_DAYS if the next one is somewhere else, MAX_GAP_DAYS anyway. */
const GAP_DAYS = 5;
const MAX_GAP_DAYS = 21;
const SAME_PLACE_KM = 100;
/** Photos at home in the middle of a trip are ignored when getting there and back would have taken this speed. */
const STRAY_KMH = 100;

/** Size in degrees of the grid cells that homes are looked for in. */
const CELL = 0.5;
/** Home in a given month goes by the months this far either side of it, so that it follows a move. */
const WINDOW_MONTHS = 12;
/** Home is somewhere with photos in at least this many different months. */
const HOME_MONTHS = 3;
/** A second place counts as home too with this many months in the window, and half as many as the first. */
const SECOND_HOME_MONTHS = 8;

const HOUR = 3600e3;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type Point = {
	at: string;
	t: number;
	month: number;
	lat: number;
	lon: number;
	far: number;
	/** Whether the position was read from the file. Only those say where home is. */
	gps: boolean;
	/** What a point that isn't a photo's stands for (`possibleTrips`). */
	item?: unknown;
};
type Base = { lat: number; lon: number };
type Found = { start_at: string; end_at: string; name: string; places: string[] };

// Only dates read from the file: one guessed from the file's name or modification time can put
// a photo from a trip in the middle of a week at home. 0,0 is what some cameras write for "unknown".
const LOCATED = "status = 'done' AND lat IS NOT NULL AND taken_src = 'exif' AND NOT (lat = 0 AND lon = 0)";

const point = (at: string, lat: number, lon: number, gps: boolean, item?: unknown): Point => ({
	at,
	t: Date.parse(`${at}Z`),
	month: Number(at.slice(0, 4)) * 12 + Number(at.slice(5, 7)) - 1,
	lat,
	lon,
	far: Infinity,
	gps,
	item
});

function loadPoints(): Point[] {
	const rows = db
		.prepare(
			`SELECT taken_at, lat, lon, geo_src IS NULL FROM photos
			 WHERE ${LOCATED} ORDER BY taken_at, id`
		)
		.raw()
		.all() as [string, number, number, number][];
	return rows.map(([at, lat, lon, gps]) => point(at, lat, lon, !!gps));
}

/**
 * Where home was in a given month: the places the photos keep coming back to. What marks a home
 * is photos in many different months, not many photos or many days, so three weeks away in a
 * year of few photos doesn't pass for one. Returns none when nowhere has enough months. Positions
 * that were given to photos are left out: a guess at where a folder was taken mustn't move home.
 */
function homeFinder(all: Point[]): (month: number) => Base[] {
	const points = all.filter((p) => p.gps);
	type Cell = { y: number; x: number; months: Set<number>; n: number; lat: number; lon: number; around: Cell[] };
	const cells = new Map<string, Cell>();
	for (const p of points) {
		const y = Math.floor(p.lat / CELL);
		const x = Math.floor(p.lon / CELL);
		let c = cells.get(`${y}:${x}`);
		if (!c) cells.set(`${y}:${x}`, (c = { y, x, months: new Set(), n: 0, lat: 0, lon: 0, around: [] }));
		c.months.add(p.month);
		c.n++;
		c.lat += p.lat;
		c.lon += p.lon;
	}
	// A home on the edge of a cell has its months spread over the cells next to it, so a cell is
	// scored by the months it and its neighbours have between them.
	const candidates: Cell[] = [];
	for (const c of cells.values()) {
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				const near = cells.get(`${c.y + dy}:${c.x + dx}`);
				if (near) c.around.push(near);
			}
		}
		const all = new Set<number>();
		for (const near of c.around) for (const m of near.months) all.add(m);
		if (all.size >= HOME_MONTHS) candidates.push(c);
	}

	function bases(lo: number, hi: number): Base[] {
		const scored = candidates
			.map((c) => {
				let around = 0;
				let own = 0;
				if (lo === -Infinity) {
					const all = new Set<number>();
					for (const near of c.around) for (const m of near.months) all.add(m);
					around = all.size;
					own = c.months.size;
				} else {
					for (let m = lo; m <= hi; m++) {
						if (c.around.some((near) => near.months.has(m))) around++;
						if (c.months.has(m)) own++;
					}
				}
				return { c, around, own };
			})
			.filter((s) => s.around >= HOME_MONTHS)
			.sort((a, b) => b.around - a.around || b.own - a.own || b.c.n - a.c.n);
		const out: Base[] = [];
		for (const s of scored) {
			const base = { lat: s.c.lat / s.c.n, lon: s.c.lon / s.c.n };
			if (out.length) {
				if (s.own < Math.max(SECOND_HOME_MONTHS, scored[0].around / 2)) continue;
				if (out.some((b) => distanceKm(b.lat, b.lon, base.lat, base.lon) <= HOME_KM)) continue;
			}
			out.push(base);
		}
		return out;
	}

	let overall: Base[] | undefined;
	const byMonth = new Map<number, Base[]>();
	return (month) => {
		let found = byMonth.get(month);
		if (!found) {
			found = bases(month - WINDOW_MONTHS, month + WINDOW_MONTHS);
			// Too few photos around then to tell: go by the whole library.
			if (!found.length) found = overall ??= bases(-Infinity, Infinity);
			byMonth.set(month, found);
		}
		return found;
	};
}

/** The runs of photos taken away from home, each one a candidate trip. */
function awayRuns(points: Point[], home: (month: number) => Base[]): Point[][] {
	const runs: Point[][] = [];
	let run: Point[] = [];
	const flush = () => {
		if (run.length) runs.push(run);
		run = [];
	};
	// Set by photos at home; the next photo away decides whether they ended the run.
	let wasHome = false;
	for (const p of points) {
		for (const b of home(p.month)) p.far = Math.min(p.far, distanceKm(p.lat, p.lon, b.lat, b.lon));
		if (p.far <= HOME_KM) {
			wasHome = true;
			continue;
		}
		const prev = run.at(-1);
		if (prev) {
			const hours = Math.max((p.t - prev.t) / HOUR, 0.01);
			// Home and back faster than anyone travels: the photos at home were someone else's, or
			// misdated, and the trip goes on.
			const stray = (2 * Math.min(prev.far, p.far)) / hours > STRAY_KMH;
			const apart = distanceKm(prev.lat, prev.lon, p.lat, p.lon) > SAME_PLACE_KM;
			if ((wasHome && !stray) || hours > MAX_GAP_DAYS * 24 || (hours > GAP_DAYS * 24 && apart)) flush();
		}
		wasHome = false;
		run.push(p);
	}
	flush();
	return runs;
}

/** Whether a run is a trip: long enough to have stayed the night, or a day out a long way away. */
function isTrip(run: Point[]): boolean {
	if (run.length < MIN_PHOTOS) return false;
	const far = Math.max(...run.map((p) => p.far));
	return run[run.length - 1].t - run[0].t >= MIN_HOURS * HOUR || (far !== Infinity && far >= DAY_TRIP_KM);
}

const unique = <T>(items: T[]) => [...new Set(items)];
const pair = (names: string[]) => names.join(' & ');

/**
 * What to call a trip, without the year, and the towns it stopped in. A day counts for the place
 * most of its photos were taken in, so that a town driven through doesn't get into the name.
 */
function describe(run: Point[], homeCountry: string | null): { title: string; places: string[] } {
	const days = new Map<string, Map<string, { place: Place; n: number }>>();
	for (const p of run) {
		const place = placeAt(p.lat, p.lon);
		if (!place) continue;
		const date = p.at.slice(0, 10);
		let day = days.get(date);
		if (!day) days.set(date, (day = new Map()));
		const tally = day.get(place.key);
		if (tally) tally.n++;
		else day.set(place.key, { place, n: 1 });
	}
	// Stops in the order they were reached, with the days spent at each.
	const stops = new Map<string, { place: Place; days: number }>();
	for (const day of days.values()) {
		const { place } = [...day.values()].reduce((a, b) => (b.n > a.n ? b : a));
		const stop = stops.get(place.key);
		if (stop) stop.days++;
		else stops.set(place.key, { place, days: 1 });
	}
	let visited = [...stops.values()];
	if (!visited.length) return { title: 'Trip', places: [] };
	const places = unique(visited.map((s) => s.place.city));
	// Abroad, the part of the way that was still in the home country isn't worth naming.
	if (visited.some((s) => s.place.countryCode !== homeCountry)) visited = visited.filter((s) => s.place.countryCode !== homeCountry);
	const longest = [...visited].sort((a, b) => b.days - a.days);
	const countries = unique(longest.map((s) => s.place.country));
	const cities = unique(longest.map((s) => s.place.city));
	const regions = unique(longest.map((s) => s.place.region));

	let title: string;
	if (countries.length >= 3) {
		const continents = unique(longest.map((s) => s.place.continent));
		title = continents.length === 1 && continents[0] ? continents[0] : `${countries[0]}, ${countries[1]} & more`;
	} else if (countries.length === 2) title = pair(countries);
	else if (cities.length <= 2) title = pair(cities);
	else if (regions.length === 1 && regions[0]) title = regions[0];
	else if (longest[0].place.countryCode !== homeCountry) title = countries[0];
	else if (regions.length === 2 && regions.every((r) => r)) title = pair(regions as string[]);
	else title = `${cities[0]}, ${cities[1]} & more`;
	return { title, places };
}

function findTrips(): { trips: Found[]; homes: string[] } {
	const points = loadPoints();
	const home = homeFinder(points);
	const homePlace = (month: number) => home(month).map((b) => placeAt(b.lat, b.lon));
	// Every place that was home at some point, the latest first.
	const homes: string[] = [];
	for (let i = points.length - 1; i >= 0; i--) {
		if (points[i + 1]?.month === points[i].month) continue;
		for (const place of homePlace(points[i].month)) if (place && !homes.includes(place.city)) homes.push(place.city);
	}

	const trips = awayRuns(points, home)
		.filter(isTrip)
		.map((run) => {
			const first = run[0];
			const { title, places } = describe(run, homePlace(first.month)[0]?.countryCode ?? null);
			return { start_at: first.at, end_at: run[run.length - 1].at, title, places };
		});
	// Two trips to the same place in a year are told apart by their months.
	const name = (t: (typeof trips)[number], month: boolean) =>
		`${t.title}${month ? `, ${MONTHS[Number(t.start_at.slice(5, 7)) - 1]}` : ''} ${t.start_at.slice(0, 4)}`;
	const taken = new Map<string, number>();
	for (const t of trips) taken.set(name(t, false), (taken.get(name(t, false)) ?? 0) + 1);
	return {
		trips: trips.map((t) => ({
			start_at: t.start_at,
			end_at: t.end_at,
			places: t.places,
			name: name(t, taken.get(name(t, false))! > 1)
		})),
		homes
	};
}

/**
 * Which of these would be trips if photos were taken at them: the runs away from home, by the
 * rules above, of positions that no photo has yet. `at` is a `taken_at`, and they come in order.
 */
export function possibleTrips<T extends { at: string; lat: number; lon: number }>(items: T[]): T[][] {
	const home = homeFinder(loadPoints());
	return awayRuns(
		items.map((item) => point(item.at, item.lat, item.lon, false, item)),
		home
	)
		.filter(isTrip)
		.map((run) => run.map((p) => p.item as T));
}

type Row = { id: number; start_at: string; end_at: string; name: string; custom_name: string | null; places: string; hidden: number };

/**
 * Bring the trips table up to date with the photos, if they have changed since it was made.
 * A trip that overlaps one already in the table takes over its row, so the ids in links, the
 * names the user has given and the trips they have hidden survive photos being added.
 */
function refreshTrips() {
	const signature = [
		VERSION,
		...(db.prepare(`SELECT COUNT(*), TOTAL(lat), TOTAL(lon), TOTAL(id) FROM photos WHERE ${LOCATED}`).raw().get() as number[])
	].join('|');
	if (getSetting('trips.signature', '') === signature) return;

	const { trips, homes } = findTrips();
	db.transaction(() => {
		const old = db.prepare('SELECT id, start_at, end_at FROM trips').all() as Pick<Row, 'id' | 'start_at' | 'end_at'>[];
		const overlap = (a: { start_at: string; end_at: string }, b: { start_at: string; end_at: string }) =>
			Math.min(Date.parse(a.end_at), Date.parse(b.end_at)) - Math.max(Date.parse(a.start_at), Date.parse(b.start_at));
		const kept = new Set<number>();
		const update = db.prepare('UPDATE trips SET start_at = ?, end_at = ?, name = ?, places = ? WHERE id = ?');
		const insert = db.prepare('INSERT INTO trips(start_at, end_at, name, places) VALUES(?, ?, ?, ?)');
		for (const t of trips) {
			let match: (typeof old)[number] | undefined;
			for (const o of old) {
				if (kept.has(o.id) || overlap(t, o) < 0) continue;
				if (!match || overlap(t, o) > overlap(t, match)) match = o;
			}
			const places = JSON.stringify(t.places);
			if (match) {
				kept.add(match.id);
				update.run(t.start_at, t.end_at, t.name, places, match.id);
			} else insert.run(t.start_at, t.end_at, t.name, places);
		}
		const drop = db.prepare('DELETE FROM trips WHERE id = ?');
		for (const o of old) if (!kept.has(o.id)) drop.run(o.id);
		setSetting('trips.homes', JSON.stringify(homes));
		setSetting('trips.signature', signature);
	})();
}

const IN_TRIP = "FROM photos WHERE status = 'done' AND taken_at BETWEEN ? AND ?";

/**
 * The trips, latest first, each with its photo count and the ids of up to `covers` photos from
 * across it, in the order they were taken. Without `hidden`, the ones the user has said are not
 * trips are left out; with it, only those are given.
 */
export function listTrips(covers = 4, hidden = false): Trip[] {
	refreshTrips();
	const rows = db.prepare('SELECT * FROM trips WHERE hidden = ? ORDER BY start_at DESC').all(hidden ? 1 : 0) as Row[];
	const count = db.prepare(`SELECT COUNT(*) ${IN_TRIP}`).pluck();
	const all = db.prepare(`SELECT id ${IN_TRIP} ORDER BY taken_at, id`).pluck();
	return rows.map((r) => {
		const ids = covers ? (all.all(r.start_at, r.end_at) as number[]) : [];
		const n = covers ? ids.length : (count.get(r.start_at, r.end_at) as number);
		const shown = Math.min(covers, n);
		return {
			id: r.id,
			name: r.custom_name ?? r.name,
			auto_name: r.name,
			start_at: r.start_at,
			end_at: r.end_at,
			places: JSON.parse(r.places) as string[],
			count: n,
			covers: Array.from({ length: shown }, (_, i) => ids[Math.floor(((i + 0.5) * n) / shown)])
		};
	});
}

/** The towns counted as home, the latest first. Empty when the photos don't show one. */
export function tripHomes(): string[] {
	return JSON.parse(getSetting('trips.homes', '[]')) as string[];
}

/** The trip that takes in a time, hidden or not, once the trips are up to date. */
export function tripCovering(taken_at: string): number | null {
	refreshTrips();
	return (db.prepare('SELECT id FROM trips WHERE ? BETWEEN start_at AND end_at').pluck().get(taken_at) as number | undefined) ?? null;
}

/** Every trip's first and last moments, hidden ones too. */
export function tripSpans(): { start_at: string; end_at: string }[] {
	refreshTrips();
	return db.prepare('SELECT start_at, end_at FROM trips').all() as { start_at: string; end_at: string }[];
}

/** When a trip started and ended, for filtering photos by it. */
export function tripSpan(id: number): { start_at: string; end_at: string } | undefined {
	return db.prepare('SELECT start_at, end_at FROM trips WHERE id = ?').get(id) as { start_at: string; end_at: string } | undefined;
}

/** The trip a photo taken at `taken_at` was taken on, unless the user has said it is not a trip. */
export function tripAt(taken_at: string): { id: number; name: string } | null {
	refreshTrips();
	const trip = db
		.prepare('SELECT id, COALESCE(custom_name, name) name FROM trips WHERE hidden = 0 AND ? BETWEEN start_at AND end_at')
		.get(taken_at) as { id: number; name: string } | undefined;
	return trip ?? null;
}

/** Give a trip a name of the user's, or with an empty one go back to the name it was given. */
export function renameTrip(id: number, raw: string): boolean {
	const name = raw.trim();
	if (name.length > 100) throw new Error('Trip name is too long');
	return db.prepare('UPDATE trips SET custom_name = ? WHERE id = ?').run(name || null, id).changes > 0;
}

/** Take a trip the user says is not one off the list, or put it back. */
export function hideTrip(id: number, hidden: boolean): boolean {
	return db.prepare('UPDATE trips SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id).changes > 0;
}
