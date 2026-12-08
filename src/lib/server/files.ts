import { error } from '@sveltejs/kit';
import { readFile } from 'node:fs/promises';

const TYPES: Record<string, string> = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	gif: 'image/gif',
	webp: 'image/webp'
};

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
