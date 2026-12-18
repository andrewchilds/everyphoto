<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { localDay } from '#lib/today.ts';
	import { tripDates, type Trip } from '#lib/trips.ts';

	// The trips as a timeline: the months once across the top, and under them a row for each year,
	// latest first. Every trip is a pill, a photo and its name, standing where the trip started. Two
	// that would run into each other go one above the other and the row grows; three or more
	// crowded together become one pill that opens a list of them.
	let { trips }: { trips: Trip[] } = $props();

	/** A pill's height and the space from one lane to the next, in sync with `.pill` and `.track`. */
	const PILL = 60;
	const LANE = 64;
	/** Kept clear at the ends of a row and above and below its pills. */
	const EDGE = 8;
	/** Kept between two pills in the same lane. */
	const GAP = 6;
	/** A pill's width apart from its name: borders, padding, the photo and the space after it. In sync with `.pill`. */
	const CHROME = 70;
	/** How far in from a pill's edge the middle of its photo is. */
	const THUMB = 25;
	/** A pile's width apart from its text and photos, and how much each photo after the first adds. In sync with `.pile`. */
	const PILE_CHROME = 73;
	const FAN = [40, 22];
	/** The least width the rows are laid out for; a narrower page scrolls sideways. In sync with `.rows`. */
	const MIN_WIDTH = 900;

	type Item = {
		key: string;
		/** One trip, or the trips of a pile. */
		trips: Trip[];
		x: number;
		w: number;
		/** The photo is at the right-hand end and the name runs back from it. */
		flip: boolean;
		lane: number;
		label: string;
		sub: string;
	};

	let width = $state(0);
	/** The room there is for the rows, which scroll sideways when it is less than they need. */
	let outer = $state(0);
	let root: HTMLElement | undefined = $state();

	/** The width of text as the pills draw it. */
	let context: CanvasRenderingContext2D | null | undefined;
	function textWidth(text: string, weight = 600, size = 13.5): number {
		if (context === undefined && root) context = document.createElement('canvas').getContext('2d');
		if (!context || !root) return text.length * 7.5;
		context.font = `${weight} ${size}px ${getComputedStyle(root).fontFamily}`;
		return context.measureText(text).width;
	}

	const monthName = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
	const monthLong = new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' });
	const MONTHS = Array.from({ length: 12 }, (_, m) => monthName.format(Date.UTC(2001, m, 1)));
	const month = (t: Trip) => Number(t.start_at.slice(5, 7)) - 1;
	/** How far through the year a day is, with every month the same width, as the columns are. */
	function along(iso: string): number {
		const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
		return (m - 1 + (d - 1) / new Date(y, m, 0).getDate()) / 12;
	}

	/** The name without the year on the end of it, which the row already gives. */
	const short = (t: Trip, year: number) => (t.name.endsWith(` ${year}`) ? t.name.slice(0, -5) : t.name);
	const tooltip = (t: Trip) => `${t.name}\n${tripDates(t)} · ${t.count.toLocaleString()} ${t.count === 1 ? 'photo' : 'photos'}`;
	/** A photo from the middle of the trip. */
	const cover = (t: Trip) => t.covers?.[Math.floor(t.covers.length / 2)];

	/** A pill `w` wide for something that started at `at`: to the right of there, or back from it near the end of the row. */
	function place(at: number, w: number, row: number): { x: number; w: number; flip: boolean } {
		w = Math.min(w, row - 2 * EDGE);
		const flip = at - THUMB + w > row - EDGE;
		const x = flip ? Math.min(at + THUMB, row - EDGE) - w : at - THUMB;
		return { x: Math.min(Math.max(x, EDGE), row - EDGE - w), w, flip };
	}

	function single(trip: Trip, year: number, row: number): Item {
		const label = short(trip, year);
		return { key: `t${trip.id}`, trips: [trip], ...place(along(trip.start_at) * row, Math.ceil(textWidth(label)) + 1 + CHROME, row), lane: 0, label, sub: '' };
	}

	function pile(group: Item[], row: number): Item {
		const all = group.flatMap((g) => g.trips);
		const label = `${all.length} trips`;
		const [first, last] = [month(all[0]), month(all[all.length - 1])];
		const name = (m: number) => monthLong.format(Date.UTC(2001, m, 1));
		const sub = first === last ? name(first) : `${MONTHS[first]} – ${MONTHS[last]}`;
		const w = Math.ceil(Math.max(textWidth(label), textWidth(sub, 400, 12.5))) + PILE_CHROME + FAN[0] + FAN[1] * (Math.min(all.length, 3) - 1);
		return { key: `p${all[0].id}`, trips: all, ...place(along(all[0].start_at) * row, w, row), lane: 0, label, sub };
	}

	/** Put each item in the first lane with room for it; how many lanes that took. */
	function lanes(items: Item[]): number {
		const ends: number[] = [];
		for (const item of items) {
			let lane = ends.findIndex((end) => end + GAP <= item.x);
			if (lane < 0) lane = ends.length;
			ends[lane] = item.x + item.w;
			item.lane = lane;
		}
		return Math.max(ends.length, 1);
	}

	function layout(year: number, inYear: Trip[], row: number): { items: Item[]; lanes: number } {
		let items = inYear.map((t) => single(t, year, row)).sort((a, b) => a.x - b.x);
		// Runs of pills that touch, each one the next. A run that two lanes can't hold becomes a
		// pile, which is narrower, so what is left is gone over again until nothing changes.
		for (let pass = 0; pass < 4; pass++) {
			const out: Item[] = [];
			let piled = false;
			for (let i = 0; i < items.length; ) {
				let j = i + 1;
				let end = items[i].x + items[i].w;
				while (j < items.length && items[j].x < end + GAP) end = Math.max(end, items[j].x + items[j++].w);
				const run = items.slice(i, j);
				if (run.reduce((n, item) => n + item.trips.length, 0) >= 3 && lanes(run) > 2) {
					out.push(pile(run, row));
					piled = true;
				} else out.push(...run);
				i = j;
			}
			items = out.sort((a, b) => a.x - b.x);
			if (!piled) break;
		}
		return { items, lanes: lanes(items) };
	}

	// Every year from the latest trip's to the earliest's, with or without trips. One that runs
	// over New Year is in the year it started.
	let years = $derived.by(() => {
		const byYear = new Map<number, Trip[]>();
		for (const t of trips) {
			const y = Number(t.start_at.slice(0, 4));
			if (!byYear.has(y)) byYear.set(y, []);
			byYear.get(y)!.push(t);
		}
		if (!byYear.size) return [];
		const out: { year: number; items: Item[]; lanes: number }[] = [];
		for (let y = Math.max(...byYear.keys()); y >= Math.min(...byYear.keys()); y--) {
			const inYear = (byYear.get(y) ?? []).toSorted((a, b) => a.start_at.localeCompare(b.start_at));
			out.push({ year: y, ...(width ? layout(y, inYear, width) : { items: [], lanes: 1 }) });
		}
		return out;
	});

	const today = localDay(new Date());
	const thisYear = Number(today.slice(0, 4));

	// The pile whose list is open, which a click elsewhere or Escape closes.
	let open = $state<string | null>(null);
	function onKey(e: KeyboardEvent) {
		if (e.key !== 'Escape' || !open) return;
		open = null;
		e.preventDefault();
		e.stopPropagation();
	}
