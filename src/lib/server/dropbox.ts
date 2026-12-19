// Dropbox API: fetches the originals of online-only photos, so that they can be analyzed without
// being downloaded into the library folder. It only ever reads: the one scope asked for is
// files.content.read. The API has no way to change what the desktop app keeps on this Mac.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createWriteStream, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { promisify } from 'node:util';
import { db, DOWNLOAD_DIR, getSetting, ORIGINAL_DIR, setSetting } from './db';
import { browserType } from './files';

// EVERYPHOTO_DROPBOX_API and EVERYPHOTO_DROPBOX_FOLDER point at a stand-in server and folder, for
// trying this out without a Dropbox account.
const API = process.env.EVERYPHOTO_DROPBOX_API ?? 'https://api.dropboxapi.com';
const CONTENT = process.env.EVERYPHOTO_DROPBOX_API ?? 'https://content.dropboxapi.com';
const AUTHORIZE = 'https://www.dropbox.com/oauth2/authorize';
const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const ORIGINAL_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const run = promisify(execFile);

// Everyphoto's own registration with Dropbox. The key is public: connecting uses PKCE and no
// secret. A user can connect with a key of their own instead, which is then in `settings`.
const APP_KEY = 'sg7omkexl5vakpg';
/** Where Dropbox sends the browser back to after the user approves. */
export const CALLBACK = '/api/dropbox/callback';
// The ports whose callback is registered with APP_KEY as a redirect URI: the app's and the dev
// server's. On any other, and with a key of the user's own, Dropbox shows a code to paste.
const REDIRECT_PORTS = ['41734', '41733'];

export class DropboxError extends Error {
	constructor(
		message: string,
		/** Trying again won't help: the file is not in Dropbox, or can't be downloaded. */
		readonly permanent = false,
		readonly retryAfterMs?: number
	) {
		super(message);
	}
}

let access: { token: string; expires: number } | null = null;

const forget = (key: string) => db.prepare('DELETE FROM settings WHERE key = ?').run(key);
const base64url = (data: Buffer) => data.toString('base64url');
const appKey = () => getSetting('dropbox_app_key', '') || APP_KEY;

/** The folder the Dropbox desktop app syncs to, or null when it isn't installed. */
export function dropboxFolder(): string | null {
	if (process.env.EVERYPHOTO_DROPBOX_FOLDER) return process.env.EVERYPHOTO_DROPBOX_FOLDER;
	try {
		const info = JSON.parse(readFileSync(join(homedir(), '.dropbox', 'info.json'), 'utf8')) as Record<
			string,
			{ path?: string }
		>;
		return info.personal?.path ?? info.business?.path ?? null;
	} catch {
		return null;
	}
}

export function dropboxConnected(): boolean {
	return getSetting('dropbox_refresh_token', '') !== '';
}

export function dropboxState() {
	const folder = dropboxFolder();
	return {
		folder: folder?.startsWith(homedir() + '/') ? '~' + folder.slice(homedir().length) : folder,
		appKey: getSetting('dropbox_app_key', ''),
		connected: dropboxConnected()
	};
}

/**
 * Start connecting: returns the page on dropbox.com where the user approves. From there Dropbox
 * sends the browser to CALLBACK on `port`, or, when `paste`, shows a code for the user to paste.
 */
export function beginConnect(port: string, ownKey?: string): { url: string; paste: boolean } {
	const verifier = base64url(randomBytes(32));
	setSetting('dropbox_verifier', verifier);
	if (ownKey) setSetting('dropbox_app_key', ownKey);
	else forget('dropbox_app_key');
	const params = new URLSearchParams({
		client_id: appKey(),
		response_type: 'code',
		code_challenge: base64url(createHash('sha256').update(verifier).digest()),
		code_challenge_method: 'S256',
		token_access_type: 'offline',
		scope: 'files.content.read'
	});
	const redirect = !ownKey && REDIRECT_PORTS.includes(port) ? `http://127.0.0.1:${port}${CALLBACK}` : null;
	if (redirect) {
		const state = base64url(randomBytes(32));
		setSetting('dropbox_state', state);
		setSetting('dropbox_redirect', redirect);
		params.set('redirect_uri', redirect);
		params.set('state', state);
	} else {
		forget('dropbox_state');
		forget('dropbox_redirect');
	}
	return { url: `${AUTHORIZE}?${params}`, paste: !redirect };
}

