import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// The app was called Photomap. A data directory and database from then keep being used where
// they are, under their old names. PHOTOMAP_DATA is still read, so that a script which sets it
// never falls through to the default directory.
function defaultDataDir(): string {
	const support = join(homedir(), 'Library', 'Application Support');
	const current = join(support, 'everyphoto');
	const legacy = join(support, 'photomap');
	return !existsSync(current) && existsSync(legacy) ? legacy : current;
}

export const DATA_DIR =
	process.env.EVERYPHOTO_DATA ?? process.env.PHOTOMAP_DATA ?? defaultDataDir();
export const THUMB_DIR = join(DATA_DIR, 'thumbs');
export const FACE_DIR = join(DATA_DIR, 'faces');
export const PREVIEW_DIR = join(DATA_DIR, 'previews');
/** Originals fetched from Dropbox, each kept only while it is analyzed. */
export const DOWNLOAD_DIR = join(DATA_DIR, 'downloads');
/** Online-only photos fetched from Dropbox to look at, kept for a day. */
export const ORIGINAL_DIR = join(DATA_DIR, 'originals');

for (const dir of [DATA_DIR, THUMB_DIR, FACE_DIR, PREVIEW_DIR, DOWNLOAD_DIR, ORIGINAL_DIR]) mkdirSync(dir, { recursive: true });

// Survive Vite HMR: keep one connection per process.
const g = globalThis as unknown as { __everyphotoDb?: Database.Database };

/**
 * SQL for where a photo's file is, in a query of `photos` under that name. `photos.rel_path` is
 * the path below the photo's library folder, so that an index still holds when the folder is
 * somewhere else: on another Mac, or under another name.
 */
export const FILE = "(SELECT rtrim(r.path, '/') || '/' || photos.rel_path FROM roots r WHERE r.id = photos.root_id)";

const WHOLE_PATH = 'path TEXT NOT NULL UNIQUE';

/**
 * Make the paths of photos relative to their library folders, in a database from before they
 * were. The column was unique, which SQLite can't take back, so the table is made again: under
 * another name, then put in place of the old one, with foreign keys off so that dropping the old
 * one deletes nothing that refers to it. `made` is the statement that made the table, with the
 * columns added to it since.
 *
 * The column gets a new name, so that a build from before fails on this database: it would take
 * every path for a file it had not seen, and drop every photo it knew as gone.
 */
