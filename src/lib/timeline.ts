// Layout of the Photos page grid, worked out from the outline /api/photos/timeline sends, so
// the page has its full height and every tile's place before any photo rows are fetched.

export type TimelineMonth = { key: string; shapes: string };

/** Space between tiles, and the height of a group's heading. Both match the page's CSS. */
export const GAP = 6;
export const HEAD = 44;

/**
 * The orders the results can be in: by the date taken either way, by how much a photo looks like
 * the `similar` filter's (only with that filter, and then the order unless another is asked for),
 * or by file size. Only the orders by date have months to group by.
 */
export const SORTS = ['newest', 'oldest', 'closest', 'size'] as const;
export type Sort = (typeof SORTS)[number];
export const byDate = (sort: Sort) => sort === 'newest' || sort === 'oldest';
/** The order `?sort=` asks for, given whether the filter has `similar`. */
export function sortFor(value: string | null, similar: boolean): Sort {
	const sort = SORTS.find((s) => s === value);
	if (!sort || (sort === 'closest' && !similar)) return similar ? 'closest' : 'newest';
	return sort;
}

/** What the grid's headings divide it by. */
export const GROUPINGS = ['month', 'year', 'none'] as const;
export type Grouping = (typeof GROUPINGS)[number];

/**
 * Merge the outline's months into the groups the grid is laid out in: the months themselves,
 * years (key `YYYY`), or one group with everything (key `all`). The order of photos is the same.
 */
export function groupMonths(months: TimelineMonth[], by: Grouping): TimelineMonth[] {
	if (by === 'month') return months;
	const out: { key: string; parts: string[] }[] = [];
	for (const m of months) {
		const key = by === 'year' ? m.key.slice(0, 4) : 'all';
		if (out[out.length - 1]?.key !== key) out.push({ key, parts: [] });
		out[out.length - 1].parts.push(m.shapes);
	}
	return out.map((g) => ({ key: g.key, shapes: g.parts.join('') }));
}

/** Decode one character of `shapes`: see `listTimeline` in server/query.ts. */
const shapeCode = (shapes: string, i: number) => shapes.charCodeAt(i) - 33;
const aspectAt = (shapes: string, i: number) => 0.5 + shapeCode(shapes, i) / 45;

export type MonthLayout = {
	key: string;
	shapes: string;
	/** Index of the month's first photo in the whole result set. */
	start: number;
	/** Offset of the month's heading from the top of the grid, and its height with the heading. */
	top: number;
	height: number;
	/** The cell each row starts at, then the cell count: one more entry than there are rows. */
	rows: number[];
	/** Face mode: which of the month's photos each cell belongs to. Otherwise a cell is a photo. */
	cells: Uint32Array | null;
};
/** `months` holds the groups, whatever they are grouped by; `head` is the height of their headings. */
export type Layout = { months: MonthLayout[]; height: number; width: number; tile: number; head: number };
/** One tile: the photo's index in the result set, which of its faces (face mode), and its width. */
export type Cell = { c: number; index: number; face: number; width: number };
export type Row = { r: number; cells: Cell[] };

/**
 * Lay every group out in rows `tile` high that fill `width`, under a heading `head` high (0 for
 * none). Photos keep their aspect ratio and each full row is stretched to the width; in face mode
 * every face is a `tile` square.
 */
export function buildLayout(months: TimelineMonth[], width: number, tile: number, faces: boolean, head = HEAD): Layout {
	const out: MonthLayout[] = [];
	let start = 0;
	let top = 0;
	for (const { key, shapes } of months) {
		const rows = [0];
		let cells: Uint32Array | null = null;
		if (width <= 0) {
			// Not measured yet: no rows.
		} else if (faces) {
			const list: number[] = [];
			for (let i = 0; i < shapes.length; i++) for (let k = shapeCode(shapes, i); k > 0; k--) list.push(i);
			cells = Uint32Array.from(list);
			const perRow = Math.max(1, Math.floor((width + GAP) / (tile + GAP)));
			for (let c = perRow; c < list.length; c += perRow) rows.push(c);
			if (list.length) rows.push(list.length);
		} else {
			let used = 0;
			for (let i = 0; i < shapes.length; i++) {
				const base = Math.min(aspectAt(shapes, i) * tile, width);
				if (i > rows[rows.length - 1] && used + GAP + base > width) {
					rows.push(i);
					used = base;
				} else {
					used += (used ? GAP : 0) + base;
				}
			}
			rows.push(shapes.length);
		}
		const n = rows.length - 1;
		const height = head + Math.max(0, n * (tile + GAP) - GAP);
		out.push({ key, shapes, start, top, height, rows, cells });
		start += shapes.length;
		top += height;
	}
	return { months: out, height: top, width, tile, head };
}

