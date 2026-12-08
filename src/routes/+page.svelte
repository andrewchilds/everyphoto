<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, parseGeo, rangeDates, formatDate, type Geo, type Photo, type Tag } from '#lib/client.ts';
	import LocationDialog from '#lib/components/LocationDialog.svelte';
	import Lightbox from '#lib/components/Lightbox.svelte';
	import TagChip from '#lib/components/TagChip.svelte';
	import { indexing } from '#lib/status.svelte.ts';

	// Filter state lives in the URL: ?tags=1,2&range=12m&from=&to=&q=&geo=lat,lon,km
	let params = $derived(page.url.searchParams);
	let selectedIds = $derived(
		(params.get('tags') ?? '').split(',').map(Number).filter((n) => n > 0)
	);
	let range = $derived(params.get('range') ?? 'all');
	let from = $derived(params.get('from') ?? '');
	let to = $derived(params.get('to') ?? '');
	let q = $derived(params.get('q') ?? '');
	let geo = $derived(parseGeo(params.get('geo')));
	let locationOpen = $state(false);

	let allTags = $state<Tag[]>([]);
	let years = $state<{ year: string; count: number }[]>([]);
	let photos = $state<Photo[]>([]);
	let facets = $state<Tag[]>([]);
	let total = $state(0);
	let next = $state<string | null>(null);
	let loading = $state(false);
	let failed = $state<string | null>(null);
	let doneAtLoad = $state(0);
	let openIndex = $state<number | null>(null);
	let requestId = 0;

	let tagById = $derived(new Map(allTags.map((t) => [t.id, t])));
	let selected = $derived(selectedIds.map((id) => tagById.get(id)).filter((t) => t != null));
	let stale = $derived((indexing.status?.counts.done ?? 0) !== doneAtLoad && !loading);

	function setParams(changes: Record<string, string | null>, replace = false) {
		const p = new URLSearchParams(page.url.search);
		for (const [k, v] of Object.entries(changes)) {
			if (v) p.set(k, v);
			else p.delete(k);
		}
		const qs = p.toString();
		void goto(qs ? `?${qs}` : page.url.pathname, { reset: false, replace });
	}

	function query(withGeo = true): string {
		const p = new URLSearchParams();
		if (withGeo && geo) p.set('geo', `${geo.lat},${geo.lon},${geo.km}`);
		if (selectedIds.length) p.set('tags', selectedIds.join(','));
		const dates = rangeDates(range, from, to);
		if (dates.from) p.set('from', dates.from);
		if (dates.to) p.set('to', dates.to);
		if (q) p.set('q', q);
		return p.toString();
	}

	async function loadTags() {
		const res = await api<{ tags: Tag[]; years: typeof years }>('/api/tags');
		allTags = res.tags;
		years = res.years;
	}

	async function load() {
		const id = ++requestId;
		loading = true;
		failed = null;
		try {
			const res = await api<{ photos: Photo[]; next: string | null; total: number; facets: Tag[] }>(
				`/api/photos?${query()}`
			);
			if (id !== requestId) return;
			photos = res.photos;
			next = res.next;
			total = res.total;
			facets = res.facets;
			doneAtLoad = indexing.status?.counts.done ?? doneAtLoad;
		} catch (e) {
			if (id === requestId) failed = (e as Error).message;
		} finally {
			if (id === requestId) loading = false;
		}
	}

	async function loadMore() {
		if (!next || loading) return;
		const id = requestId;
		loading = true;
		try {
			const res = await api<{ photos: Photo[]; next: string | null }>(
				`/api/photos?${query()}&cursor=${encodeURIComponent(next)}`
			);
			if (id !== requestId) return;
			photos.push(...res.photos);
			next = res.next;
		} finally {
			if (id === requestId) loading = false;
		}
	}

	function refresh() {
		void loadTags();
		void load();
	}

	// Reload whenever the URL's filter changes.
	$effect(() => {
		void page.url.search;
		refresh();
	});

	// Adopt the status count once it first arrives, so "new photos" only shows for later changes.
	$effect(() => {
		if (doneAtLoad === 0 && indexing.status) doneAtLoad = indexing.status.counts.done;
	});

	// --- tag picker ---
	let tagInput = $state('');
	let pickerOpen = $state(false);
	let highlight = $state(0);
	let suggestions = $derived.by(() => {
		const raw = tagInput.trim().toLowerCase();
		if (!raw) return [];
		// "person:eli" narrows by type
		const [maybeType, ...rest] = raw.split(':');
		const typed = rest.length > 0;
		const needle = typed ? rest.join(':').trim() : raw;
		return allTags
			.filter(
				(t) =>
					!selectedIds.includes(t.id) &&
					(!typed || t.type.startsWith(maybeType)) &&
					t.name.toLowerCase().includes(needle)
			)
			.sort(
				(a, b) =>
					Number(b.name.toLowerCase().startsWith(needle)) - Number(a.name.toLowerCase().startsWith(needle)) ||
					b.count - a.count
			)
			.slice(0, 12);
	});

	function addTag(id: number) {
		setParams({ tags: [...selectedIds, id].join(',') });
		tagInput = '';
		pickerOpen = false;
	}
	function removeTag(id: number) {
		setParams({ tags: selectedIds.filter((t) => t !== id).join(',') || null });
	}
	function onTagKey(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			highlight = Math.min(highlight + 1, suggestions.length - 1);
			e.preventDefault();
		} else if (e.key === 'ArrowUp') {
			highlight = Math.max(highlight - 1, 0);
			e.preventDefault();
		} else if (e.key === 'Enter' && suggestions[highlight]) {
			addTag(suggestions[highlight].id);
		} else if (e.key === 'Escape') {
			pickerOpen = false;
		} else if (e.key === 'Backspace' && !tagInput && selectedIds.length) {
			removeTag(selectedIds[selectedIds.length - 1]);
		}
	}

	// --- text search (debounced) ---
	let qTimer: ReturnType<typeof setTimeout>;
	function onSearch(e: Event) {
		const value = (e.currentTarget as HTMLInputElement).value;
		clearTimeout(qTimer);
		qTimer = setTimeout(() => setParams({ q: value.trim() || null }, true), 300);
	}

	function applyGeo(next: Geo | null) {
		locationOpen = false;
		setParams({ geo: next ? `${next.lat},${next.lon},${next.km}` : null });
	}

	function onRange(e: Event) {
		const value = (e.currentTarget as HTMLSelectElement).value;
		setParams({ range: value === 'all' ? null : value, ...(value === 'custom' ? {} : { from: null, to: null }) });
	}

	// --- infinite scroll ---
	function sentinel(node: HTMLElement) {
		const io = new IntersectionObserver((entries) => entries[0].isIntersecting && loadMore(), {
			rootMargin: '800px'
		});
		io.observe(node);
		return { destroy: () => io.disconnect() };
	}

	let hasFilter = $derived(selectedIds.length > 0 || range !== 'all' || q !== '' || geo != null);
	let visibleFacets = $derived(facets.filter((t) => !selectedIds.includes(t.id)).slice(0, 24));
	const aspect = (p: Photo) => (p.width && p.height ? Math.min(Math.max(p.width / p.height, 0.5), 2.5) : 1);
