/** The id of the built-in Starred collection, which can't be renamed or deleted. */
export const STARRED = 1;

/** `count` is the photos in it; `covers` its newest few photo ids, where they were asked for. */
export type Collection = { id: number; name: string; count: number; covers?: number[] };
