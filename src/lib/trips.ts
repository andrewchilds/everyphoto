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
