/** Videos are indexed as a still of their first frame: shown and dated, never tagged. */
export const VIDEO_EXTENSIONS = ['.mov', '.mp4', '.m4v'];

export function isVideo(path: string): boolean {
	const lower = path.toLowerCase();
	return VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}
