import { json } from '@sveltejs/kit';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { RequestHandler } from './$types';

const run = promisify(execFile);

// Opens the native macOS folder picker and returns the chosen path (null if cancelled).
export const POST: RequestHandler = async () => {
	try {
		const { stdout } = await run('/usr/bin/osascript', [
			'-e',
			'POSIX path of (choose folder with prompt "Choose a photo folder to index")'
		]);
		return json({ path: stdout.trim().replace(/\/$/, '') || null });
	} catch {
		return json({ path: null });
	}
};
