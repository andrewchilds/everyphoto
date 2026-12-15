import { json } from '@sveltejs/kit';
import { localDay } from '#lib/today.ts';
import { todayFor } from '#lib/server/today.ts';
import type { RequestHandler } from './$types';

// ?date=YYYY-MM-DD is the day as the browser has it; without one, the server's.
export const GET: RequestHandler = ({ url }) => {
	const asked = url.searchParams.get('date') ?? '';
	const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) && !isNaN(Date.parse(asked)) ? asked : localDay(new Date());
	return json({ date, sections: todayFor(date) });
};
