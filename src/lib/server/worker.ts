// Background indexing: walks library folders (read-only) and feeds photos one at a time to the
// Swift Vision helper. Everything it writes goes to the app data directory.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { opendir, stat } from 'node:fs/promises';
import { extname, join, basename } from 'node:path';
import { createInterface } from 'node:readline';
import { db, DOWNLOAD_DIR, FACE_DIR, FILE, getSetting, PREVIEW_DIR, setSetting, tagId, THUMB_DIR } from './db';
import { prunePreviews, recompressDerived } from './derived';
import { download, DropboxError, dropboxConnected, dropboxFolder, pruneOriginals } from './dropbox';
import { assignPerson, embed, faceModelAvailable, invalidateCentroids, toBlob } from './faces';
import { moveToTrash } from './files';
import { classifyLabel, LABEL_MIN_CONFIDENCE } from './labels';
import { dominantColors } from '../colors';
import { isVideo, VIDEO_EXTENSIONS } from '../video';

const HELPER = process.env.EVERYPHOTO_HELPER ?? join(process.cwd(), 'bin', 'everyphoto-vision');
const EXTENSIONS = new Set([
	'.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.gif', '.tif', '.tiff', '.bmp',
	'.dng', '.cr2', '.cr3', '.nef', '.arw', '.raf', '.orf', '.rw2',
	...VIDEO_EXTENSIONS
]);
const RESCAN_INTERVAL_MS = 15 * 60 * 1000;
const JOB_TIMEOUT_MS = 120_000;
const MIN_TEXT_CHARS = 12;
const REMOTE_RETRY_MS = 60_000;
// How many online-only photos are being fetched, or are fetched and waiting, at once: the one the
// helper takes next and the ones after it, so that the helper doesn't wait for each download.
const REMOTE_AHEAD = 4;

export type Mode = 'gentle' | 'balanced' | 'fast';
// gentle: helper runs at macOS background priority (efficiency cores, throttled I/O) with a pause
// between photos. balanced: normal priority with a short pause. fast: no pause.
const MODE_DELAY_MS: Record<Mode, number> = { gentle: 400, balanced: 150, fast: 0 };

type HelperResult = {
	id: number;
	ok: boolean;
	error?: string;
	width?: number;
	height?: number;
	takenAt?: string;
	lat?: number;
	lon?: number;
	labels?: { name: string; confidence: number }[];
	text?: string[];
	faces?: { index: number; bbox: number[]; quality: number; crop: string }[];
	colors?: Record<string, number>; // share of the image per named color
	print?: string; // feature print: base64 float32, unit length
	wideFaces?: boolean; // the face crops it wrote have room around the face
	recropped?: number[]; // a facesOnly job: the faces whose crops it wrote again
};

type PhotoRow = { id: number; path: string };

/** A download of an online-only photo's original, started ahead of its turn with the helper. */
type Fetched = {
	temp: string;
	abort: AbortController;
	/** Resolves to the size in bytes. */
	size: Promise<number>;
	done: boolean;
	/** How long the download took, once it is done. */
	ms: number;
};

const pad = (n: number) => String(n).padStart(2, '0');

function localIso(d: Date): string {
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Date encoded in common camera/Dropbox filenames, e.g. "2024-05-01 10.20.30.jpg", "IMG_20240501_102030.jpg". */
function dateFromName(name: string): string | null {
	const m =
		name.match(/((?:19|20)\d{2})-(\d{2})-(\d{2})[ _T](\d{2})[.:-](\d{2})[.:-](\d{2})/) ??
		name.match(/((?:19|20)\d{2})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/);
	if (!m) return null;
	const [, y, mo, d, h, mi, s] = m;
	if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31 || +h > 23 || +mi > 59 || +s > 59) return null;
	return `${y}-${mo}-${d}T${h}:${mi}:${s}`;
}

class Worker {
	private helper: ChildProcessWithoutNullStreams | null = null;
	private helperMode: Mode | null = null;
	private waiting: ((r: HelperResult) => void) | null = null;
	private running = false;
	private wake: (() => void) | null = null;
	private scanning = new Set<number>();
	/** The helper binary predates feature prints and has to be rebuilt before they can be backfilled. */
	helperOutdated = false;
	/** The same for face crops with room around the face. */
	private tightHelper = false;
	current: string | null = null;
	lastError: string | null = null;
	/** The last error that came from Dropbox, so that it can be cleared once Dropbox works again. */
	private remoteError: string | null = null;
	/** Downloads from Dropbox under way or waiting for the helper, by photo id. */
	private fetched = new Map<number, Fetched>();
	private fetchCount = 0;
	recent: number[] = []; // completion timestamps, for a rate estimate

	get paused() {
		return getSetting('paused', '0') === '1';
	}
	get mode(): Mode {
		return getSetting('mode', 'gentle') as Mode;
	}
	get isScanning() {
		return this.scanning.size > 0;
	}
	get helperAvailable() {
		return existsSync(HELPER);
	}