</script>

<svelte:document onpointerdown={(e) => open && !(e.target as Element).closest?.('.pile, .list') && (open = null)} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="timeline" class:scroll={outer > 0 && outer < MIN_WIDTH} class:opened={open != null} bind:this={root} bind:clientWidth={outer} onkeydown={onKey}>
	<div class="rows" role="list">
		<div class="months" aria-hidden="true">
			<div class="year"></div>
			<div class="names" bind:clientWidth={width}>
				{#each MONTHS as m, i (i)}<span>{m}</span>{/each}
			</div>
		</div>
		{#each years as y (y.year)}
			{@const bare = !y.items.length && y.year !== thisYear}
			<div class="row" role="listitem">
				<div class="year" class:none={bare}>{y.year}</div>
				{#if !bare}
					<div class="track" style:height="{y.lanes * LANE + 12}px">
						{#if y.year === thisYear}
							{@const at = along(today)}
							<div class="now" style:left="{at * 100}%"></div>
							<span class="now-label" style:left={at > 0.5 ? null : `calc(${at * 100}% + 8px)`} style:right={at > 0.5 ? `calc(${(1 - at) * 100}% + 6px)` : null}>Today</span>
						{/if}
						{#each y.items as item (item.key)}
							{@const top = EDGE + item.lane * LANE}
							{#if item.trips.length === 1}
								{@const t = item.trips[0]}
								<a class="pill" class:flip={item.flip} href="/?trip={t.id}" title={tooltip(t)} style:left="{item.x}px" style:top="{top}px" style:width="{item.w}px">
									{#if cover(t)}<img src="/api/photos/{cover(t)}/thumb" alt="" loading="lazy" />{:else}<span class="blank"></span>{/if}
									<span class="name">{item.label}</span>
								</a>
							{:else}
								<button
									class="pill pile"
									type="button"
									aria-haspopup="true"
									aria-expanded={open === item.key}
									style:left="{item.x}px"
									style:top="{top}px"
									style:width="{item.w}px"
									onclick={() => (open = open === item.key ? null : item.key)}
								>
									<span class="text"><strong>{item.label}</strong><span>{item.sub}</span></span>
									<span class="fan">
										{#each item.trips.slice(0, 3) as t, n (t.id)}
											{#if cover(t)}<img src="/api/photos/{cover(t)}/thumb" alt="" loading="lazy" style:rotate="{(n - (Math.min(item.trips.length, 3) - 1) / 2) * 10}deg" />{/if}
										{/each}
									</span>
									<ChevronDown size={15} strokeWidth={1.75} aria-hidden="true" />
								</button>
								{#if open === item.key}
									<div class="list" style:top="{top + PILL + 6}px" style:left={item.flip ? null : `${item.x}px`} style:right={item.flip ? `calc(100% - ${item.x + item.w}px)` : null}>
										{#each item.trips as t (t.id)}
											<a href="/?trip={t.id}" title={tooltip(t)}>
												{#if cover(t)}<img src="/api/photos/{cover(t)}/thumb" alt="" loading="lazy" />{:else}<span class="blank"></span>{/if}
												<span class="name">{short(t, y.year)}</span>
											</a>
										{/each}
									</div>
								{/if}
							{/if}
						{/each}
					</div>
				{:else}
					<div class="empty">No trips this year</div>
				{/if}
			</div>
		{/each}
	</div>
</div>

<style>
	/* Scrolls sideways only when it has to, since that clips a pile's list: room is made for one that is open. */
	.timeline.scroll { overflow-x: auto; }
	.timeline.scroll.opened { padding-bottom: 240px; }
	/* MIN_WIDTH in the script. */
	.rows { display: flex; flex-direction: column; gap: 8px; min-width: 900px; }
	.months, .row { display: flex; align-items: flex-start; gap: 16px; }
	.year { flex: 0 0 52px; padding-top: 24px; font-family: var(--display); font-size: 20px; font-weight: 600; line-height: 1.35; font-variant-numeric: tabular-nums; }
	.months .year { padding: 0; }
	.year.none { padding-top: 4px; color: var(--muted); }
	.names { flex: 1; min-width: 0; display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); font-size: 12.5px; font-weight: 600; color: var(--muted); }
	.names span { padding-left: 8px; }
	/* A line at the start of every month. Its height is set from LANE: EDGE above and below the pills. */
	.track {
		flex: 1;
		min-width: 0;
		position: relative;
		box-sizing: border-box;
		border: 1px solid var(--line);
		border-radius: 14px;
		background: linear-gradient(90deg, var(--track-line) 1px, transparent 1px) 0 0 / calc(100% / 12) 100%, var(--track);
	}
	.empty { flex: 1; display: flex; align-items: center; box-sizing: border-box; height: 36px; padding: 0 14px; border: 1px dashed var(--dash); border-radius: 12px; font-size: 13px; color: var(--muted); }
	.now { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--accent); }
	.now-label { position: absolute; top: 6px; font-size: 12px; font-weight: 600; color: var(--accent); }
	/* PILL high; CHROME in the script is everything here but the name. */
	.pill {
		position: absolute;
		display: flex;
		align-items: center;
		gap: 10px;
		box-sizing: border-box;
		height: 60px;
		padding: 4px 14px 4px 4px;
		background: var(--surface);
		border: 1px solid var(--line-strong);
		border-radius: 12px;
		box-shadow: 0 1px 3px rgb(27 33 30 / 0.08);
		color: var(--fg);
		text-decoration: none;
		font-size: 13.5px;
		font-weight: 600;
		white-space: nowrap;
	}
	.pill.flip { flex-direction: row-reverse; padding: 4px 4px 4px 14px; }
	.pill:hover, .pill:focus-visible { z-index: 1; border-color: var(--accent); color: var(--fg); }
	.pill > img, .pill > .blank { flex: none; width: 40px; height: 50px; border-radius: 8px; object-fit: cover; background: var(--placeholder); }
	.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	/* PILE_CHROME and FAN in the script are the padding, gaps and chevron, and the photos. */
	.pile { gap: 12px; padding: 4px 12px 4px 14px; border-color: var(--accent); font: inherit; text-align: left; cursor: pointer; }
	.pile .text { flex: 1; display: flex; flex-direction: column; min-width: 0; }
	.pile .text strong { font-size: 13.5px; font-weight: 600; }
	.pile .text span { font-size: 12.5px; color: var(--muted); }
	.fan { display: flex; align-items: center; padding-left: 6px; }
	.fan img { box-sizing: border-box; width: 40px; height: 50px; border: 2px solid var(--surface); border-radius: 7px; object-fit: cover; box-shadow: 0 1px 2px rgb(27 33 30 / 0.2); }
	.fan img + img { margin-left: -18px; }
	.pile :global(svg) { flex: none; color: var(--muted); }
	.list {
		position: absolute;
		z-index: 5;
		display: flex;
		flex-direction: column;
		gap: 2px;
		box-sizing: border-box;
		width: 270px;
		padding: 6px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 12px;
		box-shadow: var(--shadow-menu);
	}
	.list a { display: flex; align-items: center; gap: 10px; min-height: 52px; padding: 4px 8px 4px 4px; border-radius: 8px; color: var(--fg); text-decoration: none; font-size: 13.5px; font-weight: 600; }
	.list a:hover, .list a:focus-visible { background: var(--hover); }
	.list img, .list .blank { flex: none; width: 34px; height: 44px; border-radius: 7px; object-fit: cover; background: var(--placeholder); }
</style>