function relativePaths(db: Database.Database, made: string) {
	const indexes = db
		.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'photos' AND sql IS NOT NULL")
		.pluck()
		.all() as string[];
	const roots = (db.prepare('SELECT path FROM roots').pluck().all() as string[]).sort((a, b) => b.length - a.length);
	const dismissed = db.prepare("SELECT value FROM settings WHERE key = 'trips.dismissed'").pluck().get() as string | undefined;
	db.pragma('foreign_keys = OFF');
	try {
		db.transaction(() => {
			db.exec(made.replace(/^CREATE TABLE\s+"?photos"?/, 'CREATE TABLE photos_new').replace(WHOLE_PATH, 'rel_path TEXT NOT NULL'));
			// A path that isn't in its library folder stays whole: no file is found for it, and the
			// scan drops the row.
			db.exec(`
				INSERT INTO photos_new SELECT * FROM photos;
				UPDATE photos_new SET rel_path = substr(photos_new.rel_path, length(rtrim(r.path, '/')) + 2)
				FROM roots r
				WHERE r.id = photos_new.root_id
				  AND substr(photos_new.rel_path, 1, length(rtrim(r.path, '/')) + 1) = rtrim(r.path, '/') || '/';
				DROP TABLE photos;
				ALTER TABLE photos_new RENAME TO photos;
			`);
			for (const sql of indexes) db.exec(sql);
			// The suggested trips the user turned down are known by their folder (suggest.ts).
			if (dismissed) {
				const keys = (JSON.parse(dismissed) as string[]).map((key) => {
					const root = roots.find((r) => key.startsWith(r + '/') || key.startsWith(r + '|'));
					return root ? key.slice(root.length).replace(/^\//, '') : key;
				});
				db.prepare("UPDATE settings SET value = ? WHERE key = 'trips.dismissed'").run(JSON.stringify(keys));
			}
			const broken = db.pragma('foreign_key_check') as unknown[];
			if (broken.length) throw new Error(`Could not make photo paths relative: ${broken.length} rows would lose their photo`);
		})();
	} finally {
		db.pragma('foreign_keys = ON');
	}
}

function open(): Database.Database {
	const legacy = join(DATA_DIR, 'photomap.db');
	const db = new Database(existsSync(legacy) ? legacy : join(DATA_DIR, 'everyphoto.db'));
	db.pragma('journal_mode = WAL');
	db.pragma('synchronous = NORMAL');
	db.pragma('foreign_keys = ON');
	db.pragma('busy_timeout = 5000');
	db.exec(`
		CREATE TABLE IF NOT EXISTS roots (
			id INTEGER PRIMARY KEY,
			path TEXT NOT NULL UNIQUE,
			added_at TEXT NOT NULL DEFAULT (datetime('now')),
			scanned_at TEXT
		);
		CREATE TABLE IF NOT EXISTS photos (
			id INTEGER PRIMARY KEY,
			root_id INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
			rel_path TEXT NOT NULL,           -- below the library folder: '2012/lisbon/IMG_0001.jpg'
			size INTEGER NOT NULL,
			mtime INTEGER NOT NULL,
			-- local wall-clock time, 'YYYY-MM-DDTHH:MM:SS'
			taken_at TEXT NOT NULL,
			taken_src TEXT NOT NULL,          -- exif | name | mtime
			width INTEGER,
			height INTEGER,
			status TEXT NOT NULL,             -- pending | done | error | offline (placeholder, never analyzed) | removed
			error TEXT,
			analysed_at TEXT
		);
		CREATE INDEX IF NOT EXISTS photos_taken ON photos(taken_at DESC, id DESC);
		CREATE INDEX IF NOT EXISTS photos_status ON photos(status, taken_at DESC);

		CREATE TABLE IF NOT EXISTS tags (
			id INTEGER PRIMARY KEY,
			type TEXT NOT NULL,               -- person | object | theme | text | color
			name TEXT NOT NULL,
			auto INTEGER NOT NULL DEFAULT 0,  -- person tags: 1 until the user names them
			UNIQUE(type, name)
		);
		CREATE TABLE IF NOT EXISTS photo_tags (
			photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
			tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
			confidence REAL NOT NULL DEFAULT 1,
			manual INTEGER NOT NULL DEFAULT 0, -- 1 when the user added this tag by hand
			PRIMARY KEY (photo_id, tag_id)
		) WITHOUT ROWID;
		CREATE INDEX IF NOT EXISTS photo_tags_tag ON photo_tags(tag_id, photo_id);

		CREATE TABLE IF NOT EXISTS faces (
			id INTEGER PRIMARY KEY,
			photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
			idx INTEGER NOT NULL,
			tag_id INTEGER REFERENCES tags(id) ON DELETE SET NULL,
			x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
			quality REAL NOT NULL,
			manual INTEGER NOT NULL DEFAULT 0, -- 1 when the user assigned this face by hand
			embedding BLOB
		);
		CREATE INDEX IF NOT EXISTS faces_photo ON faces(photo_id);
		-- A person's faces, best first, with the photo each is in: the People page is answered
		-- from this alone. A row of the table holds an embedding and fills a page by itself.
		CREATE INDEX IF NOT EXISTS faces_person ON faces(tag_id, quality DESC, photo_id);
		DROP INDEX IF EXISTS faces_tag; -- the same without the last two columns

		CREATE VIRTUAL TABLE IF NOT EXISTS photo_text USING fts5(body, tokenize = 'unicode61 remove_diacritics 2');

		CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

		-- Groups of photos the user puts together by hand. Row 1 is the built-in Starred.
		CREATE TABLE IF NOT EXISTS collections (
			id INTEGER PRIMARY KEY,
			name TEXT NOT NULL UNIQUE COLLATE NOCASE,
			created_at TEXT NOT NULL DEFAULT (datetime('now'))
		);
		CREATE TABLE IF NOT EXISTS collection_photos (
			collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
			photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
			added_at TEXT NOT NULL DEFAULT (datetime('now')),
			PRIMARY KEY (collection_id, photo_id)
		) WITHOUT ROWID;
		CREATE INDEX IF NOT EXISTS collection_photos_photo ON collection_photos(photo_id, collection_id);
		INSERT OR IGNORE INTO collections(id, name) VALUES (1, 'Starred');

		-- Trips worked out from where and when photos were taken (trips.ts): every photo taken
		-- from start_at to end_at. AUTOINCREMENT so that a link to a trip that has gone never
		-- finds a later one.
		CREATE TABLE IF NOT EXISTS trips (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			start_at TEXT NOT NULL,
			end_at TEXT NOT NULL,
			name TEXT NOT NULL,               -- the name it was given, like 'Lisbon 2012'
			custom_name TEXT,                 -- the user's name for it, if they gave it one
			places TEXT NOT NULL DEFAULT '[]', -- JSON array of the towns it stopped in
			hidden INTEGER NOT NULL DEFAULT 0 -- 1 once the user has said it is not a trip
		);

		-- Vision feature prints, for finding photos that look alike: unit-length float32 vectors.
		-- In their own table so that scans of photos don't have to read past them.
		CREATE TABLE IF NOT EXISTS photo_prints (
			photo_id INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
			vec BLOB NOT NULL
		);
	`);
	// A photo's path was the whole of it, in a column called path that was unique by itself.
	const made = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'photos'").pluck().get() as string;
	if (made.includes(WHOLE_PATH)) relativePaths(db, made);
	// photos_root was the same without the path.
	db.exec(`
		DROP INDEX IF EXISTS photos_root;
		CREATE UNIQUE INDEX IF NOT EXISTS photos_file ON photos(root_id, rel_path);
	`);

	// Geolocation columns (added after the first release).
	const cols = (db.prepare('PRAGMA table_info(photos)').all() as { name: string }[]).map((c) => c.name);
	if (!cols.includes('lat')) {
		db.exec(`
			ALTER TABLE photos ADD COLUMN lat REAL;
			ALTER TABLE photos ADD COLUMN lon REAL;
			-- 0 for photos analyzed before GPS was read; the worker backfills them.
			ALTER TABLE photos ADD COLUMN geo_scanned INTEGER NOT NULL DEFAULT 0;
		`);
	}
	db.exec('CREATE INDEX IF NOT EXISTS photos_geo ON photos(lat, lon) WHERE lat IS NOT NULL');
	// Color tags (added later still). 0 for photos analyzed before them; the worker backfills.
	if (!cols.includes('color_scanned')) {
		db.exec('ALTER TABLE photos ADD COLUMN color_scanned INTEGER NOT NULL DEFAULT 0');
	}
	db.exec("CREATE INDEX IF NOT EXISTS photos_color_todo ON photos(id) WHERE color_scanned = 0 AND status = 'done'");

	// Feature prints (photo_prints). 0 for photos analyzed before them; the worker backfills.
	if (!cols.includes('print_scanned')) {
		db.exec('ALTER TABLE photos ADD COLUMN print_scanned INTEGER NOT NULL DEFAULT 0');
	}
	db.exec("CREATE INDEX IF NOT EXISTS photos_print_todo ON photos(id) WHERE print_scanned = 0 AND status = 'done'");

	// Where a position came from when it wasn't read from the file: 'folder', from a place in the
	// name of the photo's folder (suggest.ts), or 'manual', given by the user. NULL otherwise.
	if (!cols.includes('geo_src')) {
		db.exec('ALTER TABLE photos ADD COLUMN geo_src TEXT');
	}

	// Face crops with more of the photo around the face. 0 for photos whose faces were cropped
	// tight to the face; the worker crops them again.
	if (!cols.includes('faces_cropped')) {
		db.exec(`
			ALTER TABLE photos ADD COLUMN faces_cropped INTEGER NOT NULL DEFAULT 1;
			UPDATE photos SET faces_cropped = 0 WHERE id IN (SELECT photo_id FROM faces);
		`);
	}
	// Photos whose file has become a cloud placeholder since it was analyzed stay in the index,
	// flagged online_only. Added before the index below, which names the column.
	if (!cols.includes('online_only')) {
		db.exec(`
			ALTER TABLE photos ADD COLUMN online_only INTEGER NOT NULL DEFAULT 0;
			UPDATE photos SET online_only = 1 WHERE status = 'offline';
		`);
	}
	// photos_faces_todo was the same without online_only, which the worker can't crop again.
	db.exec(`
		DROP INDEX IF EXISTS photos_faces_todo;
		CREATE INDEX IF NOT EXISTS photos_faces_recrop ON photos(id) WHERE faces_cropped = 0 AND status = 'done' AND online_only = 0;
		CREATE INDEX IF NOT EXISTS photos_faces_recrop_remote ON photos(id) WHERE faces_cropped = 0 AND status = 'done' AND online_only = 1;
	`);
	// Before that column they were set back to 'offline' and hidden, with their analysis left in
	// place: bring back the ones that still have a thumbnail. Checked on every start, because a
	// server still running the older code can hide more of them after the column was added.
	const evicted = db
		.prepare("SELECT id FROM photos WHERE status = 'offline' AND analysed_at IS NOT NULL")
		.all() as { id: number }[];
	if (evicted.length) {
		const restore = db.prepare("UPDATE photos SET status = 'done', online_only = 1 WHERE id = ?");
		db.transaction(() => {
			for (const { id } of evicted) if (existsSync(join(THUMB_DIR, `${id}.jpg`))) restore.run(id);
		})();
	}

	// Tags the user added by hand, which analyzing the photo again must keep.
	const tagCols = (db.prepare('PRAGMA table_info(photo_tags)').all() as { name: string }[]).map((c) => c.name);
	if (!tagCols.includes('manual')) {
		db.exec('ALTER TABLE photo_tags ADD COLUMN manual INTEGER NOT NULL DEFAULT 0');
	}

	// The gray color tag was called "grey". The tag keeps its id, so links to it still work; where
	// both are there, the photos of the old one move to the new.
	const grey = db.prepare("SELECT id FROM tags WHERE type = 'color' AND name = 'grey'").pluck().get() as number | undefined;
	if (grey != null) {
		const gray = db.prepare("SELECT id FROM tags WHERE type = 'color' AND name = 'gray'").pluck().get() as number | undefined;
		if (gray == null) db.prepare("UPDATE tags SET name = 'gray' WHERE id = ?").run(grey);
		else {
			db.transaction(() => {
				db.prepare('INSERT OR IGNORE INTO photo_tags(photo_id, tag_id, confidence, manual) SELECT photo_id, ?, confidence, manual FROM photo_tags WHERE tag_id = ?').run(gray, grey);
				db.prepare('DELETE FROM tags WHERE id = ?').run(grey);
			})();
		}
	}

	// Trips the user has said are not trips.
	const tripCols = (db.prepare('PRAGMA table_info(trips)').all() as { name: string }[]).map((c) => c.name);
	if (!tripCols.includes('hidden')) {
		db.exec('ALTER TABLE trips ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0');
	}

	// Great-circle distance in km.
	db.function('haversine_km', { deterministic: true }, (lat1: number, lon1: number, lat2: number, lon2: number) => {
		const rad = Math.PI / 180;
		const a =
			Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
			Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
		return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(a)));
	});
	return db;
}

export const db = (g.__everyphotoDb ??= open());

export function getSetting(key: string, fallback: string): string {
	const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
		| { value: string }
		| undefined;
	return row?.value ?? fallback;
}

export function setSetting(key: string, value: string) {
	db.prepare(
		'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
	).run(key, value);
}

export function tagId(type: string, name: string, auto = 0): number {
	const row = db.prepare('SELECT id FROM tags WHERE type = ? AND name = ?').get(type, name) as
		| { id: number }
		| undefined;
	if (row) return row.id;
	return Number(
		db.prepare('INSERT INTO tags(type, name, auto) VALUES(?, ?, ?)').run(type, name, auto)
			.lastInsertRowid
	);
}