	setPaused(paused: boolean) {
		setSetting('paused', paused ? '1' : '0');
		this.kick();
	}

	setMode(mode: Mode) {
		if (!(mode in MODE_DELAY_MS)) return;
		setSetting('mode', mode);
		this.kick();
	}

	start() {
		if (this.running) return;
		this.running = true;
		// Photos left mid-flight by a previous run have no partial state; they simply stay pending.
		// A download from Dropbox it left behind is of no use.
		for (const name of readdirSync(DOWNLOAD_DIR)) rmSync(join(DOWNLOAD_DIR, name), { force: true });
		void this.loop();
		void this.scanAll();
		pruneOriginals();
		prunePreviews();
		void recompressDerived().catch((e) => console.error('[recompress]', e));
		setInterval(() => {
			pruneOriginals();
			prunePreviews();
			void this.scanAll();
		}, RESCAN_INTERVAL_MS).unref();
	}

	kick() {
		this.wake?.();
	}

	/** Stop the loop and the helper so the server process can exit. */
	stop() {
		this.running = false;
		this.stopHelper();
		this.dropFetched(() => false);
		this.kick();
	}

	// --- folder scanning ---------------------------------------------------------

	async scanAll() {
		const roots = db.prepare('SELECT id, path FROM roots').all() as { id: number; path: string }[];
		for (const root of roots) await this.scanRoot(root.id, root.path);
	}

