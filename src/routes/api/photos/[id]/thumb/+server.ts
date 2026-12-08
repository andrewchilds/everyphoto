import { join } from 'node:path';
import { THUMB_DIR } from '#lib/server/db.ts';
import { serveFile } from '#lib/server/files.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) =>
	serveFile(join(THUMB_DIR, `${Number(params.id)}.jpg`), 'image/jpeg');