async function tokenRequest(params: Record<string, string>) {
	let res: Response;
	try {
		res = await fetch(`${API}/oauth2/token`, {
			method: 'POST',
			body: new URLSearchParams({ ...params, client_id: appKey() }),
			signal: AbortSignal.timeout(30_000)
		});
	} catch {
		throw new DropboxError('Could not reach Dropbox.');
	}
	const body = (await res.json().catch(() => ({}))) as {
		access_token?: string;
		refresh_token?: string;
		expires_in?: number;
		error_description?: string;
	};
	return { res, body };
}

function keep(body: { access_token?: string; expires_in?: number }) {
	access = { token: body.access_token!, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
}

/**
 * Finish connecting with the code from Dropbox: one the user pasted, or one that came to CALLBACK
 * with `state`, which has to be the value `beginConnect` made, since anything can open that page.
 */
export async function finishConnect(code: string, state?: string) {
	const redirect = getSetting('dropbox_redirect', '');
	const expected = Buffer.from(getSetting('dropbox_state', ''));
	const given = Buffer.from(state ?? '');
	if (redirect || state !== undefined) {
		if (!redirect || !expected.length || given.length !== expected.length || !timingSafeEqual(given, expected)) {
			throw new DropboxError('This is not the approval Everyphoto was waiting for. Start again from the Library page.', true);
		}
	}
	// Good for one try, and only a matching one: a stray request to CALLBACK doesn't end the wait.
	forget('dropbox_state');
	forget('dropbox_redirect');
	const { res, body } = await tokenRequest({
		grant_type: 'authorization_code',
		code,
		code_verifier: getSetting('dropbox_verifier', ''),
		...(redirect ? { redirect_uri: redirect } : {})
	});
	if (!res.ok || !body.refresh_token || !body.access_token) {
		throw new DropboxError(body.error_description ?? 'Dropbox did not accept the code.', true);
	}
	setSetting('dropbox_refresh_token', body.refresh_token);
	forget('dropbox_verifier');
	keep(body);
}

export function disconnect() {
	forget('dropbox_refresh_token');
	forget('dropbox_verifier');
	forget('dropbox_state');
	forget('dropbox_redirect');
	access = null;
}

async function accessToken(): Promise<string> {
	if (access && access.expires - Date.now() > 60_000) return access.token;
	const refresh = getSetting('dropbox_refresh_token', '');
	if (!refresh) throw new DropboxError('Dropbox is not connected.');
	const { res, body } = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh });
	if (res.status === 400 || res.status === 401) {
		disconnect();
		throw new DropboxError('Dropbox access was withdrawn. Connect it again on the Library page.');
	}
	if (!res.ok || !body.access_token) throw new DropboxError(`Dropbox sign-in failed (${res.status}).`);
	keep(body);
	return access!.token;
}