	async scanRoot(rootId: number, rootPath: string) {
		if (this.scanning.has(rootId)) return;
		this.scanning.add(rootId);
		try {
			type Known = { id: number; size: number; mtime: number; status: string; online_only: number };
			const known = new Map<string, Known>();
			for (const row of db
				.prepare('SELECT id, rel_path AS path, size, mtime, status, online_only FROM photos WHERE root_id = ?')
				.iterate(rootId) as IterableIterator<Known & { path: string }>) {
				known.set(row.path, row);
			}
			const insert = db.prepare(
				'INSERT INTO photos(root_id, rel_path, size, mtime, taken_at, taken_src, status, online_only) VALUES(?, ?, ?, ?, ?, ?, ?, ?)'
			);
			const update = db.prepare(
				'UPDATE photos SET size = ?, mtime = ?, status = ?, online_only = ?, error = NULL WHERE id = ?'
			);
			const setOnlineOnly = db.prepare('UPDATE photos SET online_only = ? WHERE id = ?');
			const setDownloaded = db.prepare('UPDATE photos SET online_only = 0, size = ? WHERE id = ?');
			const seen = new Set<string>();
			let batch: (() => void)[] = [];
			const flush = () => {
				if (!batch.length) return;
				const ops = batch;
				batch = [];
				db.transaction(() => ops.forEach((op) => op()))();
				this.kick();
			};

			// `below` is the folder's path under the library folder, which is what the index holds.
			const walk = async (dir: string, below: string) => {
				let handle;
				try {
					handle = await opendir(dir);
				} catch {
					return;
				}
				for await (const entry of handle) {
					if (entry.name.startsWith('.')) continue;
					const full = join(dir, entry.name);
					const path = below + entry.name;
					if (entry.isDirectory()) {
						await walk(full, path + '/');
						continue;
					}
					if (!entry.isFile() || !EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
					let st;
					try {
						st = await stat(full);
					} catch {
						continue;
					}
					seen.add(path);
					const mtime = Math.floor(st.mtimeMs);
					// Zero-byte files are cloud placeholders (e.g. Dropbox online-only): nothing to read.
					const placeholder = st.size === 0 ? 1 : 0;
					const status = placeholder ? 'offline' : 'pending';
					const prev = known.get(path);
					if (!prev) {
						const named = dateFromName(entry.name);
						batch.push(() =>
							insert.run(rootId, path, st.size, mtime, named ?? localIso(st.mtime), named ? 'name' : 'mtime', status, placeholder)
						);
					} else if (prev.status === 'removed') {
						if (prev.online_only !== placeholder) batch.push(() => setOnlineOnly.run(placeholder, prev.id));
					} else if (prev.status === 'done' && placeholder) {
						// Made online-only after it was analyzed: the analysis still stands. The stored size
						// and mtime are kept so the file is recognized if it is downloaded again.
						if (!prev.online_only) batch.push(() => setOnlineOnly.run(1, prev.id));
					} else if (
						prev.status === 'done' &&
						prev.online_only &&
						prev.mtime === mtime &&
						// 0: made online-only before the original size was kept.
						(prev.size === st.size || prev.size === 0)
					) {
						// The same file, downloaded again: nothing to re-analyze.
						batch.push(() => setDownloaded.run(st.size, prev.id));
					} else if (prev.size !== st.size || prev.mtime !== mtime || prev.online_only !== placeholder) {
						batch.push(() => update.run(st.size, mtime, status, placeholder, prev.id));
					}
					if (batch.length >= 500) flush();
				}
			};
			await walk(rootPath, '');
			flush();

			// Forget photos whose files are gone (only if the root itself is still reachable).
			if (existsSync(rootPath)) {
				const gone = [...known].filter(([path]) => !seen.has(path)).map(([, row]) => row.id);
				if (gone.length) {
					db.transaction(() => gone.forEach((id) => removePhoto(id)))();
					invalidateCentroids();
				}
			}
			db.prepare("UPDATE roots SET scanned_at = datetime('now') WHERE id = ?").run(rootId);
		} catch (e) {
			this.lastError = `Scan failed: ${(e as Error).message}`;
		} finally {
			this.scanning.delete(rootId);
			this.kick();
		}
	}

	// --- analysis loop -----------------------------------------------------------

	private sleep(ms: number) {
		return new Promise<void>((resolve) => {
			const t = setTimeout(done, ms);
			const self = this;
			function done() {
				clearTimeout(t);
				if (self.wake === done) self.wake = null;
				resolve();
			}
			this.wake = done;
		});
	}

	private async loop() {
		const next = db.prepare(
			`SELECT id, ${FILE} AS path FROM photos WHERE status = 'pending' ORDER BY taken_at DESC LIMIT 1`
		);
		const geoBackfill = db.prepare(`SELECT id, ${FILE} AS path FROM photos WHERE status = 'done' AND geo_scanned = 0 AND online_only = 0 LIMIT 1`);
		const colorBackfill = db.prepare(`SELECT id, ${FILE} AS path FROM photos WHERE status = 'done' AND color_scanned = 0 LIMIT 1`);
		const printBackfill = db.prepare(
			`SELECT id, ${FILE} AS path, online_only FROM photos WHERE status = 'done' AND print_scanned = 0 LIMIT 1`
		);
		const faceBackfill = db.prepare(
			// Named, because the planner otherwise walks every done photo through photos_status.
			`SELECT id, ${FILE} AS path FROM photos INDEXED BY photos_faces_recrop WHERE status = 'done' AND faces_cropped = 0 AND online_only = 0 LIMIT 1`
		);
		// The same for placeholders in the Dropbox folder, whose originals are fetched for it.
		const remoteFaceBackfill = db.prepare(
			`SELECT id, ${FILE} AS path FROM photos INDEXED BY photos_faces_recrop_remote WHERE status = 'done' AND faces_cropped = 0 AND online_only = 1 AND substr(${FILE}, 1, ?) = ? ORDER BY id LIMIT ?`
		);
		const setFacesCropped = db.prepare('UPDATE photos SET faces_cropped = 1 WHERE id = ?');
		// Placeholders in the Dropbox folder, which can be fetched through the API instead.
		const nextRemote = db.prepare(
			`SELECT id, ${FILE} AS path FROM photos WHERE status = 'offline' AND substr(${FILE}, 1, ?) = ? ORDER BY taken_at DESC, id LIMIT ?`
		);
		while (this.running) {
			if (this.paused || !this.helperAvailable) {
				this.stopHelper();
				await this.sleep(60_000);
				continue;
			}
			// GPS backfill for photos analyzed before it was read. Metadata only, so it goes first.
			const old = geoBackfill.get() as PhotoRow | undefined;
			if (old) {
				this.current = old.path;
				try {
					const r = await this.runHelper(old, 'metaOnly');
					storePosition(old.id, r.ok ? r.lat : undefined, r.ok ? r.lon : undefined);
				} catch {
					storePosition(old.id, undefined, undefined);
					this.stopHelper();
				}
				continue;
			}
			// Color backfill for photos analyzed before colors were. Reads the thumbnail when there
			// is one, so it is quick and works while the source file is offline.
			const uncolored = colorBackfill.get() as PhotoRow | undefined;
			if (uncolored) {
				this.current = uncolored.path;
				const thumb = join(THUMB_DIR, `${uncolored.id}.jpg`);
				let colors: HelperResult['colors'];
				try {
					const r = await this.runHelper(
						existsSync(thumb) ? { id: uncolored.id, path: thumb } : uncolored,
						'colorOnly'
					);
					if (r.ok) colors = r.colors;
				} catch {
					this.stopHelper();
				}
				storeColors(uncolored.id, colors);
				continue;
			}
			// Feature-print backfill for photos analyzed before prints were, from the thumbnail like
			// the colors. A placeholder with no thumbnail has nothing to read and goes without.
			const unprinted = this.helperOutdated
				? undefined
				: (printBackfill.get() as (PhotoRow & { online_only: number }) | undefined);
			if (unprinted) {
				this.current = unprinted.path;
				const thumb = join(THUMB_DIR, `${unprinted.id}.jpg`);
				const source = existsSync(thumb) ? thumb : unprinted.online_only ? null : unprinted.path;
				let print: string | undefined;
				if (source) {
					try {
						const r = await this.runHelper({ id: unprinted.id, path: source }, 'printOnly');
						if (r.ok && r.print === undefined) {
							// An older helper ignores printOnly and answers with a full analysis.
							this.helperOutdated = true;
							this.lastError = 'The helper is out of date: run pnpm build:helper and restart to find similar photos.';
							continue;
						}
						if (r.ok) print = r.print;
					} catch {
						this.stopHelper();
					}
				}
				storePrint(unprinted.id, print);
				continue;
			}
			// Face crops from before they had room around the face, cropped again from the photo
			// itself. The online-only ones wait for everything else, further down.
			const canRecrop = !this.helperOutdated && !this.tightHelper;
			const tight = canRecrop ? (faceBackfill.get() as PhotoRow | undefined) : undefined;
			if (tight) {
				this.current = tight.path;
				if (!existsSync(tight.path)) {
					// Nothing to wait for, and many of these in a row must not hold up the server.
					await new Promise((r) => setImmediate(r));
				} else if (!(await this.recropFaces(tight.id, tight.path))) continue;
				setFacesCropped.run(tight.id);
				continue;
			}
			const photo = next.get() as PhotoRow | undefined;
			// Files on disk first; then, with Dropbox connected, the ones that aren't.
			const folder = !photo && dropboxConnected() ? dropboxFolder() : null;
			const ahead = folder ? (nextRemote.all(folder.length + 1, folder + '/', REMOTE_AHEAD) as PhotoRow[]) : [];
			// With none of those left, the analyzed ones whose face crops are still tight.
			const tightAhead =
				folder && !ahead.length && canRecrop
					? (remoteFaceBackfill.all(folder.length + 1, folder + '/', REMOTE_AHEAD) as PhotoRow[])
					: [];
			// Start on the ones after it too, and give up on any that are no longer next: removed
			// meanwhile, or put off by files that turned up on disk.
			const wanted = new Set([...ahead, ...tightAhead].map((p) => p.id));
			this.dropFetched((id) => wanted.has(id));
			for (const p of ahead) this.fetch(p);
			for (const p of tightAhead) this.fetch(p);
			const tightRemote = tightAhead[0];
			if (tightRemote) {
				this.current = tightRemote.path;
				const wait = await this.recropRemote(tightRemote);
				if (wait) {
					this.current = null;
					await this.sleep(wait);
				} else {
					if (!this.tightHelper) setFacesCropped.run(tightRemote.id);
					const delay = MODE_DELAY_MS[this.mode] ?? 0;
					if (delay) await new Promise((r) => setTimeout(r, delay));
				}
				continue;
			}
			const remote = ahead[0];
			if (remote) {
				this.current = remote.path;
				const wait = await this.analyzeRemote(remote);
				if (wait) {
					this.current = null;
					await this.sleep(wait);
					continue;
				}
				this.recent.push(Date.now());
				if (this.recent.length > 30) this.recent.shift();
				const delay = MODE_DELAY_MS[this.mode] ?? 0;
				if (delay) await new Promise((r) => setTimeout(r, delay));
				continue;
			}
			if (!photo) {
				this.current = null;
				this.stopHelper(); // free the helper's memory while idle
				await this.sleep(60_000);
				continue;
			}
			this.current = photo.path;
			try {
				const result = await this.runHelper(photo);
				if (result.ok) await this.store(photo, result);
				else markError(photo.id, result.error ?? 'analysis failed');
			} catch (e) {
				markError(photo.id, (e as Error).message);
				this.stopHelper();
			}
			this.recent.push(Date.now());
			if (this.recent.length > 30) this.recent.shift();
			const delay = MODE_DELAY_MS[this.mode] ?? 0;
			if (delay) await new Promise((r) => setTimeout(r, delay));
		}
	}

	/** The download of an online-only photo's original into the data directory, started if it hasn't been. */
	private fetch(photo: PhotoRow): Fetched {
		const had = this.fetched.get(photo.id);
		if (had) return had;
		// A name of its own, so that deleting a download that was given up on can't take a later one.
		const temp = join(DOWNLOAD_DIR, `${photo.id}-${++this.fetchCount}${extname(photo.path).toLowerCase()}`);
		const abort = new AbortController();
		const started = Date.now();
		const entry: Fetched = {
			temp,
			abort,
			done: false,
			ms: 0,
			size: download(photo.path, temp, abort.signal).then((size) => {
				entry.done = true;
				entry.ms = Date.now() - started;
				return size;
			})
		};
		entry.size.catch(() => {}); // dealt with when its turn comes
		this.fetched.set(photo.id, entry);
		return entry;
	}

	/** Give up on the downloads `keep` doesn't want, and delete what they wrote. */
	private dropFetched(keep: (id: number, entry: Fetched) => boolean) {
		for (const [id, entry] of this.fetched) {
			if (keep(id, entry)) continue;
			this.fetched.delete(id);
			entry.abort.abort();
			void entry.size.catch(() => {}).finally(() => rmSync(entry.temp, { force: true }));
		}
	}

	/**
	 * Analyze an online-only photo from a copy of the original fetched through the Dropbox API. The
	 * copy lives in the data directory and is deleted afterward; the placeholder in the library
	 * folder is never opened, so it stays online-only. Nothing but the thumbnail is kept to look at
	 * (and a video's still): the image endpoint fetches the original again when the photo is opened. Returns how long to wait before the next one
	 * when Dropbox can't be reached, and 0 otherwise.
	 */
	private async analyzeRemote(photo: PhotoRow): Promise<number> {
		const fetched = this.fetch(photo);
		const job = { id: photo.id, path: fetched.temp };
		const asked = Date.now();
		try {
			const size = await fetched.size;
			const ready = Date.now();
			const result = await this.runHelper(job);
			const analyzed = Date.now();
			if (!result.ok) {
				markError(photo.id, result.error ?? 'analysis failed');
				return 0;
			}
			await this.store(job, result);
			// The size the scan will see if the file is downloaded later, so it isn't analyzed twice.
			db.prepare("UPDATE photos SET size = ? WHERE id = ? AND online_only = 1 AND status = 'done'").run(size, photo.id);
			if (this.lastError === this.remoteError) this.lastError = null;
			// "waited" is how long the helper stood idle for the download: near zero when fetching
			// ahead keeps up, and the helper is then what sets the pace.
			console.log(
				`[remote] ${basename(photo.path)}: download ${fetched.ms} ms, waited ${ready - asked} ms, ` +
					`analysis ${analyzed - ready} ms, store ${Date.now() - analyzed} ms`
			);
		} catch (e) {
			if (e instanceof DropboxError && !e.permanent) {
				this.lastError = this.remoteError = e.message;
				// The ones fetched ahead that failed as well, or are still under way, start again after
				// the wait, so that each doesn't cost a wait of its own when its turn comes.
				this.dropFetched((_, entry) => entry.done);
				return e.retryAfterMs ?? REMOTE_RETRY_MS;
			}
			markError(photo.id, (e as Error).message);
			if (!(e instanceof DropboxError)) this.stopHelper();
		} finally {
			this.fetched.delete(photo.id);
			rmSync(fetched.temp, { force: true });
		}
		return 0;
	}

	/**
	 * Write the crops of a photo's faces again, from the file at `path`. Nothing else about the
	 * photo or its faces changes. False when the helper is too old to, and the crops are as they were.
	 */
	private async recropFaces(id: number, path: string): Promise<boolean> {
		const faces = db.prepare('SELECT idx, x, y, w, h FROM faces WHERE photo_id = ?').all(id) as {
			idx: number;
			x: number;
			y: number;
			w: number;
			h: number;
		}[];
		if (!faces.length) {
			// Nothing to wait for, and many of these in a row must not hold up the server.
			await new Promise((r) => setImmediate(r));
			return true;
		}
		try {
			const r = await this.runHelper({ id, path }, 'facesOnly', {
				faceDir: FACE_DIR,
				faces: faces.map((f) => ({ index: f.idx, bbox: [f.x, f.y, f.w, f.h] }))
			});
			if (r.ok && r.recropped === undefined) {
				// An older helper ignores facesOnly and answers with a full analysis.
				this.tightHelper = true;
				this.lastError = 'The helper is out of date: run pnpm build:helper and restart to widen the face crops.';
				return false;
			}
		} catch {
			this.stopHelper();
		}
		return true;
	}

	/**
	 * Crop the faces of an online-only photo again from a copy of the original fetched through the
	 * Dropbox API, which is deleted afterward. One that Dropbox can't provide, or the helper can't
	 * read, keeps the crops it has. Returns how long to wait before the next one when Dropbox can't
	 * be reached, and 0 otherwise.
	 */
	private async recropRemote(photo: PhotoRow): Promise<number> {
		const fetched = this.fetch(photo);
		try {
			await fetched.size;
			await this.recropFaces(photo.id, fetched.temp);
			if (this.lastError === this.remoteError) this.lastError = null;
		} catch (e) {
			if (e instanceof DropboxError && !e.permanent) {
				this.lastError = this.remoteError = e.message;
				this.dropFetched((_, entry) => entry.done);
				return e.retryAfterMs ?? REMOTE_RETRY_MS;
			}
		} finally {
			this.fetched.delete(photo.id);
			rmSync(fetched.temp, { force: true });
		}
		return 0;
	}

	private ensureHelper(): ChildProcessWithoutNullStreams {
		const mode = this.mode;
		if (this.helper && this.helperMode === mode) return this.helper;
		this.stopHelper();
		// taskpolicy -b: macOS background QoS, so the scheduler yields to everything else.
		const child =
			mode === 'gentle'
				? spawn('/usr/sbin/taskpolicy', ['-b', HELPER], { stdio: ['pipe', 'pipe', 'pipe'] })
				: spawn(HELPER, [], { stdio: ['pipe', 'pipe', 'pipe'] });
		child.stderr.resume(); // Vision logs noise to stderr
		createInterface({ input: child.stdout }).on('line', (line) => {
			try {
				const result = JSON.parse(line) as HelperResult;
				const cb = this.waiting;
				this.waiting = null;
				cb?.(result);
			} catch {
				/* not a result line */
			}
		});
		const onExit = () => {
			if (this.helper !== child) return;
			this.helper = null;
			const cb = this.waiting;
			this.waiting = null;
			cb?.({ id: -1, ok: false, error: 'helper exited unexpectedly' });
		};
		child.on('exit', onExit);
		child.on('error', onExit);
		child.stdin.on('error', () => {});
		this.helper = child;
		this.helperMode = mode;
		return child;
	}

	private stopHelper() {
		const child = this.helper;
		this.helper = null;
		this.helperMode = null;
		if (child) {
			child.stdin.end();
			child.kill();
		}
	}

	private runHelper(
		photo: PhotoRow,
		only?: 'metaOnly' | 'colorOnly' | 'printOnly' | 'facesOnly',
		extra?: Record<string, unknown>
	): Promise<HelperResult> {
		const child = this.ensureHelper();
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.waiting = null;
				reject(new Error('analysis timed out'));
			}, JOB_TIMEOUT_MS);
			this.waiting = (r) => {
				clearTimeout(timer);
				resolve(r);
			};
			child.stdin.write(
				JSON.stringify(
					// A partial job reads one file and, but for facesOnly, writes nothing, so it gets no
					// paths to write to.
					only
						? { id: photo.id, path: photo.path, [only]: true, ...extra }
						: isVideo(photo.path)
							? // A video: one frame as the thumbnail and the preview, and nothing analyzed.
								{ id: photo.id, path: photo.path, video: true, thumb: join(THUMB_DIR, `${photo.id}.jpg`), preview: join(PREVIEW_DIR, `${photo.id}.jpg`) }
							: { id: photo.id, path: photo.path, thumb: join(THUMB_DIR, `${photo.id}.jpg`), faceDir: FACE_DIR }
				) + '\n'
			);
		});
	}

	private async store(photo: PhotoRow, r: HelperResult) {
		// Embeddings first (async), then one synchronous transaction for all writes.
		const faces: { f: NonNullable<HelperResult['faces']>[number]; vec: Float32Array | null }[] = [];
		for (const f of r.faces ?? []) {
			faces.push({ f, vec: await embed(Buffer.from(f.crop, 'base64')) });
		}
		const text = (r.text ?? []).join('\n').trim();

		db.transaction(() => {
			if (isRemoved(photo.id)) {
				// Removed by the user while it was being analyzed: drop what the helper just wrote.
				for (const f of r.faces ?? []) rmSync(join(FACE_DIR, `${photo.id}_${f.index}.jpg`), { force: true });
				rmSync(join(THUMB_DIR, `${photo.id}.jpg`), { force: true });
				rmSync(join(PREVIEW_DIR, `${photo.id}.jpg`), { force: true });
				return;
			}
			clearAnalysis(photo.id, false);
			const addTag = db.prepare(
				'INSERT INTO photo_tags(photo_id, tag_id, confidence) VALUES(?, ?, ?) ON CONFLICT DO UPDATE SET confidence = max(confidence, excluded.confidence)'
			);
			for (const label of r.labels ?? []) {
				if (label.confidence < LABEL_MIN_CONFIDENCE) continue;
				const tag = classifyLabel(label.name);
				if (tag) addTag.run(photo.id, tagId(tag.type, tag.name), label.confidence);
			}
			if (text.length >= MIN_TEXT_CHARS) {
				addTag.run(photo.id, tagId('text', 'has text'), 1);
				db.prepare('INSERT INTO photo_text(rowid, body) VALUES(?, ?)').run(photo.id, text);
			}
			const addFace = db.prepare(
				'INSERT INTO faces(photo_id, idx, tag_id, x, y, w, h, quality, embedding) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)'
			);
			const used = new Set<number>();
			// Best faces first so they claim their person before blurrier ones.
			for (const { f, vec } of faces.sort((a, b) => b.f.quality - a.f.quality)) {
				const person = vec ? assignPerson(vec, f.quality, used) : null;
				if (person != null) {
					used.add(person);
					addTag.run(photo.id, person, 1);
				}
				const [x, y, w, h] = f.bbox;
				addFace.run(photo.id, f.index, person, x, y, w, h, f.quality, vec ? toBlob(vec) : null);
			}
			for (const c of dominantColors(r.colors)) addTag.run(photo.id, tagId('color', c.name), c.share);
			if (r.takenAt) {
				db.prepare("UPDATE photos SET taken_at = ?, taken_src = 'exif' WHERE id = ?").run(r.takenAt, photo.id);
			}
			db.prepare(
				"UPDATE photos SET status = 'done', error = NULL, width = ?, height = ?, color_scanned = 1, print_scanned = ?, faces_cropped = ?, analysed_at = datetime('now') WHERE id = ?"
			).run(
				r.width ?? null,
				r.height ?? null,
				isVideo(photo.path) ? 1 : 0,
				// An older helper's crops are tight to the face, and are left for the backfill.
				r.wideFaces || !r.faces?.length ? 1 : 0,
				photo.id
			);
			storePosition(photo.id, r.lat, r.lon);
			// Without a print (an older helper, or Vision gave none) it is left for the backfill.
			// A video gets none, so it never shows up in Find similar.
			if (r.print) storePrint(photo.id, r.print);
		})();
	}
}

