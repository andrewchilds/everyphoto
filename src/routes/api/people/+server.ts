import { json } from '@sveltejs/kit';
import { listPeople } from '#lib/server/query.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json({ people: listPeople() });
