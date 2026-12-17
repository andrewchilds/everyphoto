// Offline reverse geocoding, good enough to name a trip: the town, region and country a position
// is in, from the GeoNames list in places.tsv (made by scripts/build-places.mjs).
import raw from './places.tsv?raw';
import type { NamedPlace } from '../trips';

export type Place = {
	city: string;
	/** `city` with its region code, to tell places with the same name apart. */
	key: string;
	region: string | null;
	country: string;
	countryCode: string;
	continent: string;
};

const CONTINENTS: Record<string, string> = {
	AF: 'Africa',
	AN: 'Antarctica',
	AS: 'Asia',
	EU: 'Europe',
	NA: 'North America',
	OC: 'Oceania',
	SA: 'South America'
};

type City = { name: string; lat: number; lon: number; region: string; population: number };
type Gazetteer = {
	countries: Map<string, { name: string; continent: string }>;
	regions: Map<string, string>;
	/** Cities by one-degree cell. */
	cells: Map<number, City[]>;
	/** Towns, regions and countries by folded name, the most people first. */
	names: Map<string, NamedPlace[]>;
};


const cellKey = (y: number, x: number) => y * 360 + ((x % 360) + 360) % 360;

let loaded: Gazetteer | undefined;
function gazetteer(): Gazetteer {
	if (loaded) return loaded;
	const g: Gazetteer = { countries: new Map(), regions: new Map(), cells: new Map(), names: new Map() };
	// The people in each region's and country's towns, and the biggest of them.
	const areas = new Map<string, { population: number; biggest: City }>();
	const count = (code: string, city: City) => {
		const area = areas.get(code);
		if (!area) areas.set(code, { population: city.population, biggest: city });
		else {
			area.population += city.population;
			if (city.population > area.biggest.population) area.biggest = city;
		}
	};
	const named = (name: string, place: NamedPlace) => {
		const key = fold(name);
		const list = g.names.get(key);
		if (list) list.push(place);
		else g.names.set(key, [place]);
	};
	const within = (region: string) => {
		const country = g.countries.get(region.split('.')[0])?.name;
		return [g.regions.get(region), country].filter((part) => part).join(', ');
	};
	for (const line of raw.split('\n')) {
		const f = line.split('\t');
		if (f[0] === 'C') g.countries.set(f[1], { name: f[2], continent: CONTINENTS[f[3]] ?? f[3] });
		else if (f[0] === 'R') g.regions.set(f[1], f[2]);
		else if (f[0] === 'P') {
			const city = { name: f[1], lat: Number(f[2]), lon: Number(f[3]), region: f[4], population: Number(f[5]) };
			const key = cellKey(Math.floor(city.lat), Math.floor(city.lon));
			const cell = g.cells.get(key);
			if (cell) cell.push(city);
			else g.cells.set(key, [city]);
			count(city.region, city);
			if (city.region.includes('.')) count(city.region.split('.')[0], city);
			const label = [city.name, within(city.region)].filter((part) => part).join(', ');
			named(city.name, { name: city.name, label, lat: city.lat, lon: city.lon, population: city.population });
		}
	}
	for (const [code, { population, biggest }] of areas) {
		const name = code.includes('.') ? g.regions.get(code) : g.countries.get(code)?.name;
		if (!name) continue;
		const country = code.includes('.') ? g.countries.get(code.split('.')[0])?.name : null;
		const label = `${[name, country].filter((part) => part).join(', ')} (at ${biggest.name})`;
		named(name, { name, label, lat: biggest.lat, lon: biggest.lon, population });
	}
	for (const list of g.names.values()) list.sort((a, b) => b.population - a.population);
	return (loaded = g);
}

/** A name as it is looked up: lower case, without accents, with one space for anything else. */
function fold(name: string): string {
	return name
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();
}

/** The places whose names start with what has been typed, exact matches and then the biggest first. */
export function searchPlaces(typed: string, limit = 8): NamedPlace[] {
	const q = fold(typed);
	if (q.length < 2) return [];
	const exact: NamedPlace[] = [];
	const rest: NamedPlace[] = [];
	for (const [name, list] of gazetteer().names) {
		if (name === q) exact.push(...list);
		else if (name.startsWith(q)) rest.push(...list);
	}
	rest.sort((a, b) => b.population - a.population);
	return [...exact, ...rest].slice(0, limit);
}

