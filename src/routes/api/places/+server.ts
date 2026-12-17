import { json } from '@sveltejs/kit';
import { searchPlaces } from '#lib/server/places.ts';
import type { RequestHandler } from './$types';

// Towns, regions and countries whose names start with ?q=, for giving photos a position.
export const GET: RequestHandler = ({ url }) => json({ places: searchPlaces(url.searchParams.get('q') ?? '') });