/** Replace a photo's color tags and mark it color-scanned. */
/**
 * Keep the position read from a photo's file. One the photo was given instead, by the user or
 * from its folder's name (`geo_src`), stays unless the file turns out to have its own.
 */
function storePosition(id: number, lat: number | undefined, lon: number | undefined) {
	if (lat != null && lon != null) db.prepare('UPDATE photos SET lat = ?, lon = ?, geo_src = NULL WHERE id = ?').run(lat, lon, id);
	else db.prepare('UPDATE photos SET lat = NULL, lon = NULL WHERE id = ? AND geo_src IS NULL').run(id);
	db.prepare('UPDATE photos SET geo_scanned = 1 WHERE id = ?').run(id);
}

function storeColors(id: number, colors: HelperResult['colors']) {
	db.transaction(() => {
		if (isRemoved(id)) return;
		db.prepare("DELETE FROM photo_tags WHERE photo_id = ? AND tag_id IN (SELECT id FROM tags WHERE type = 'color')").run(id);
		const add = db.prepare('INSERT INTO photo_tags(photo_id, tag_id, confidence) VALUES(?, ?, ?)');
		for (const c of dominantColors(colors)) add.run(id, tagId('color', c.name), c.share);
		db.prepare('UPDATE photos SET color_scanned = 1 WHERE id = ?').run(id);
	})();
}