/** Index of the last entry of ascending `list` that is <= x, or -1. */
function lastAtMost(list: ArrayLike<number>, x: number, length = list.length): number {
	let lo = 0;
	let hi = length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (list[mid] <= x) lo = mid + 1;
		else hi = mid;
	}
	return lo - 1;
}

function monthAt(layout: Layout, test: (m: MonthLayout) => boolean): number {
	// Last month passing `test`, which holds for a prefix of the months.
	let lo = 0;
	let hi = layout.months.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (test(layout.months[mid])) lo = mid + 1;
		else hi = mid;
	}
	return lo - 1;
}

/** Offset of a row's top edge from the top of the grid. */
export function rowTop(layout: Layout, month: number, row: number): number {
	return layout.months[month].top + layout.head + row * (layout.tile + GAP);
}

/** The tiles of one row. */
export function rowCells(layout: Layout, month: number, row: number): Cell[] {
	const m = layout.months[month];
	const from = m.rows[row];
	const to = m.rows[row + 1];
	const out: Cell[] = [];
	if (m.cells) {
		for (let c = from; c < to; c++) {
			let first = c;
			while (first > 0 && m.cells[first - 1] === m.cells[c]) first--;
			out.push({ c, index: m.start + m.cells[c], face: c - first, width: layout.tile });
		}
		return out;
	}
	let aspects = 0;
	let bases = 0;
	for (let c = from; c < to; c++) {
		aspects += aspectAt(m.shapes, c);
		bases += Math.min(aspectAt(m.shapes, c) * layout.tile, layout.width);
	}
	// The last row of a month keeps its natural widths.
	const last = row === m.rows.length - 2;
	const spare = last ? 0 : Math.max(0, layout.width - GAP * (to - from - 1) - bases);
	for (let c = from; c < to; c++) {
		const aspect = aspectAt(m.shapes, c);
		const width = Math.min(aspect * layout.tile, layout.width) + (spare * aspect) / aspects;
		out.push({ c, index: m.start + c, face: 0, width });
	}
	return out;
}

/** The month and row holding the photo at `index` in the result set. */
export function locate(layout: Layout, index: number): { month: number; row: number } | null {
	const month = monthAt(layout, (m) => m.start <= index);
	const m = layout.months[month];
	if (!m || index >= m.start + m.shapes.length || m.rows.length < 2) return null;
	let cell = index - m.start;
	if (m.cells) {
		// First cell of that photo, or of the next one that has any.
		cell = lastAtMost(m.cells, cell - 1) + 1;
		if (cell >= m.cells.length) cell = m.cells.length - 1;
	}
	return { month, row: lastAtMost(m.rows, cell, m.rows.length - 1) };
}

/** The row at offset `y` from the top of the grid, and the index of its first photo. */
export function rowAt(layout: Layout, y: number): { month: number; row: number; index: number } | null {
	const month = Math.max(monthAt(layout, (m) => m.top <= y), 0);
	const m = layout.months[month];
	if (!m || m.rows.length < 2) return null;
	const row = Math.min(Math.max(Math.floor((y - m.top - layout.head) / (layout.tile + GAP)), 0), m.rows.length - 2);
	const cell = m.rows[row];
	return { month, row, index: m.start + (m.cells ? m.cells[cell] : cell) };
}

/** The rows that overlap the band from `lo` to `hi` (offsets from the top of the grid), by month. */
export function rowsBetween(layout: Layout, lo: number, hi: number): Map<number, Row[]> {
	const out = new Map<number, Row[]>();
	const step = layout.tile + GAP;
	for (let i = Math.max(monthAt(layout, (m) => m.top <= lo), 0); i < layout.months.length; i++) {
		const m = layout.months[i];
		if (m.top > hi) break;
		const first = Math.max(Math.floor((lo - m.top - layout.head) / step), 0);
		const last = Math.min(Math.floor((hi - m.top - layout.head) / step), m.rows.length - 2);
		const rows: Row[] = [];
		for (let r = first; r <= last; r++) rows.push({ r, cells: rowCells(layout, i, r) });
		if (rows.length) out.set(i, rows);
	}
	return out;
}