/** JSON for the Dropbox-API-Arg header, which has to be ASCII. */
function headerJson(value: unknown): string {
	return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

/** Whether a file in a library folder is one Dropbox can be asked for. */
export function inDropbox(localPath: string): boolean {
	const folder = dropboxFolder();
	return folder != null && localPath.startsWith(folder + '/');
}

/**
 * Download the original of a file in the Dropbox folder to `dest`, which is outside it. The local
 * file is not opened, so a placeholder stays a placeholder. Returns the size in bytes. Aborting
 * `signal` gives up on it, as an error that isn't permanent.
 */
export async function download(localPath: string, dest: string, signal?: AbortSignal): Promise<number> {
	const folder = dropboxFolder();
	if (!folder || !localPath.startsWith(folder + '/')) throw new DropboxError('Not in the Dropbox folder.', true);
	const arg = headerJson({ path: localPath.slice(folder.length) });
	for (let attempt = 0; ; attempt++) {
		const token = await accessToken();
		const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
		let res: Response;
		try {
			res = await fetch(`${CONTENT}/2/files/download`, {
				method: 'POST',
				headers: { authorization: `Bearer ${token}`, 'dropbox-api-arg': arg },
				signal: signal ? AbortSignal.any([signal, timeout]) : timeout
			});
		} catch {
			throw new DropboxError('Could not reach Dropbox.');
		}
		if (res.ok && res.body) {
			try {
				await pipeline(Readable.fromWeb(res.body as ReadableStream), createWriteStream(dest));
			} catch {
				throw new DropboxError('The download from Dropbox was interrupted.');
			}
			return statSync(dest).size;
		}
		const text = await res.text().catch(() => '');
		if (res.status === 401 && attempt === 0) {
			access = null; // expired early, or revoked: the refresh tells which
			continue;
		}
		if (res.status === 409) {
			let summary = text;
			try {
				summary = (JSON.parse(text) as { error_summary?: string }).error_summary ?? text;
			} catch {
				/* not JSON */
			}
			throw new DropboxError(`Dropbox could not provide the file (${summary.replace(/[/.]+$/, '')}).`, true);
		}
		if (res.status === 400) throw new DropboxError(`Dropbox rejected the request: ${text.slice(0, 200)}`, true);
		const retryAfter = Number(res.headers.get('retry-after'));
		throw new DropboxError(
			res.status === 401
				? 'Dropbox refused the app. Check that it has the files.content.read permission, then connect again.'
				: `Dropbox is not available right now (${res.status}).`,
			false,
			retryAfter > 0 ? retryAfter * 1000 : undefined
		);
	}
}

// --- videos to play ------------------------------------------------------------

const LINK_MAX_AGE_MS = 3 * 60 * 60 * 1000;
const links = new Map<string, { url: string; at: number }>();

/**
 * A link to a file in the Dropbox folder that a browser can play from, range requests and all,
 * without the file being downloaded here. Dropbox keeps one working for four hours.
 */
export async function temporaryLink(localPath: string): Promise<string> {
	const folder = dropboxFolder();
	if (!folder || !localPath.startsWith(folder + '/')) throw new DropboxError('Not in the Dropbox folder.', true);
	const known = links.get(localPath);
	if (known && Date.now() - known.at < LINK_MAX_AGE_MS) return known.url;
	for (let attempt = 0; ; attempt++) {
		const token = await accessToken();
		let res: Response;
		try {
			res = await fetch(`${API}/2/files/get_temporary_link`, {
				method: 'POST',
				headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
				body: JSON.stringify({ path: localPath.slice(folder.length) }),
				signal: AbortSignal.timeout(30_000)
			});
		} catch {
			throw new DropboxError('Could not reach Dropbox.');
		}
		if (res.status === 401 && attempt === 0) {
			access = null;
			continue;
		}
		const body = (await res.json().catch(() => ({}))) as { link?: string; error_summary?: string };
		if (!res.ok || !body.link) {
			throw new DropboxError(`Dropbox could not provide the file (${body.error_summary ?? res.status}).`, res.status === 409);
		}
		if (links.size > 500) links.clear();
		links.set(localPath, { url: body.link, at: Date.now() });
		return body.link;
	}
}

// --- originals to look at ------------------------------------------------------

const fetching = new Map<number, Promise<string>>();

/** Delete the fetched originals that are more than a day old. */
export function pruneOriginals() {
	for (const name of readdirSync(ORIGINAL_DIR)) {
		const file = join(ORIGINAL_DIR, name);
		try {
			if (Date.now() - statSync(file).mtimeMs > ORIGINAL_MAX_AGE_MS) rmSync(file, { force: true });
		} catch {
			/* gone already */
		}
	}
}

/**
 * A copy of an online-only photo that a browser can show, fetched from Dropbox: the original
 * itself, or a JPEG made from it when it is HEIC, RAW and the like. Kept in the data directory
 * for a day, so that opening the photo again doesn't download it again.
 */
export function viewableOriginal(id: number, localPath: string): Promise<string> {
	const ext = localPath.slice(localPath.lastIndexOf('.')).toLowerCase();
	const asIs = browserType(localPath) != null;
	const kept = join(ORIGINAL_DIR, asIs ? `${id}${ext}` : `${id}.jpg`);
	try {
		if (Date.now() - statSync(kept).mtimeMs < ORIGINAL_MAX_AGE_MS) return Promise.resolve(kept);
	} catch {
		/* not fetched yet */
	}
	let pending = fetching.get(id);
	if (!pending) {
		pending = (async () => {
			const temp = join(DOWNLOAD_DIR, `view-${id}${ext}`);
			try {
				await download(localPath, temp);
				if (asIs) renameSync(temp, kept);
				else await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', '-Z', '2560', temp, '--out', kept]);
				return kept;
			} finally {
				rmSync(temp, { force: true });
				fetching.delete(id);
			}
		})();
		fetching.set(id, pending);
	}
	return pending;
}
