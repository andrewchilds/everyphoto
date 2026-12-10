<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Check from '@lucide/svelte/icons/check';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import { api, parseGeo, rangeDates, formatDate, TAG_TYPES, type Geo, type Photo, type Tag } from '#lib/client.ts';
	import { COLORS } from '#lib/colors.ts';
	import Dropdown from '#lib/components/Dropdown.svelte';
	import LocationDialog from '#lib/components/LocationDialog.svelte';
	import PhotoShelf from '#lib/components/PhotoShelf.svelte';
	import TagChip from '#lib/components/TagChip.svelte';
	import { indexing, refreshStatus } from '#lib/status.svelte.ts';

	// Filter state lives in the URL: ?tags=1,2&range=12m&from=&to=&q=&geo=lat,lon,km
	// ?view=faces is face mode, which only applies while the filter has exactly one person.
	let params = $derived(page.url.searchParams);
	let selectedIds = $derived(
		(params.get('tags') ?? '').split(',').map(Number).filter((n) => n > 0)
	);
	let range = $derived(params.get('range') ?? 'all');
	let from = $derived(params.get('from') ?? '');
	let to = $derived(params.get('to') ?? '');
	let q = $derived(params.get('q') ?? '');
	let geo = $derived(parseGeo(params.get('geo')));
	let wantFaces = $derived(params.get('view') === 'faces');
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
	let people = $derived(selected.filter((t) => t.type === 'person'));
	let facePerson = $derived(people.length === 1 ? people[0] : null);
	let faceMode = $derived(wantFaces && facePerson != null);
	// The server decides the same thing from the tags, so go by what it sent.
	let showFaces = $derived(faceMode && photos[0]?.faces != null);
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
		if (withGeo && wantFaces) p.set('faces', '1');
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
			// Keep the shelf on its photo if the new results still include it; otherwise close it.
			const openId = openIndex == null ? null : photos[openIndex]?.id;
			const at = openId == null ? -1 : res.photos.findIndex((p) => p.id === openId);
			openIndex = at < 0 ? null : at;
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

	/** A photo was removed from the index in the shelf: drop it here and move on to the next one. */
	async function removed(id: number) {
		await refreshStatus();
		const at = photos.findIndex((p) => p.id === id);
		if (at >= 0) {
			if (photos.length === 1) openIndex = null;
			else if (openIndex != null && openIndex >= photos.length - 1) openIndex = photos.length - 2;
			photos.splice(at, 1);
			total -= 1;
		}
		// The analysed count just dropped by one; that is not "more photos indexed".
		doneAtLoad = indexing.status?.counts.done ?? doneAtLoad;
		void loadTags();
	}

	// Reload whenever the URL's filter changes.
	$effect(() => {
		void page.url.search;
		picked = [];
		refresh();
	});

	// --- face mode: pick faces and move them to another person ---
	let picked = $state<number[]>([]);
	let lastPicked: number | null = null;
	let moveName = $state('');
	let moving = $state(false);

	function togglePick(face: number, range: boolean) {
		const order = photos.flatMap((p) => p.faces ?? []);
		const a = lastPicked == null ? -1 : order.indexOf(lastPicked);
		const b = order.indexOf(face);
		if (range && a >= 0 && b >= 0) {
			picked = [...new Set([...picked, ...order.slice(Math.min(a, b), Math.max(a, b) + 1)])];
		} else {
			picked = picked.includes(face) ? picked.filter((f) => f !== face) : [...picked, face];
		}
		lastPicked = face;
	}

	/** A click opens the photo, unless a selection is under way. */
	function onFaceClick(e: MouseEvent, face: number, index: number) {
		if (picked.length || e.shiftKey || e.metaKey) togglePick(face, e.shiftKey);
		else openIndex = index;
	}

	/** Move the picked faces to the named person; an empty name leaves them with nobody. */
	async function movePicked(name: string) {
		const person = facePerson?.id;
		moving = true;
		failed = null;
		try {
			const { id } = await api<{ id: number | null }>('/api/faces', { ids: picked, name });
			picked = [];
			moveName = '';
			await loadTags();
			if (person != null && !tagById.has(person)) {
				// Every face moved, so the person is gone: follow the faces, or drop the tag.
				const tags = selectedIds.flatMap((t) => (t !== person ? [t] : id != null ? [id] : []));
				setParams({ tags: [...new Set(tags)].join(',') || null }, true);
			} else {
				await load();
			}
		} catch (e) {
			failed = (e as Error).message;
		} finally {
			moving = false;
		}
	}

	// Adopt the status count once it first arrives, so "new photos" only shows for later changes.
	$effect(() => {
		if (doneAtLoad === 0 && indexing.status) doneAtLoad = indexing.status.counts.done;
	});

	// --- search box: free text and tags in one input ---
	// Words are searched as text (debounced, kept in ?q=). Picking a suggestion turns the words it
	// matched into a tag chip. A trailing "person:eli" is only ever a tag lookup, never text.
	let input = $state('');
	let pickerOpen = $state(false);
	let highlight = $state(-1);
	let inputEl = $state<HTMLInputElement>();
	let qTimer: ReturnType<typeof setTimeout>;
	let syncedQ: string | null = null; // the ?q= value the input already reflects

	// Adopt ?q= when it changes from outside the input (links, Clear, history).
	$effect(() => {
		if (q !== syncedQ) {
			clearTimeout(qTimer);
			input = q;
		}
		syncedQ = q;
	});

	let parsed = $derived.by(() => {
		const words = input.trim().split(/\s+/).filter(Boolean);
		const typedAt = words.findLastIndex((w) => {
			const prefix = w.match(/^([a-z]+):/i)?.[1].toLowerCase();
			return prefix != null && TAG_TYPES.some((t) => t.startsWith(prefix));
		});
		if (typedAt < 0) return { words, text: words.join(' '), typed: null };
		const [type, ...rest] = words.slice(typedAt).join(' ').toLowerCase().split(':');
		return { words, text: words.slice(0, typedAt).join(' '), typed: { type, needle: rest.join(':').trim() } };
	});

	/** Tag matches, each with the text that stays in the input if it is picked. */
	let suggestions = $derived.by(() => {
		const { words, text, typed } = parsed;
		const out: { tag: Tag; rest: string; len: number; needle: string }[] = [];
		const available = allTags.filter((t) => !selectedIds.includes(t.id));
		if (typed) {
			for (const tag of available) {
				if (tag.type.startsWith(typed.type) && tag.name.toLowerCase().includes(typed.needle))
					out.push({ tag, rest: text, len: 0, needle: typed.needle });
			}
		} else {
			// Match the longest run of trailing words, so "hello golden ret" finds "golden retriever".
			const lower = words.map((w) => w.toLowerCase());
			for (const tag of available) {
				const name = tag.name.toLowerCase();
				for (let len = Math.min(lower.length, 4); len > 0; len--) {
					const needle = lower.slice(-len).join(' ');
					if (!name.includes(needle)) continue;
					out.push({ tag, rest: words.slice(0, -len).join(' '), len, needle });
					break;
				}
			}
		}
		const starts = (s: (typeof out)[number]) => Number(s.tag.name.toLowerCase().startsWith(s.needle));
		return out.sort((a, b) => b.len - a.len || starts(b) - starts(a) || b.tag.count - a.tag.count).slice(0, 12);
	});

	function commitText() {
		clearTimeout(qTimer);
		if (parsed.text === q) return;
		syncedQ = parsed.text;
		setParams({ q: parsed.text || null }, true);
	}

	function onInput() {
		pickerOpen = true;
		// Enter searches text unless the user is explicitly typing a tag ("person:eli").
		highlight = parsed.typed ? 0 : -1;
		clearTimeout(qTimer);
		qTimer = setTimeout(commitText, 300);
	}

	function pick(s: (typeof suggestions)[number]) {
		clearTimeout(qTimer);
		input = s.rest;
		syncedQ = s.rest;
		setParams({ tags: [...selectedIds, s.tag.id].join(','), q: s.rest || null });
		highlight = -1;
		pickerOpen = false;
	}

	function addTag(id: number) {
		setParams({ tags: [...selectedIds, id].join(',') });
	}
	function removeTag(id: number) {
		setParams({ tags: selectedIds.filter((t) => t !== id).join(',') || null });
	}
	function toggleTag(id: number) {
		if (selectedIds.includes(id)) removeTag(id);
		else addTag(id);
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			pickerOpen = true;
			highlight = Math.min(highlight + 1, suggestions.length - 1);
			e.preventDefault();
		} else if (e.key === 'ArrowUp') {
			highlight = Math.max(highlight - 1, -1);
			e.preventDefault();
		} else if (e.key === 'Enter') {
			if (pickerOpen && suggestions[highlight]) pick(suggestions[highlight]);
			else {
				commitText();
				pickerOpen = false;
			}
		} else if (e.key === 'Escape') {
			pickerOpen = false;
			highlight = -1;
		} else if (e.key === 'Backspace' && !input) {
			// Remove the last chip, in the order they are shown.
			if (range !== 'all') setRange('all');
			else if (geo) applyGeo(null);
			else if (selectedIds.length) removeTag(selectedIds[selectedIds.length - 1]);
		}
	}

	function clearAll() {
		clearTimeout(qTimer);
		input = '';
		highlight = -1;
		if (hasFilter) void goto('/');
		inputEl?.focus();
	}

	function applyGeo(next: Geo | null) {
		locationOpen = false;
		setParams({ geo: next ? `${next.lat},${next.lon},${next.km}` : null });
	}

	const PRESETS = [
		{ value: 'all', label: 'All time' },
		{ value: '30d', label: 'Last 30 days' },
		{ value: '12m', label: 'Last 12 months' }
	];
	const shortDate = (ymd: string) =>
		new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { dateStyle: 'medium' });
	let rangeLabel = $derived.by(() => {
		if (range === 'custom') {
			if (from && to) return `${shortDate(from)} – ${shortDate(to)}`;
			if (from) return `Since ${shortDate(from)}`;
			if (to) return `Until ${shortDate(to)}`;
			return 'Custom range';
		}
		return PRESETS.find((p) => p.value === range)?.label ?? range.match(/^y(\d{4})$/)?.[1] ?? 'All time';
	});

	function setRange(value: string) {
		setParams({ range: value === 'all' ? null : value, from: null, to: null });
	}
	function setCustom(key: 'from' | 'to', value: string) {
		const dates = { from, to, [key]: value };
		setParams({ range: dates.from || dates.to ? 'custom' : null, from: dates.from || null, to: dates.to || null });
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
	// Colours have their own menu, so they stay out of the facet strip.
	let visibleFacets = $derived(
		facets.filter((t) => t.type !== 'color' && !selectedIds.includes(t.id)).slice(0, 24)
	);
	let colorTags = $derived(
		Object.keys(COLORS)
			.map((name) => allTags.find((t) => t.type === 'color' && t.name === name))
			.filter((t) => t != null)
	);
	let selectedColors = $derived(colorTags.filter((t) => selectedIds.includes(t.id)));
	// Photos arrive newest first, so months are contiguous runs. `start` is the index of the
	// month's first photo in `photos`, which is what the lightbox navigates.
	let months = $derived.by(() => {
		const out: { key: string; label: string; start: number; photos: Photo[] }[] = [];
		photos.forEach((photo, i) => {
			const key = photo.taken_at.slice(0, 7);
			let last = out[out.length - 1];
			if (last?.key !== key) out.push((last = { key, label: monthLabel(key), start: i, photos: [] }));
			last.photos.push(photo);
		});
		return out;
	});
	function monthLabel(key: string): string {
		const d = new Date(`${key}-01T00:00:00`);
		return isNaN(d.getTime()) ? key : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
	}
	let filtersHeight = $state(0);

	let shelfOpen = $derived(openIndex != null && photos[openIndex] != null);
	// Opening the shelf narrows the grid and the arrow keys move the selection, so keep the
	// selected tile in view.
	$effect(() => {
		if (openIndex == null) return;
		document.querySelector('.tile[aria-current]')?.scrollIntoView({ block: 'nearest' });
	});

	// Thumbnail row height, remembered per browser.
	const TILE = { min: 110, max: 280, initial: 170, key: 'photomap.tileSize' };
	function storedTileSize(): number {
		try {
			const n = Number(localStorage.getItem(TILE.key));
			if (n >= TILE.min && n <= TILE.max) return n;
		} catch {
			// storage unavailable
		}
		return TILE.initial;
	}
	let tileSize = $state(storedTileSize());
	$effect(() => {
		try {
			localStorage.setItem(TILE.key, String(tileSize));
		} catch {
			// storage unavailable
		}
	});
	const aspect = (p: Photo) => (p.width && p.height ? Math.min(Math.max(p.width / p.height, 0.5), 2.5) : 1);
</script>

<div class="page" class:shelved={shelfOpen}>
<section class="filters" bind:offsetHeight={filtersHeight}>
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
		{#if range !== 'all'}
			<TagChip tag={{ type: 'date', name: rangeLabel }} onremove={() => setRange('all')} />
		{/if}
		<div class="picker">
			<input
				type="text"
				placeholder={selected.length || geo || range !== 'all' ? 'Add text or a tag…' : 'Search text or tags, e.g. receipt person:Eliot'}
				aria-label="Search by text and tag"
				autocomplete="off"
				bind:value={input}
				bind:this={inputEl}
				oninput={onInput}
				onfocus={() => (pickerOpen = true)}
				onblur={() => setTimeout(() => (pickerOpen = false), 150)}
				onkeydown={onKey}
			/>
			{#if input || hasFilter}
				<button class="clear" type="button" aria-label="Clear all filters" title="Clear all filters" onmousedown={(e) => e.preventDefault()} onclick={clearAll}>×</button>
			{/if}
			{#if pickerOpen && suggestions.length}
				<ul class="suggestions">
					{#each suggestions as s, i (s.tag.id)}
						<li>
							<button type="button" class:active={i === highlight} onmousedown={(e) => e.preventDefault()} onclick={() => pick(s)}>
								<span class="swatch {s.tag.type}" style:background={s.tag.type === 'color' ? COLORS[s.tag.name] : undefined}></span>
								<span class="muted">{s.tag.type}:</span>{s.tag.name}
								<span class="muted n">{s.tag.count.toLocaleString()}</span>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</div>

	<Dropdown ariaLabel="Date range: {rangeLabel}" active={range !== 'all'}>
		{#snippet label()}Date{/snippet}
		{#snippet children(close)}
			<div class="menu">
				{#each PRESETS as p (p.value)}
					<button type="button" aria-current={range === p.value ? 'true' : undefined} onclick={() => (setRange(p.value), close())}>
						{p.label}
					</button>
				{/each}
				{#if years.length}
					<hr />
					<div class="years">
						{#each years as y (y.year)}
							<button type="button" aria-current={range === `y${y.year}` ? 'true' : undefined} onclick={() => (setRange(`y${y.year}`), close())}>
								{y.year}
								<span class="muted n">{y.count.toLocaleString()}</span>
							</button>
						{/each}
					</div>
				{/if}
				<hr />
				<div class="custom" class:on={range === 'custom'}>
					<label>From <input type="date" value={from} max={to || undefined} onchange={(e) => setCustom('from', e.currentTarget.value)} /></label>
					<label>To <input type="date" value={to} min={from || undefined} onchange={(e) => setCustom('to', e.currentTarget.value)} /></label>
				</div>
			</div>
		{/snippet}
	</Dropdown>

	{#if colorTags.length}
		<Dropdown ariaLabel="Filter by color" active={selectedColors.length > 0}>
			{#snippet label()}
				Color
				{#if selectedColors.length}
					<span class="dots">
						{#each selectedColors as tag (tag.id)}
							<span style:background={COLORS[tag.name]}></span>
						{/each}
					</span>
				{/if}
			{/snippet}
			{#snippet children()}
				<div class="colors">
					{#each colorTags as tag (tag.id)}
						<button
							type="button"
							style:background={COLORS[tag.name]}
							aria-label={tag.name}
							aria-pressed={selectedIds.includes(tag.id)}
							title="{tag.name} ({tag.count.toLocaleString()})"
							onclick={() => toggleTag(tag.id)}
						></button>
					{/each}
				</div>
			{/snippet}
		</Dropdown>
	{/if}

	<button class="btn" class:active={geo != null} type="button" onclick={() => (locationOpen = true)}>Location…</button>

	<Dropdown ariaLabel="View settings" chevron={false} active={faceMode}>
		{#snippet label()}<SlidersHorizontal size={16} aria-hidden="true" />{/snippet}
		{#snippet children()}
			<div class="view">
				<label class="stack">
					Thumbnail size
					<input class="size" type="range" min={TILE.min} max={TILE.max} step="10" bind:value={tileSize} />
				</label>
				<label class="row" class:disabled={!facePerson}>
					<input
						type="checkbox"
						checked={faceMode}
						disabled={!facePerson}
						onchange={(e) => setParams({ view: e.currentTarget.checked ? 'faces' : null })}
					/>
					Face mode
				</label>
				<p class="muted hint">
					{#if facePerson}
						Show the faces recognised as {facePerson.name} instead of whole photos, to check them and move any that are someone else.
					{:else}
						Filter by exactly one person to show their faces instead of whole photos.
					{/if}
				</p>
			</div>
		{/snippet}
	</Dropdown>

	{#if showFaces && picked.length}
		<form class="selection" onsubmit={(e) => (e.preventDefault(), movePicked(moveName))}>
			<strong>{picked.length.toLocaleString()} selected</strong>
			<input type="text" list="person-names" placeholder="Who is this?" aria-label="Person to move the selected faces to" bind:value={moveName} />
			<button class="btn" type="submit" disabled={!moveName.trim() || moving}>Move to this person</button>
			<button class="btn" type="button" disabled={moving} title="Take these faces away from {facePerson?.name} without naming them" onclick={() => movePicked('')}>
				Not {facePerson?.name}
			</button>
			<button class="btn" type="button" onclick={() => (picked = [])}>Cancel</button>
			<datalist id="person-names">
				{#each allTags as t (t.id)}
					{#if t.type === 'person' && !t.auto && t.id !== facePerson?.id}<option value={t.name}></option>{/if}
				{/each}
			</datalist>
		</form>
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
	<div style="--filters-h: {filtersHeight}px; --tile-h: {tileSize}px">
		{#each months as month (month.key)}
			<section class="month">
				<h2>{month.label}</h2>
				<div class="grid" class:picking={picked.length > 0}>
					{#each month.photos as photo, j (photo.id)}
						{#if showFaces}
							{#each photo.faces ?? [] as face (face)}
								<div class="tile face" class:picked={picked.includes(face)} aria-current={openIndex === month.start + j ? 'true' : undefined}>
									<button type="button" class="open" title={formatDate(photo.taken_at)} onclick={(e) => onFaceClick(e, face, month.start + j)}>
										<img src="/api/faces/{face}" alt="Face from {formatDate(photo.taken_at)}" loading="lazy" />
									</button>
									<button
										type="button"
										class="check"
										aria-label="Select this face"
										aria-pressed={picked.includes(face)}
										onclick={(e) => togglePick(face, e.shiftKey)}
									>
										<Check size={14} strokeWidth={3} aria-hidden="true" />
									</button>
								</div>
							{/each}
						{:else}
						<button
							type="button"
							class="tile"
							style="flex-grow: {aspect(photo) * 100}; flex-basis: {aspect(photo) * tileSize}px"
							title={formatDate(photo.taken_at)}
							aria-current={openIndex === month.start + j ? 'true' : undefined}
							onclick={() => (openIndex = month.start + j)}
						>
							<img src="/api/photos/{photo.id}/thumb" alt="Photo from {formatDate(photo.taken_at)}" loading="lazy" />
						</button>
						{/if}
					{/each}
					<span class="filler"></span>
				</div>
			</section>
		{/each}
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
	<PhotoShelf
		{photos}
		bind:index={openIndex}
		people={allTags.filter((t) => t.type === 'person').map((t) => t.name)}
		onclose={() => (openIndex = null)}
		onchange={loadTags}
		onremove={removed}
		onneedmore={loadMore}
	/>
{/if}

</div>

{#if locationOpen}
	<LocationDialog initial={geo} query={query(false)} onapply={applyGeo} onclose={() => (locationOpen = false)} />
{/if}

<style>
	/* The shelf is fixed to the right edge; the page gives up that width so the grid reflows. */
	.page { --shelf-w: clamp(340px, 36vw, 560px); }
	.page.shelved { margin-right: var(--shelf-w); }
	@media (max-width: 800px) {
		.page.shelved { margin-right: 0; }
	}
	/* Sticks under the app header and spans main's padding so photos don't show beside it. */
	.filters {
		position: sticky;
		top: var(--header-h, 0px);
		z-index: 4;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: flex-start;
		margin: -20px -20px 0;
		padding: 10px 20px;
		background: var(--bg);
	}
	.tagbox {
		flex: 1 1 380px;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		padding: 2px 6px;
		min-width: 0;
	}
	/* Every control in the bar is the same height as a one-line search box. */
	.tagbox, .filters :global(.btn) { box-sizing: border-box; min-height: 34px; }
	.filters :global(.btn) { white-space: nowrap; }
	.filters .btn.active { border-color: var(--accent); }
	.picker { position: relative; flex: 1 1 120px; min-width: 0; display: flex; align-items: center; }
	.picker input { border: 0; background: none; flex: 1; min-width: 0; box-sizing: border-box; padding: 4px; }
	.clear {
		flex: none;
		width: 22px;
		height: 22px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: none;
		color: var(--muted);
		font-size: 16px;
		line-height: 1;
		cursor: pointer;
	}
	.clear:hover { color: var(--fg); background: var(--hover); }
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
	.swatch.color { box-shadow: 0 0 0 1px var(--line); }
	.menu { display: flex; flex-direction: column; min-width: 200px; }
	.menu button {
		display: flex;
		gap: 12px;
		align-items: center;
		border: 0;
		background: none;
		padding: 6px 8px 6px 26px;
		border-radius: 5px;
		text-align: left;
		white-space: nowrap;
		cursor: pointer;
	}
	.menu button:hover, .menu button:focus-visible { background: var(--hover); }
	/* Tick on the range in effect. */
	.menu button[aria-current] { position: relative; font-weight: 600; }
	.menu button[aria-current]::before {
		content: '';
		position: absolute;
		left: 9px;
		top: 50%;
		width: 4px;
		height: 8px;
		margin-top: -6px;
		border: solid var(--accent);
		border-width: 0 2px 2px 0;
		transform: rotate(45deg);
	}
	.menu .n { margin-left: auto; font-weight: 400; font-variant-numeric: tabular-nums; }
	.menu hr { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid var(--line); }
	.years { display: flex; flex-direction: column; max-height: 232px; overflow-y: auto; }
	.custom { display: grid; gap: 6px; padding: 4px 8px 6px; }
	.custom label { display: grid; grid-template-columns: 40px 1fr; align-items: center; color: var(--muted); font-size: 13px; }
	.custom.on input { border-color: var(--accent); }
	.dots { display: inline-flex; gap: 3px; }
	.dots span { width: 10px; height: 10px; border-radius: 50%; box-shadow: 0 0 0 1px var(--line); }
	.colors { display: grid; grid-template-columns: repeat(6, 22px); gap: 10px; padding: 8px; }
	.colors button {
		width: 22px;
		height: 22px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		box-shadow: 0 0 0 1px var(--line);
		cursor: pointer;
	}
	.colors button:hover { transform: scale(1.15); }
	.colors button[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent); }
	.summary { display: flex; gap: 16px; align-items: center; min-height: 20px; margin: 4px 0 8px; color: var(--muted); font-variant-numeric: tabular-nums; }
	.view { display: grid; gap: 10px; width: 240px; padding: 8px; }
	.view .row { display: flex; align-items: center; gap: 8px; white-space: nowrap; }
	.view .row.disabled { color: var(--muted); }
	.view input[type='checkbox'] { margin: 0; accent-color: var(--accent); }
	.view .hint { margin: -4px 0 0; font-size: 12px; }
	.view .stack { display: grid; gap: 6px; }
	.size { box-sizing: border-box; width: 100%; min-width: 0; margin: 0; accent-color: var(--accent); cursor: pointer; }
	.selection { flex: 1 1 100%; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
	.selection input { width: 200px; }
	.link { border: 0; background: none; color: var(--accent); cursor: pointer; padding: 0; }
	.error { color: var(--danger); }
	/* One row: chips that don't fit wrap onto a second line, which the fixed height clips.
	   The 3px padding (cancelled by the margin) leaves room for focus outlines. */
	.facets {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		height: 27px;
		overflow: hidden;
		padding: 3px;
		margin: -3px -3px 5px;
	}
	.month h2 {
		position: sticky;
		top: calc(var(--header-h, 0px) + var(--filters-h, 0px));
		z-index: 2;
		margin: 0;
		padding: 10px 0 6px;
		background: var(--bg);
		text-transform: none;
	}
	.grid { display: flex; flex-wrap: wrap; gap: 4px; }
	.tile {
		height: var(--tile-h, 170px);
		padding: 0;
		border: 0;
		background: var(--hover);
		border-radius: 6px;
		overflow: hidden;
		cursor: pointer;
		min-width: 0;
		/* Clear the sticky bars when the selection is scrolled into view. */
		scroll-margin: calc(var(--header-h, 0px) + var(--filters-h, 0px) + 44px) 0 12px;
		opacity: 0.9;
		transition: opacity 180ms;
	}
	.tile:hover, .tile:focus-visible, .tile[aria-current] { opacity: 1; }
	.tile[aria-current] { outline: 2px solid var(--accent); outline-offset: 2px; }
	.tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
	/* Face mode: square crops, each with a tick to select it. */
	.tile.face { position: relative; flex: none; width: var(--tile-h, 170px); cursor: default; }
	.face .open { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: none; cursor: pointer; }
	.face .check {
		position: absolute;
		top: 6px;
		left: 6px;
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		padding: 0;
		border: 1.5px solid #fff;
		border-radius: 50%;
		background: rgb(0 0 0 / 0.35);
		color: transparent;
		cursor: pointer;
		opacity: 0;
	}
	.face:hover .check, .face .check:focus-visible, .picking .check, .face.picked .check { opacity: 1; }
	.face .check[aria-pressed='true'] { background: var(--accent); color: #fff; }
	.tile.face.picked { opacity: 1; outline: 3px solid var(--accent); outline-offset: -3px; }
	.filler { flex-grow: 100000; }
	.more, .empty { text-align: center; color: var(--muted); padding: 40px 0; }
	.empty a { color: var(--accent); }
</style>
