<script lang="ts">
	import { tripDates, type Trip } from '#lib/trips.ts';

	// The trips as a timeline: a row for each year, January at the left edge and December at the
	// right, with every trip a block of small thumbnails from the day it started to the day it
	// ended. A trip that runs over New Year has a block in both years.
	let { trips }: { trips: Trip[] } = $props();

	/** The width a thumbnail aims for and its height, in sync with `.tiles` in the CSS. */
	const TILE = 24;
	const ROWS = 3;
	/** The frame around a block's thumbnails, in sync with `.block`. */
	const FRAME = 2;
	/** Kept between two blocks when short trips have to be moved apart. */
	const GAP = 4;
	/** A name with less room than this isn't shown; it is still in the block's tooltip. */
	const MIN_LABEL = 40;
	const DAY = 86400e3;

	type Block = { trip: Trip; x: number; w: number; cols: number; tiles: number[]; label: { left?: number; right?: number; width: number } | null };

	let width = $state(0);

	const dayStart = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
	/** A colour of the trip's own, the same each time. Neighbouring ids get hues far apart. */
	const colour = (t: Trip) => `oklch(0.64 0.15 ${Math.round((t.id * 137.508) % 360)})`;

	const monthName = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
	const MONTHS = Array.from({ length: 12 }, (_, m) => monthName.format(Date.UTC(2001, m, 1)));
	const monthStart = (year: number, m: number) => (Date.UTC(year, m, 1) - Date.UTC(year, 0, 1)) / (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1));

	/** `n` of `ids`, spread evenly across them. */
	const spread = (ids: number[], n: number) => Array.from({ length: n }, (_, i) => ids[Math.floor(((i + 0.5) * ids.length) / n)]);

	function layout(year: number, inYear: Trip[], w: number): Block[] {
		const from = Date.UTC(year, 0, 1);
		const to = Date.UTC(year + 1, 0, 1);
		const blocks = inYear
			.map((trip) => {
				const start = dayStart(trip.start_at);
				const end = dayStart(trip.end_at) + DAY;
				const a = Math.max(start, from);
				const b = Math.min(end, to);
				const x = ((a - from) / (to - from)) * w;
				// The part of the trip in this year shows that part of its photos.
				const covers = trip.covers ?? [];
				const lo = Math.floor(((a - start) / (end - start)) * covers.length);
				const hi = Math.ceil(((b - start) / (end - start)) * covers.length);
				const ids = covers.slice(Math.min(lo, Math.max(covers.length - 1, 0)), Math.max(hi, lo + 1));
				return { trip, x, w: Math.max(((b - a) / (to - from)) * w, TILE + 2 * FRAME), ids };
			})
			.sort((p, q) => p.x - q.x);
		// A short trip is wider than its days, so it can run into the next one: move them apart,
		// to the right first and then back from the end of the year.
		for (let i = 1; i < blocks.length; i++) blocks[i].x = Math.max(blocks[i].x, blocks[i - 1].x + blocks[i - 1].w + GAP);
		let limit = w;
		for (let i = blocks.length - 1; i >= 0; i--) {
			blocks[i].x = Math.min(blocks[i].x, limit - blocks[i].w);
			limit = blocks[i].x - GAP;
		}
		return blocks.map((b, i) => {
			const rows = Math.min(ROWS, b.ids.length);
			const cols = rows ? Math.min(Math.max(1, Math.round((b.w - 2 * FRAME) / TILE)), Math.floor(b.ids.length / rows)) : 0;
			// A name starts under its block and runs to the next one. The last of the year would run
			// off the edge, so when it is short of room it ends under the end of its block instead.
			const next = blocks[i + 1];
			const prev = blocks[i - 1];
			const last = !next && w - b.x < 160;
			const nextLast = next && !blocks[i + 2] && w - next.x < 160;
			const room = last ? b.x + b.w - (prev ? prev.x + prev.w + GAP : 0) : nextLast ? b.w : (next ? next.x - GAP : w) - b.x;
			const label = room < MIN_LABEL ? null : last ? { right: w - b.x - b.w, width: room } : { left: b.x, width: room };
			return { trip: b.trip, x: b.x, w: b.w, cols, tiles: spread(b.ids, cols * rows), label };
		});
	}

	// Latest first, as the trips are.
	let years = $derived.by(() => {
		const byYear = new Map<number, Trip[]>();
		for (const t of trips) {
			for (let y = Number(t.end_at.slice(0, 4)); y >= Number(t.start_at.slice(0, 4)); y--) {
				if (!byYear.has(y)) byYear.set(y, []);
				byYear.get(y)!.push(t);
			}
		}
		return [...byYear].sort((a, b) => b[0] - a[0]).map(([year, inYear]) => ({ year, blocks: width ? layout(year, inYear, width) : [] }));
	});

	/** The name without the year on the end of it, which the row already gives. */
	const short = (t: Trip, year: number) => (t.name.endsWith(` ${year}`) ? t.name.slice(0, -5) : t.name);
	const tooltip = (t: Trip) => `${t.name}\n${tripDates(t)} · ${t.count.toLocaleString()} ${t.count === 1 ? 'photo' : 'photos'}`;
