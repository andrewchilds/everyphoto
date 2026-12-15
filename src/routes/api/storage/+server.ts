import { json } from '@sveltejs/kit';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR, DOWNLOAD_DIR, FACE_DIR, ORIGINAL_DIR, PREVIEW_DIR, THUMB_DIR } from '#lib/server/db.ts';
import type { RequestHandler } from './$types';

const MAX_AGE_MS = 30_000;
let cached: { at: number; value: Promise<number> } | null = null;

/** The space the files directly in a folder take on disk, as `du` counts it. */
async function usage(dir: string): Promise<number> {
	let bytes = 0;
	const names = await readdir(dir).catch(() => [] as string[]);
	// In batches: a library of 100,000 photos has that many thumbnails.
	for (let i = 0; i < names.length; i += 256) {
		const stats = await Promise.all(names.slice(i, i + 256).map((name) => stat(join(dir, name)).catch(() => null)));
		for (const s of stats) if (s?.isFile()) bytes += s.blocks * 512;
	}
	return bytes;
}

/** The size of the data directory: the database in it, and the folders of derived files. */
async function measure(): Promise<number> {
	const sizes = await Promise.all([DATA_DIR, THUMB_DIR, FACE_DIR, PREVIEW_DIR, ORIGINAL_DIR, DOWNLOAD_DIR].map(usage));
	return sizes.reduce((a, b) => a + b, 0);
}

export const GET: RequestHandler = async () => {
	if (!cached || Date.now() - cached.at > MAX_AGE_MS) cached = { at: Date.now(), value: measure() };
	return json({ bytes: await cached.value });
};
