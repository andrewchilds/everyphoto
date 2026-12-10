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
// The paths are passed as arguments, never interpolated into the script. It prints the files it
// could not move, as JSON: path to reason.
const TRASH_SCRIPT = `function run(argv) {
	ObjC.import('Foundation');
	var failed = {};
	argv.forEach(function (path) {
		var err = $();
		var ok = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(path), null, err);
		if (!ok) failed[path] = err.localizedDescription.js;
	});
	return JSON.stringify(failed);
}`;

/**
 * Move files to the Trash. This is the only operation that touches a library folder, and only
 * ever for photos the user asked to delete. Resolves to the reason for each file that could not
 * be moved, by path.
 */
export function moveToTrash(paths: string[]): Promise<Record<string, string>> {
	if (!paths.length) return Promise.resolve({});
	return new Promise((resolve, reject) => {
		execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', TRASH_SCRIPT, ...paths], (err, out, stderr) => {
			if (err) return reject(new Error(stderr.trim().replace(/^.*?execution error: (Error: )*/, '').replace(/ \(-?\d+\)$/, '') || err.message));
			try {
				resolve(JSON.parse(out));
			} catch {
				reject(new Error('Could not read the result of moving files to the Trash'));
			}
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
