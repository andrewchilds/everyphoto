<script lang="ts">
	import { page } from '$app/state';
	import Check from '@lucide/svelte/icons/check';
	import Expand from '@lucide/svelte/icons/expand';
	import { api, formatDate, type Photo, type Tag } from '#lib/client.ts';
	import { STARRED, type Collection } from '#lib/collections.ts';
	import PhotoShelf from '#lib/components/PhotoShelf.svelte';

	type Similar = {
		photos: (Photo & { score: number })[];
		members: number;
		seeds: number;
		unscanned: number;
		helperOutdated: boolean;
	};
	const STEP = 120;

	let id = $derived(Number(page.params.id));
	let collections = $state<Collection[]>([]);
	let collection = $derived(collections.find((c) => c.id === id));
	let people = $state<string[]>([]);
	let result = $state<Similar | null>(null);
	let limit = $state(STEP);
	let loading = $state(false);
	let busy = $state(false);
	let failed = $state<string | null>(null);
	let chosen = $state(new Set<number>());
	let openIndex = $state<number | null>(null);
	let photos = $derived(result?.photos ?? []);
	let shelfPhoto = $derived(openIndex == null ? undefined : photos[openIndex]);
	let name = $derived(collection?.name ?? 'this collection');

	async function loadCollections() {
		collections = (await api<{ collections: Collection[] }>('/api/collections')).collections;
	}

	/** Fetch the matches again: they are ranked against whatever is in the collection now. */
	async function load() {
		const want = id;
		loading = true;
		try {
			const res = await api<Similar>(`/api/collections/${want}/similar?limit=${limit}`);
			if (want !== id) return;
			result = res;
			// A photo that has left the matches can't stay selected or open.
			const ids = new Set(res.photos.map((p) => p.id));
			chosen = new Set([...chosen].filter((p) => ids.has(p)));
			if (openIndex != null && openIndex >= res.photos.length) openIndex = res.photos.length ? res.photos.length - 1 : null;
		} catch (e) {
			failed = (e as Error).message;
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void id;
		result = null;
		limit = STEP;
		chosen = new Set();
		openIndex = null;
		failed = null;
		void load();
		void loadCollections().catch((e) => (failed = e.message));
		void api<{ tags: Tag[] }>('/api/tags')
			.then((res) => (people = res.tags.filter((t) => t.type === 'person').map((t) => t.name)))
			.catch(() => {});
	});

	function toggle(photo: Photo) {
		const next = new Set(chosen);
		if (!next.delete(photo.id)) next.add(photo.id);
		chosen = next;
	}

	/** Put the selected photos in the collection; the matches are then ranked again with them in it. */
	async function add() {
		busy = true;
		failed = null;
		try {
			await api('/api/photos/collections', { ids: [...chosen], add: id });
			chosen = new Set();
			openIndex = null;
		} catch (e) {
			failed = (e as Error).message;
		}
		await Promise.all([load(), loadCollections().catch(() => {})]);
		busy = false;
	}

	function more() {
		limit += STEP;
		void load();
	}

	async function toggleStar(photo: Photo) {
		const on = !photo.starred;
		try {
			await api('/api/photos/collections', { ids: [photo.id], ...(on ? { add: STARRED } : { remove: STARRED }) });
		} catch (e) {
			failed = (e as Error).message;
		}
		await Promise.all([load(), loadCollections().catch(() => {})]);
	}

	/** The shelf's photo went into or out of a collection; into this one, it has left the matches. */
	function collectionChanged(changed: number) {
		void loadCollections().catch(() => {});
		if (changed === id) void load();
	}

	const aspect = (p: Photo) => (p.width && p.height ? Math.min(Math.max(p.width / p.height, 0.5), 2.5) : 1);
</script>

<svelte:head><title>Similar to {name} · Everyphoto</title></svelte:head>

