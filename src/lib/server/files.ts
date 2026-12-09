import { error } from '@sveltejs/kit';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const TYPES: Record<string, string> = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	gif: 'image/gif',
	webp: 'image/webp'
};

// NSFileManager's trashItem, via JavaScript for Automation. The path is passed as an argument,
// never interpolated into the script.
const TRASH_SCRIPT = `function run(argv) {
	ObjC.import('Foundation');
	var err = $();
	var ok = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(argv[0]), null, err);
	if (!ok) throw new Error(err.localizedDescription.js);
}`;

/**
 * Move a file to the Trash. This is the only operation that touches a library folder, and only
 * ever for a single photo the user asked to delete.
 */
export function moveToTrash(path: string): Promise<void> {
	return new Promise((resolve, reject) => {
		execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', TRASH_SCRIPT, path], (err, _out, stderr) => {
			if (err) reject(new Error(stderr.trim().replace(/^.*?execution error: (Error: )*/, '').replace(/ \(-?\d+\)$/, '') || err.message));
			else resolve();
		});
	});
}

export function browserType(path: string): string | undefined {
	return TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()];
}

export async function serveFile(path: string, type: string, cache = 'private, max-age=86400') {
	let data: Buffer;
	try {
		data = await readFile(path);
	} catch {
		error(404, 'File not available');
	}
	return new Response(new Uint8Array(data), {
		headers: { 'content-type': type, 'cache-control': cache }
	});
}