/** Store a photo's feature print, if it has one, and mark it print-scanned. */
function storePrint(id: number, print: string | undefined) {
	db.transaction(() => {
		if (isRemoved(id)) return;
		if (print) {
			db.prepare('INSERT OR REPLACE INTO photo_prints(photo_id, vec) VALUES(?, ?)').run(id, Buffer.from(print, 'base64'));
		}
		db.prepare('UPDATE photos SET print_scanned = 1 WHERE id = ?').run(id);
	})();
}

function markError(id: number, message: string) {
	db.prepare("UPDATE photos SET status = 'error', error = ? WHERE id = ? AND status != 'removed'").run(message, id);
}

function isRemoved(id: number): boolean {
	return db.prepare("SELECT 1 FROM photos WHERE id = ? AND status = 'removed'").get(id) != null;
}

/**
 * Remove derived data for a photo (tags, faces, text, feature print). With `all`, also its cached files, the
 * tags the user added and its place in collections; without, as when it is about to be analyzed
 * again, those stay.
 */
function clearAnalysis(id: number, all: boolean) {
	const faces = db.prepare('SELECT idx FROM faces WHERE photo_id = ?').all(id) as { idx: number }[];
	db.prepare('DELETE FROM photo_tags WHERE photo_id = ? AND (manual = 0 OR ?)').run(id, all ? 1 : 0);
	db.prepare('DELETE FROM faces WHERE photo_id = ?').run(id);
	db.prepare('DELETE FROM photo_text WHERE rowid = ?').run(id);
	db.prepare('DELETE FROM photo_prints WHERE photo_id = ?').run(id);
	if (all) {
		db.prepare('DELETE FROM collection_photos WHERE photo_id = ?').run(id);
		for (const f of faces) rmSync(join(FACE_DIR, `${id}_${f.idx}.jpg`), { force: true });
		rmSync(join(THUMB_DIR, `${id}.jpg`), { force: true });
		rmSync(join(PREVIEW_DIR, `${id}.jpg`), { force: true });
	}
}