</script>

<div class="timeline">
	{#each years as y, i (y.year)}
		<section class="year" aria-labelledby="trips-{y.year}">
			<h2 id="trips-{y.year}">{y.year}</h2>
			{#if i === 0}
				<div class="track" bind:clientWidth={width}>{@render row(y)}</div>
			{:else}
				<div class="track">{@render row(y)}</div>
			{/if}
		</section>
	{/each}
</div>

{#snippet row(y: { year: number; blocks: Block[] })}
	<div class="months" aria-hidden="true">
		{#each MONTHS as m, i (i)}
			<span style:left="{monthStart(y.year, i) * 100}%">{m}</span>
		{/each}
	</div>
	<div class="blocks">
		{#each MONTHS as _, i (i)}
			{#if i}<i class="tick" style:left="{monthStart(y.year, i) * 100}%"></i>{/if}
		{/each}
		{#each y.blocks as b (b.trip.id)}
			<a class="block" href="/?trip={b.trip.id}" title={tooltip(b.trip)} aria-label="Photos from {b.trip.name}" style:left="{b.x}px" style:width="{b.w}px" style:--c={colour(b.trip)}>
				<span class="tiles" style:grid-template-columns="repeat({b.cols}, 1fr)">
					{#each b.tiles as id, n (n)}
						<img src="/api/photos/{id}/thumb" alt="" loading="lazy" />
					{/each}
				</span>
			</a>
		{/each}
	</div>
	<div class="labels">
		{#each y.blocks as b (b.trip.id)}
			{#if b.label}
				<a
					class:end={b.label.right !== undefined}
					href="/?trip={b.trip.id}"
					title={tooltip(b.trip)}
					style:left={b.label.left === undefined ? null : `${b.label.left}px`}
					style:right={b.label.right === undefined ? null : `${b.label.right}px`}
					style:max-width="{b.label.width}px"
					style:--c={colour(b.trip)}
				>{short(b.trip, y.year)}</a>
			{/if}
		{/each}
	</div>
{/snippet}

<style>
	.timeline { display: grid; gap: 14px; }
	.year { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 8px; align-items: start; }
	.year h2 { margin: 16px 0 0; font-variant-numeric: tabular-nums; }
	.track { min-width: 0; }
	.months { position: relative; height: 16px; font-size: 11px; color: var(--muted); }
	.months span { position: absolute; top: 0; padding-left: 3px; white-space: nowrap; }
	/* Three rows of thumbnails and the frame around them: ROWS, TILE and FRAME in the script. */
	.blocks { position: relative; height: 82px; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; }
	.tick { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--line); }
	.block { position: absolute; top: 2px; box-sizing: border-box; padding: 4px 2px 2px; background: var(--c); border-radius: 4px; overflow: hidden; }
	.block:hover, .block:focus-visible { filter: brightness(1.12); z-index: 1; }
	.tiles { display: grid; grid-auto-flow: column; grid-template-rows: repeat(3, 24px); gap: 1px; border-radius: 2px; overflow: hidden; }
	.tiles img { width: 100%; height: 100%; min-width: 0; object-fit: cover; display: block; }
	.labels { position: relative; height: 18px; margin-top: 3px; font-size: 12px; }
	.labels a { position: absolute; top: 0; box-sizing: border-box; padding-left: 6px; border-left: 3px solid var(--c); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 16px; color: inherit; text-decoration: none; }
	.labels a.end { padding: 0 6px 0 0; border-left: 0; border-right: 3px solid var(--c); }
	.labels a:hover { text-decoration: underline; }
</style>