<div class="page" class:shelved={shelfPhoto != null}>
	<div class="bar">
		<div class="title">
			<a class="muted" href="/?collection={id}">← {name}</a>
			<h1>Photos similar to {name}</h1>
		</div>
		{#if photos.length}
			<span class="muted">{chosen.size ? `${chosen.size.toLocaleString()} selected` : 'Click the photos that belong'}</span>
			{#if chosen.size}
				<button class="btn" type="button" onclick={() => (chosen = new Set())}>Clear</button>
			{:else}
				<button class="btn" type="button" onclick={() => (chosen = new Set(photos.map((p) => p.id)))}>Select all</button>
			{/if}
			<button class="btn primary" type="button" disabled={!chosen.size || busy} onclick={add}>Add to {name}</button>
		{/if}
	</div>

	{#if failed}<p class="error">{failed}</p>{/if}
	{#if result}
		{#if result.helperOutdated}
			<p class="note">
				The analysis helper is out of date and can't compare photos yet. Run <code>pnpm build:helper</code> and restart Everyphoto.
			</p>
		{:else if result.unscanned > 0}
			<p class="note">
				{result.unscanned.toLocaleString()} {result.unscanned === 1 ? 'photo is' : 'photos are'} still being prepared for comparison,
				so more matches can turn up later. <button class="link" type="button" onclick={load}>Refresh</button>
			</p>
		{/if}

		{#if result.members === 0}
			<p class="empty">This collection is empty. Add a photo or two to it, and the ones that look like them are listed here.</p>
		{:else if result.seeds === 0}
			<p class="empty">
				{#if result.helperOutdated}
					Nothing to compare with yet.
				{:else if result.unscanned > 0}
					The photos in this collection haven't been prepared for comparison yet. They will be shortly.
				{:else}
					The photos in this collection can't be compared. Analysing them again from the Library page may help.
				{/if}
			</p>
		{:else if photos.length === 0}
			<p class="empty">Every other photo is still waiting to be compared, or there are no other photos.</p>
		{:else}
			<p class="muted intro">
				Photos that aren't in the collection, the closest match first, compared with
				{result.seeds === result.members ? '' : `${result.seeds.toLocaleString()} of `}the {result.members.toLocaleString()}
				{result.members === 1 ? 'photo' : 'photos'} in it. Adding some ranks the rest again.
			</p>
			<div class="grid" class:picking={chosen.size > 0}>
				{#each photos as photo, i (photo.id)}
					{@const on = chosen.has(photo.id)}
					<div
						class="tile"
						class:picked={on}
						style:--aspect={aspect(photo)}
						aria-current={openIndex === i ? 'true' : undefined}
					>
						<button
							type="button"
							class="pick"
							aria-pressed={on}
							title="{formatDate(photo.taken_at)} · similarity {photo.score.toFixed(2)}"
							onclick={() => toggle(photo)}
						>
							<img src="/api/photos/{photo.id}/thumb" alt="Photo from {formatDate(photo.taken_at)}" loading="lazy" />
							<span class="check"><Check size={14} strokeWidth={3} aria-hidden="true" /></span>
						</button>
						<button type="button" class="open" aria-label="Show this photo larger" title="Show larger" onclick={() => (openIndex = i)}>
							<Expand size={14} aria-hidden="true" />
						</button>
					</div>
				{/each}
			</div>
			{#if photos.length >= limit}
				<p class="more"><button class="btn" type="button" disabled={loading} onclick={more}>Show more</button></p>
			{/if}
		{/if}
	{:else if !failed}
		<p class="empty">Comparing photos…</p>
	{/if}

	{#if openIndex != null && shelfPhoto}
		<PhotoShelf
			photo={shelfPhoto}
			bind:index={openIndex}
			count={photos.length}
			{people}
			{collections}
			oncollection={collectionChanged}
			onstar={() => shelfPhoto && toggleStar(shelfPhoto)}
			onclose={() => (openIndex = null)}
			onchange={() => {}}
			onremove={load}
		/>
	{/if}
</div>

<style>
	/* The shelf is fixed to the right edge; the page gives up that width so the grid reflows. */
	.page { --shelf-w: clamp(340px, 36vw, 560px); }
	.page.shelved { margin-right: var(--shelf-w); }
	@media (max-width: 800px) {
		.page.shelved { margin-right: 0; }
	}
	/* Sticks under the app header and spans main's padding so photos don't show beside it. */
	.bar {
		position: sticky;
		top: var(--header-h, 0px);
		z-index: 4;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
		margin: -20px -20px 0;
		padding: 10px 20px;
		background: var(--bg);
	}
	.title { flex: 1 1 260px; min-width: 0; }
	.title a { font-size: 12px; text-decoration: none; }
	.title a:hover { text-decoration: underline; }
	.title h1 { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.btn.primary { background: var(--accent); border-color: var(--accent); color: var(--bg); font-weight: 600; }
	.intro { max-width: 80ch; margin: 4px 0 12px; }
	.note { margin: 4px 0 12px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
	.link { border: 0; background: none; padding: 0; color: var(--accent); cursor: pointer; text-decoration: underline; }
	.empty { color: var(--muted); margin-top: 40px; text-align: center; }
	.error { color: var(--danger); }
	.more { text-align: center; margin: 20px 0 0; }

	/* Rows of equal height; tiles keep their photo's shape and stretch a little to fill the row. */
	.grid { display: flex; flex-wrap: wrap; gap: 4px; --tile-h: 170px; }
	.grid::after { content: ''; flex-grow: 1000; }
	.tile {
		position: relative;
		flex: var(--aspect) 1 calc(var(--tile-h) * var(--aspect));
		height: var(--tile-h);
		background: var(--hover);
		border-radius: 6px;
		overflow: hidden;
		opacity: 0.9;
		transition: opacity 180ms;
	}
	.tile:hover, .tile:focus-within, .tile[aria-current], .tile.picked { opacity: 1; }
	.tile[aria-current] { outline: 2px solid var(--accent); outline-offset: 2px; }
	.tile.picked { outline: 3px solid var(--accent); outline-offset: -3px; }
	.tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
	/* The whole tile selects the photo; the corner button opens it. */
	.pick { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: none; cursor: pointer; }
	.pick:focus-visible { outline-offset: -2px; }
	.check, .open {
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
		opacity: 0;
	}
	.tile:hover .check, .pick:focus-visible .check, .picking .check, .tile.picked .check { opacity: 1; }
	.pick[aria-pressed='true'] .check { background: var(--accent); color: #fff; }
	.open { left: auto; right: 6px; border: 0; color: #fff; cursor: pointer; }
	.tile:hover .open, .open:focus-visible, .tile[aria-current] .open { opacity: 1; }
</style>
