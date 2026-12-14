// Offline reverse geocoding, good enough to name a trip: the town, region and country a position
// is in, from the GeoNames list in places.tsv (made by scripts/build-places.mjs).
import raw from './places.tsv?raw';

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
};

const cellKey = (y: number, x: number) => y * 360 + ((x % 360) + 360) % 360;

let loaded: Gazetteer | undefined;
function gazetteer(): Gazetteer {
	if (loaded) return loaded;
	const g: Gazetteer = { countries: new Map(), regions: new Map(), cells: new Map() };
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
		}
	}
	return (loaded = g);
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