function removePhoto(id: number) {
	clearAnalysis(id, true);
	db.prepare('DELETE FROM photos WHERE id = ?').run(id);
}

/** Remove a library folder from the index. Source files are untouched. */
export function removeRoot(rootId: number) {
	const ids = db.prepare('SELECT id FROM photos WHERE root_id = ?').all(rootId) as { id: number }[];
	db.transaction(() => {
		ids.forEach((row) => removePhoto(row.id));
		db.prepare('DELETE FROM roots WHERE id = ?').run(rootId);
		prunePeople();
	})();
	invalidateCentroids();
}

/** Delete people who no longer have any faces. */
function prunePeople() {
	db.prepare(
		"DELETE FROM tags WHERE type = 'person' AND id NOT IN (SELECT DISTINCT tag_id FROM faces WHERE tag_id IS NOT NULL)"
	).run();
}

/**
 * Take photos out of the index. Their rows stay as tombstones (status 'removed') so rescans
 * don't add the files back; the scan drops a row once the file itself is gone. The source files
 * are untouched. Returns how many were removed.
 */
export function excludePhotos(ids: number[]): number {
	const mark = db.prepare("UPDATE photos SET status = 'removed', error = NULL WHERE id = ? AND status != 'removed'");
	const changed = db.transaction(() => {
		let n = 0;
		for (const id of ids) {
			if (!mark.run(id).changes) continue;
			clearAnalysis(id, true);
			n++;
		}
		if (n) prunePeople();
		return n;
	})();
	if (changed) invalidateCentroids();
	return changed;
}

