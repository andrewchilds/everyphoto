// Housekeeping for the derived files in the data directory: previews that are only kept for a
// while, and thumbnails and video stills written at an older, heavier JPEG quality.

import { execFile } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DATA_DIR, db, FILE, getSetting, PREVIEW_DIR, setSetting, THUMB_DIR } from './db';
import { isVideo } from '../video';

const run = promisify(execFile);

const PREVIEW_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Delete the previews of photos that are more than a day old. They are JPEG copies of photos a
 * browser can't show, made when one is opened, and can be made again. The still of a video stays:
 * it is the only larger picture of it there is.
 */
export function prunePreviews() {
	const path = db.prepare(`SELECT ${FILE} FROM photos WHERE id = ?`).pluck();
	for (const name of readdirSync(PREVIEW_DIR)) {
		const file = join(PREVIEW_DIR, name);
		try {
			const source = path.get(parseInt(name)) as string | undefined;
			if (source && isVideo(source)) continue;
			if (!source || Date.now() - statSync(file).mtimeMs > PREVIEW_MAX_AGE_MS) rmSync(file, { force: true });
		} catch {
			/* gone already */
		}
	}
}

// JPEG qualities in percent. Keep in sync with `thumbQuality` and `stillQuality` in `helper/main.swift`.
const THUMB_QUALITY = '50';
const STILL_QUALITY = '60';
const BATCH = 100;
let recompressing = false;

/**
 * Write the JPEGs in `dir` that were made at an older, heavier quality again at `quality`, a batch
 * at a time and at low priority. Done once: `key` names the settings that record it. A file
 * changed since the pass first began is already at that quality, so a pass that was cut short
 * carries on from where it was.
 */
async function recompress(dir: string, quality: string, key: string, wanted: (name: string) => boolean = () => true) {
	if (getSetting(`${key}_quality`, '') === quality) return;
	const temp = join(DATA_DIR, 'recompress');
	try {
		const started = `${key}_recompress_${quality}`;
		let since = Number(getSetting(started, '0'));
		if (!since) setSetting(started, String((since = Date.now())));
		const names = readdirSync(dir).filter((n) => n.endsWith('.jpg') && wanted(n));
		for (let i = 0; i < names.length; i += BATCH) {
			const old = new Map<string, { size: number; mtimeMs: number }>();
			for (const name of names.slice(i, i + BATCH)) {
				try {
					const s = statSync(join(dir, name));
					if (s.mtimeMs < since) old.set(name, s);
				} catch {
					/* removed since */
				}
			}
			if (!old.size) continue;
			rmSync(temp, { recursive: true, force: true });
			mkdirSync(temp);
			const files = [...old.keys()].map((n) => join(dir, n));
			// sips writes its copies to `temp`; a file it can't read is left as it is.
			await run('/usr/bin/nice', ['-n', '15', '/usr/bin/sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', quality, ...files, '--out', temp]).catch(() => null);
			for (const [name, before] of old) {
				const file = join(dir, name);
				try {
					// Not one that was removed or written again in the meantime, and only if it got smaller.
					if (statSync(file).mtimeMs === before.mtimeMs && statSync(join(temp, name)).size < before.size) renameSync(join(temp, name), file);
				} catch {
					/* removed, or not written */
				}
			}
			await new Promise((r) => setTimeout(r, 50));
		}
		setSetting(`${key}_quality`, quality);
		db.prepare('DELETE FROM settings WHERE key = ?').run(started);
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
}

/** Bring the thumbnails and the stills of videos down to the qualities the helper now writes. */
export async function recompressDerived() {
	if (recompressing) return;
	recompressing = true;
	try {
		await recompress(THUMB_DIR, THUMB_QUALITY, 'thumb');
		const path = db.prepare(`SELECT ${FILE} FROM photos WHERE id = ?`).pluck();
		await recompress(PREVIEW_DIR, STILL_QUALITY, 'still', (name) => isVideo((path.get(parseInt(name)) as string | undefined) ?? ''));
	} finally {
		recompressing = false;
	}
}