</script>

<section class="filters">
	<div class="tagbox">
		{#each selected as tag (tag.id)}
			<TagChip {tag} count={false} onremove={() => removeTag(tag.id)} />
		{/each}
		{#if geo}
			<TagChip
				tag={{ type: 'place', name: `within ${geo.km} km of ${geo.lat.toFixed(3)}, ${geo.lon.toFixed(3)}` }}
				onclick={() => (locationOpen = true)}
				onremove={() => applyGeo(null)}
			/>
		{/if}
		<div class="picker">
			<input
				type="text"
				placeholder={selected.length || geo ? 'Add another tag…' : 'Filter by tag, e.g. person:Eliot'}
				aria-label="Filter by tag"
				autocomplete="off"
				bind:value={tagInput}
				oninput={() => {
					pickerOpen = true;
					highlight = 0;
				}}
				onfocus={() => (pickerOpen = true)}
				onblur={() => setTimeout(() => (pickerOpen = false), 150)}
				onkeydown={onTagKey}
			/>
			{#if pickerOpen && suggestions.length}
				<ul class="suggestions">
					{#each suggestions as tag, i (tag.id)}
						<li>
							<button type="button" class:active={i === highlight} onmousedown={(e) => e.preventDefault()} onclick={() => addTag(tag.id)}>
								<span class="swatch {tag.type}"></span>
								<span class="muted">{tag.type}:</span>{tag.name}
								<span class="muted n">{tag.count.toLocaleString()}</span>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</div>

	<select aria-label="Date range" value={range} onchange={onRange}>
		<option value="all">All time</option>
		<option value="30d">Last 30 days</option>
		<option value="12m">Last 12 months</option>
		{#each years as y}
			<option value="y{y.year}">{y.year} ({y.count.toLocaleString()})</option>
		{/each}
		<option value="custom">Custom range…</option>
	</select>
	{#if range === 'custom'}
		<input type="date" aria-label="From date" value={from} onchange={(e) => setParams({ from: e.currentTarget.value || null })} />
		<input type="date" aria-label="To date" value={to} onchange={(e) => setParams({ to: e.currentTarget.value || null })} />
	{/if}

	{#if !geo}
		<button class="btn" type="button" onclick={() => (locationOpen = true)}>Location…</button>
	{/if}
	<input type="search" class="search" placeholder="Search text in photos" aria-label="Search text in photos" value={q} oninput={onSearch} />
	{#if hasFilter}
		<button class="btn" type="button" onclick={() => goto('/')}>Clear</button>
	{/if}
</section>

<div class="summary">
	<span>
		{#if failed}
			<span class="error">{failed}</span>
		{:else}
			{total.toLocaleString()} {total === 1 ? 'photo' : 'photos'}
		{/if}
	</span>
	{#if stale}
		<button class="link" type="button" onclick={refresh}>More photos indexed. Refresh</button>
	{/if}
</div>

{#if visibleFacets.length && total > 0}
	<div class="facets">
		{#each visibleFacets as tag (tag.id)}
			<TagChip {tag} onclick={() => addTag(tag.id)} />
		{/each}
	</div>
{/if}

{#if photos.length}
	<div class="grid">
		{#each photos as photo, i (photo.id)}
			<button
				type="button"
				class="tile"
				style="flex-grow: {aspect(photo) * 100}; flex-basis: {aspect(photo) * 170}px"
				title={formatDate(photo.taken_at)}
				onclick={() => (openIndex = i)}
			>
				<img src="/api/photos/{photo.id}/thumb" alt="Photo from {formatDate(photo.taken_at)}" loading="lazy" />
			</button>
		{/each}
		<span class="filler"></span>
	</div>
	{#if next}
		<div class="more" use:sentinel>Loading…</div>
	{/if}
{:else if !loading}
	<p class="empty">
		{#if hasFilter}
			No photos match these filters.
		{:else if (indexing.status?.counts.pending ?? 0) > 0}
			Indexing has started. Photos appear here as they are analysed.
		{:else}
			No photos indexed yet. <a href="/library">Add a folder</a> to get started.
		{/if}
	</p>
{/if}

{#if openIndex != null && photos[openIndex]}
	<Lightbox
		{photos}
		bind:index={openIndex}
		people={allTags.filter((t) => t.type === 'person').map((t) => t.name)}
		onclose={() => (openIndex = null)}
		onchange={loadTags}
		onneedmore={loadMore}
	/>
{/if}

{#if locationOpen}
	<LocationDialog initial={geo} query={query(false)} onapply={applyGeo} onclose={() => (locationOpen = false)} />
{/if}

<style>
	.filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; }
	.tagbox {
		flex: 1 1 380px;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		padding: 4px 6px;
		min-width: 0;
	}
	.picker { position: relative; flex: 1 1 200px; min-width: 0; }
	.picker input { border: 0; background: none; width: 100%; box-sizing: border-box; padding: 5px 4px; }
	.picker input:focus { outline: none; }
	.tagbox:focus-within { border-color: var(--accent); }
	.suggestions {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		z-index: 4;
		margin: 0;
		padding: 4px;
		list-style: none;
		min-width: 280px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 6px 24px rgb(0 0 0 / 0.15);
	}
	.suggestions button {
		display: flex;
		gap: 6px;
		align-items: center;
		width: 100%;
		border: 0;
		background: none;
		padding: 6px 8px;
		border-radius: 5px;
		text-align: left;
		cursor: pointer;
	}
	.suggestions button.active, .suggestions button:hover { background: var(--hover); }
	.suggestions .n { margin-left: auto; font-variant-numeric: tabular-nums; }
	.swatch { width: 8px; height: 8px; border-radius: 2px; background: var(--object); }
	.swatch.person { background: var(--person); }
	.swatch.theme { background: var(--theme); }
	.swatch.text { background: var(--text-tag); }
	.search { flex: 0 1 220px; }
	.summary { display: flex; gap: 16px; align-items: baseline; margin: 14px 0 8px; color: var(--muted); font-variant-numeric: tabular-nums; }
	.link { border: 0; background: none; color: var(--accent); cursor: pointer; padding: 0; }
	.error { color: var(--danger); }
	.facets { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
	.grid { display: flex; flex-wrap: wrap; gap: 4px; }
	.tile {
		height: 170px;
		padding: 0;
		border: 0;
		background: var(--hover);
		border-radius: 3px;
		overflow: hidden;
		cursor: zoom-in;
		min-width: 0;
	}
	.tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.filler { flex-grow: 100000; }
	.more, .empty { text-align: center; color: var(--muted); padding: 40px 0; }
	.empty a { color: var(--accent); }
</style>