/** Short names people give folders. */
const ALIASES: Record<string, string> = { la: 'los angeles', nyc: 'new york city', sf: 'san francisco', dc: 'district of columbia', vegas: 'las vegas' };
/** Words in folder names that are also the names of towns. */
const NOT_PLACES = new Set(['photos', 'pictures', 'pics', 'images', 'camera', 'trip', 'vacation', 'holiday', 'wedding', 'party', 'birthday', 'christmas', 'easter', 'halloween', 'home', 'house', 'garden', 'park', 'beach', 'family', 'kids', 'baby', 'dog', 'cat', 'new', 'old', 'the', 'and', 'day', 'tour', 'best', 'misc', 'edited', 'originals', 'raw', 'low', 'res', 'high', 'mobile', 'phone', 'scan', 'scans', 'union', 'college', 'university', 'school', 'church', 'hall', 'center', 'centre', 'police', 'reading', 'nice', 'bath', 'split', 'sale', 'male', 'march', 'may', 'june', 'july', 'august', 'summer', 'winter', 'spring', 'autumn', 'fall']);

/**
 * The places a folder's name could mean, the likeliest first: the longest run of its words that is
 * the name of a town, region or country, and of the places with that name the one with the most
 * people. None when no word of it is a place.
 */
export function placesNamed(folder: string): NamedPlace[] {
	const words = fold(folder)
		.split(' ')
		.filter((w) => w && !/^\d+$/.test(w));
	const { names } = gazetteer();
	for (let n = Math.min(3, words.length); n >= 1; n--) {
		let best: NamedPlace[] | undefined;
		for (let i = 0; i + n <= words.length; i++) {
			const phrase = words.slice(i, i + n).join(' ');
			if (n === 1 && NOT_PLACES.has(phrase)) continue;
			const found = names.get(ALIASES[phrase] ?? phrase);
			if (n === 1 && phrase.length < 3 && !ALIASES[phrase]) continue;
			if (found && (!best || found[0].population > best[0].population)) best = found;
		}
		if (best) return best;
	}
	return [];
}

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
	const rad = Math.PI / 180;
	const a =
		Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
		Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
	return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** A position this close to a big city is named after it, not after the suburb it is in. */
const NEAR_KM = 25;
/** Further than this from any town on the list, a position has no name. */
const FAR_KM = 300;

const cache = new Map<string, Place | null>();

/**
 * The place a position is in. Within NEAR_KM, bigger and closer towns win; beyond that it is
 * the nearest town, however small, which at least gets the country right in open country.
 */
export function placeAt(lat: number, lon: number): Place | null {
	const id = `${lat.toFixed(2)},${lon.toFixed(2)}`;
	const hit = cache.get(id);
	if (hit !== undefined) return hit;
	const g = gazetteer();
	let best: City | undefined;
	let bestScore = 0;
	let nearest: City | undefined;
	let nearestKm = FAR_KM;
	// One cell each way covers NEAR_KM up to about 65 degrees north or south; go wider only when that finds nothing.
	for (const reach of [1, 4]) {
		for (let y = Math.floor(lat) - reach; y <= Math.floor(lat) + reach; y++) {
			for (let x = Math.floor(lon) - reach; x <= Math.floor(lon) + reach; x++) {
				for (const city of g.cells.get(cellKey(y, x)) ?? []) {
					const km = distanceKm(lat, lon, city.lat, city.lon);
					if (km < nearestKm) {
						nearestKm = km;
						nearest = city;
					}
					if (km > NEAR_KM) continue;
					const score = (city.population + 1000) / (km + 5) ** 2;
					if (score > bestScore) {
						bestScore = score;
						best = city;
					}
				}
			}
		}
		if (nearest) break;
	}
	const city = best ?? nearest;
	let place: Place | null = null;
	if (city) {
		const countryCode = city.region.split('.')[0];
		const country = g.countries.get(countryCode);
		place = {
			city: city.name,
			key: `${city.name}|${city.region}`,
			region: g.regions.get(city.region) ?? null,
			country: country?.name ?? countryCode,
			countryCode,
			continent: country?.continent ?? ''
		};
	}
	cache.set(id, place);
	return place;
}
