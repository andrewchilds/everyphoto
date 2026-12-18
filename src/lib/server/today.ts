import { db } from './db';
import { listCollections } from './collections';
import { IS_VIDEO } from './query';
import { listTrips } from './trips';
import { localDay, type TodaySection } from '../today';

/** Photos in one slideshow. */
const SLIDES = 12;
/** "N years ago" slideshows, and what each is called. */
const YEARS_AGO: [number, string][] = [[1, 'One Year Ago'], [3, 'Three Years Ago'], [5, 'Five Years Ago'], [10, 'Ten Years Ago']];
/** A day with fewer photos than this is widened to the week around it. */
const THIN_DAY = 3;
const WEEK = 3; // days either side
/** The fewest photos a person, trip or collection needs to be picked. */
const MIN = { person: 4, trip: 4, collection: 2 };

type Slide = TodaySection['photos'][number];

function hash(text: string): number {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	return h >>> 0;
}

/** Where `id` falls in the order that `seed` puts things in. */
function rank(seed: number, id: number): number {
	let h = Math.imul(seed ^ id, 0x9e3779b1);
	h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
	return (h ^ (h >>> 16)) >>> 0;
}

const shuffled = <T extends { id: number }>(seed: number, items: T[]): T[] =>
	[...items].sort((a, b) => rank(seed, a.id) - rank(seed, b.id) || a.id - b.id);

/** The first `n` of `shuffled(seed, ids)`, without sorting the rest: Random picks from every photo. */
function firstShuffled(seed: number, ids: number[], n: number): number[] {
	const before = (a: { id: number; at: number }, b: { id: number; at: number }) => a.at - b.at || a.id - b.id;
	const best: { id: number; at: number }[] = [];
	for (const id of ids) {
		const item = { id, at: rank(seed, id) };
		if (best.length === n && before(item, best[n - 1]) >= 0) continue;
		let i = best.length;
		while (i > 0 && before(item, best[i - 1]) < 0) i--;
		best.splice(i, 0, item);
		if (best.length > n) best.pop();
	}
	return best.map((b) => b.id);
}

/**
 * The day's photos out of those matching `clause`, oldest first, and how many matched. Each photo
 * has its own place in the day's order, so one being added or removed changes at most one pick.
 */
function slides(seed: number, clause: string, ...args: (string | number)[]): { count: number; photos: Slide[] } {
	const all = db
		.prepare(`SELECT p.id FROM photos p WHERE p.status = 'done' AND NOT ${IS_VIDEO} AND ${clause}`)
		.pluck()
		.all(...args) as number[];
	const picked = firstShuffled(seed, all, SLIDES);
	const photos = db
		.prepare(`SELECT id, taken_at, width, height FROM photos WHERE id IN (${picked.map(() => '?').join(',')}) ORDER BY taken_at, id`)
		.all(...picked) as Slide[];
	return { count: all.length, photos };
}

/**
 * One of `items` for the day. They are gone through in a shuffled order, a different one each time
 * round, so the same one doesn't come up again until the others have had their day.
 */
function turn<T extends { id: number }>(name: string, dayNumber: number, items: T[]): T | undefined {
	if (!items.length) return undefined;
	const round = Math.floor(dayNumber / items.length);
	return shuffled(hash(`${name}:${round}`), items)[dayNumber % items.length];
}

const BETWEEN = 'p.taken_at BETWEEN ? AND ?';
const span = (from: string, to: string) => [`${from}T00:00:00`, `${to}T23:59:59`];

/**
 * The slideshows for a day ('YYYY-MM-DD'), which are the same whenever that day they are asked
 * for: photos from one, three, five and ten years ago, from this day in the other years, one
 * person, one trip and one collection, and a handful from the whole library. Those with nothing
 * to show are left out.
 */
export function todayFor(date: string): TodaySection[] {
	const [year, month, day] = date.split('-').map(Number);
	const dayNumber = Math.floor(Date.UTC(year, month - 1, day) / 86400e3);
	const seed = (key: string) => hash(`${date}:${key}`);
	const out: TodaySection[] = [];
	// Years whose photos from this very day have a slideshow to themselves.
	const shown: string[] = [];

	for (const [n, title] of YEARS_AGO) {
		const at = (offset: number) => localDay(new Date(year - n, month - 1, day + offset));
		let from = at(0);
		let to = from;
		let found = slides(seed(`years${n}`), BETWEEN, ...span(from, to));
		if (found.count < THIN_DAY) {
			from = at(-WEEK);
			to = at(WEEK);
			found = slides(seed(`years${n}`), BETWEEN, ...span(from, to));
		} else shown.push(from.slice(0, 4));
		out.push({ key: `years${n}`, kind: 'years', title, from, to, href: `/?range=custom&from=${from}&to=${to}`, ...found });
	}

	const onThisDay = slides(
		seed('day'),
		`substr(p.taken_at, 6, 5) = ? AND p.taken_at < ? AND substr(p.taken_at, 1, 4) NOT IN (${shown.map(() => '?').join(',')})`,
		date.slice(5), `${date}T00:00:00`, ...shown
	);
	out.unshift({ key: 'day', kind: 'day', title: 'On This Day', from: date, to: date, href: `/?day=${date.slice(5)}`, ...onThisDay });

	const people = db
		.prepare(
			`SELECT t.id, t.name FROM tags t
			 JOIN photo_tags pt ON pt.tag_id = t.id JOIN photos p ON p.id = pt.photo_id
			 WHERE t.type = 'person' AND t.auto = 0 AND p.status = 'done' AND NOT ${IS_VIDEO}
			 GROUP BY t.id HAVING COUNT(*) >= ?`
		)
		.all(MIN.person) as { id: number; name: string }[];
	const person = turn('person', dayNumber, people);
	if (person) {
		const found = slides(seed('person'), 'EXISTS (SELECT 1 FROM photo_tags pt WHERE pt.photo_id = p.id AND pt.tag_id = ?)', person.id);
		out.push({ key: 'person', kind: 'person', title: person.name, href: `/?tags=${person.id}`, ...found });
	}

	const trip = turn('trip', dayNumber, listTrips(0).filter((t) => t.count >= MIN.trip));
	if (trip) {
		const found = slides(seed('trip'), BETWEEN, trip.start_at, trip.end_at);
		out.push({
			key: 'trip', kind: 'trip', title: trip.name, from: trip.start_at.slice(0, 10), to: trip.end_at.slice(0, 10),
			href: `/?trip=${trip.id}`, ...found
		});
	}

	const collection = turn('collection', dayNumber, listCollections(0).filter((c) => c.count >= MIN.collection));
	if (collection) {
		const found = slides(
			seed('collection'),
			'EXISTS (SELECT 1 FROM collection_photos cp WHERE cp.photo_id = p.id AND cp.collection_id = ?)',
			collection.id
		);
		out.push({ key: 'collection', kind: 'collection', title: collection.name, href: `/?collection=${collection.id}`, ...found });
	}

	out.push({ key: 'random', kind: 'random', title: 'Random', href: '/', ...slides(seed('random'), '1') });

	return out.filter((s) => s.photos.length > 0);
}
