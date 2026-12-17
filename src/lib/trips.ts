/**
 * A trip the app worked out from where and when photos were taken: every photo taken from
 * `start_at` to `end_at`. `name` is the user's if they renamed it, else `auto_name`. `places` are
 * the towns it stopped in, in the order they were reached; `covers` a few photo ids from across it.
 */
export type Trip = {
	id: number;
	name: string;
	auto_name: string;
	start_at: string;
	end_at: string;
	places: string[];
	count: number;
	covers?: number[];
};

const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`);

/** "3 – 12 May 2012", or however the reader's locale writes a range of dates. */
export function tripDates(trip: Pick<Trip, 'start_at' | 'end_at'>): string {
	return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).formatRange(day(trip.start_at), day(trip.end_at));
}

/**
 * A place found by name: a town, or a region or country put at its biggest town, as `label` says.
 * `population` is the town's, or that of all the towns in the region or country.
 */
export type NamedPlace = { name: string; label: string; lat: number; lon: number; population: number };

/**
 * A trip that could be made from folders named after places. `stops` are the folders, in the
 * order their photos were taken, each with the place its name gave, or none. `count` is the
 * photos in them that have no position.
 */
export type TripSuggestion = {
	key: string;
	name: string;
	/** The folder they are all in, or the biggest of them. */
	folder: string;
	start_at: string;
	end_at: string;
	count: number;
	covers: number[];
	stops: { dir: string; folder: string; count: number; start_at: string | null; end_at: string | null; place: NamedPlace | null }[];
};
