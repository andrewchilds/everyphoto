/**
 * One slideshow on the Today page. `photos` are the ones picked for the day, oldest first, out of
 * the `count` it could have shown. `from` and `to` are the days it covers ('YYYY-MM-DD'), for the
 * kinds that are about a date; `href` is the Photos page showing everything it was picked from.
 */
export type TodaySection = {
	key: string;
	kind: 'day' | 'years' | 'person' | 'trip' | 'collection' | 'random';
	title: string;
	from?: string;
	to?: string;
	href?: string;
	count: number;
	photos: { id: number; taken_at: string; width: number | null; height: number | null }[];
};

const pad = (n: number) => String(n).padStart(2, '0');

/** A date as the 'YYYY-MM-DD' of its local day. */
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