export function excludePhoto(id: number): boolean {
	return excludePhotos([id]) > 0;
}

export type TrashResult = { removed: number; failed: { id: number; message: string }[] };

/**
 * Move photos' files to the Trash and forget the photos. No tombstones are needed: the files are
 * no longer in the folder. A photo whose file can't be trashed is left in the index and listed
 * in `failed`.
 */
export async function trashPhotos(ids: number[]): Promise<TrashResult> {
	const find = db.prepare(`SELECT ${FILE} FROM photos WHERE id = ?`).pluck();
	const result: TrashResult = { removed: 0, failed: [] };
	// A batch at a time, to stay well inside the limit on a command's arguments.
	for (let i = 0; i < ids.length; i += 100) {
		const paths = new Map<number, string>();
		for (const id of ids.slice(i, i + 100)) {
			const path = find.get(id) as string | undefined;
			if (path != null) paths.set(id, path);
		}
		const errors = await moveToTrash([...paths.values()].filter((path) => existsSync(path)));
		const gone: number[] = [];
		for (const [id, path] of paths) {
			if (errors[path]) result.failed.push({ id, message: errors[path] });
			else gone.push(id);
		}
		if (!gone.length) continue;
		db.transaction(() => {
			for (const id of gone) removePhoto(id);
			prunePeople();
		})();
		invalidateCentroids();
		result.removed += gone.length;
	}
	return result;
}

