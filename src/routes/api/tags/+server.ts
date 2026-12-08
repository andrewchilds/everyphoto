import { json } from '@sveltejs/kit';
import { listTags, listYears } from '#lib/server/query.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json({ tags: listTags(), years: listYears() });
