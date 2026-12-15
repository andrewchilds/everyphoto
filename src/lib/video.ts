/** Videos are indexed as a still from one second in: shown and dated, never tagged. */
export const VIDEO_EXTENSIONS = ['.mov', '.mp4', '.m4v'];

export function isVideo(path: string): boolean {
	const lower = path.toLowerCase();
	return VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** The media type a video is served with. */
export function videoType(path: string): string {
	return path.toLowerCase().endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
}