/** As `trashPhotos` for one photo; throws if its file can't be trashed. */
export async function trashPhoto(id: number): Promise<boolean> {
	const { removed, failed } = await trashPhotos([id]);
	if (failed.length) throw new Error(failed[0].message);
	return removed > 0;
}

/** Put every removed photo back in the queue to be analyzed again. */
export function restoreRemoved() {
	db.prepare(
		"UPDATE photos SET status = CASE WHEN online_only THEN 'offline' ELSE 'pending' END WHERE status = 'removed'"
	).run();
	worker.kick();
}

export function retryErrors() {
	// A placeholder which could not be fetched from Dropbox goes back to waiting for that.
	db.prepare(
		"UPDATE photos SET status = CASE WHEN online_only THEN 'offline' ELSE 'pending' END, error = NULL WHERE status = 'error'"
	).run();
	worker.kick();
}

export function status() {
	const counts = Object.fromEntries(
		(db.prepare('SELECT status, COUNT(*) n FROM photos GROUP BY status').all() as { status: string; n: number }[]).map(
			(r) => [r.status, r.n]
		)
	);
	const recent = worker.recent;
	const perMinute =
		recent.length >= 2 && Date.now() - recent[recent.length - 1] < 30_000
			? ((recent.length - 1) * 60_000) / (recent[recent.length - 1] - recent[0])
			: 0;
	const evicted = db.prepare("SELECT COUNT(*) n FROM photos WHERE status = 'done' AND online_only = 1").get() as { n: number };
	return {
		counts: { pending: 0, done: 0, error: 0, offline: 0, removed: 0, ...counts, doneOnlineOnly: evicted.n },
		paused: worker.paused,
		mode: worker.mode,
		scanning: worker.isScanning,
		current: worker.current ? basename(worker.current) : null,
		perMinute: Math.round(perMinute),
		helperAvailable: worker.helperAvailable,
		faceModelAvailable: faceModelAvailable(),
		lastError: worker.lastError
	};
}

const g = globalThis as unknown as { __everyphotoWorker?: Worker };
export const worker = (g.__everyphotoWorker ??= new Worker());
