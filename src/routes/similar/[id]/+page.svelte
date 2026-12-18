<script lang="ts">
	import { page } from '$app/state';
	import { api, formatDate, type Photo, type Tag } from '#lib/client.ts';
	import { STARRED, type Collection } from '#lib/collections.ts';
	import PhotoShelf from '#lib/components/PhotoShelf.svelte';

	type Similar = {
		photo: Photo;
		photos: (Photo & { score: number })[];
		comparable: boolean;
		unscanned: number;
		helperOutdated: boolean;
	};
	const STEP = 120;

	let id = $derived(Number(page.params.id));
	let collections = $state<Collection[]>([]);
	let people = $state<string[]>([]);
	let result = $state<Similar | null>(null);
	let limit = $state(STEP);
	let loading = $state(false);
	let failed = $state<string | null>(null);
	// The shelf steps through the photo compared with, then its matches in order.
	let openIndex = $state<number | null>(null);
	let photos = $derived(result ? [result.photo, ...result.photos] : []);
	let shelfPhoto = $derived(openIndex == null ? undefined : photos[openIndex]);

	async function loadCollections() {
		collections = (await api<{ collections: Collection[] }>('/api/collections')).collections;
	}

	async function load() {
		const want = id;
		loading = true;
		try {
			const res = await api<Similar>(`/api/photos/${want}/similar?limit=${limit}`);
			if (want !== id) return;
			result = res;
			if (openIndex != null && openIndex > res.photos.length) openIndex = res.photos.length;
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
		openIndex = null;
		failed = null;
		void load();
		void loadCollections().catch((e) => (failed = e.message));
		void api<{ tags: Tag[] }>('/api/tags')
			.then((res) => (people = res.tags.filter((t) => t.type === 'person').map((t) => t.name)))
			.catch(() => {});
	});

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

	/** A photo left the index: the one compared with takes the page with it, a match only its tile. */
	function removed(photo: number) {
		if (photo !== id) return void load();
		openIndex = null;
		result = null;
		failed = 'This photo is no longer in the index.';
	}

	const aspect = (p: Photo) => (p.width && p.height ? Math.min(Math.max(p.width / p.height, 0.5), 2.5) : 1);
</script>

<svelte:head><title>Similar photos · Everyphoto</title></svelte:head>

<div class="page" class:shelved={shelfPhoto != null}>
	<div class="bar">
		{#if result}
			<button class="source" type="button" title="Show this photo" aria-label="Show the photo these are compared with" onclick={() => (openIndex = 0)}>
				<img src="/api/photos/{id}/thumb" alt="Photo from {formatDate(result.photo.taken_at)}" />
			</button>
		{/if}
		<h1>Visually similar photos</h1>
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

		{#if !result.comparable}
			<p class="empty">
				{#if result.photo.video}
					Videos can't be compared with photos.
				{:else if result.helperOutdated}
					Nothing to compare with yet.
				{:else if result.unscanned > 0}
					This photo hasn't been prepared for comparison yet. It will be shortly.
				{:else}
					This photo can't be compared. Analyzing it again from the Library page may help.
				{/if}
			</p>
		{:else if result.photos.length === 0}
			<p class="empty">Every other photo is still waiting to be compared, or there are no other photos.</p>
		{:else}
			<p class="muted intro">The photos that look most like this one, the closest match first.</p>
			<div class="grid">
				{#each result.photos as photo, i (photo.id)}
					<div class="tile" style:--aspect={aspect(photo)} aria-current={openIndex === i + 1 ? 'true' : undefined}>
						<button type="button" title="{formatDate(photo.taken_at)} · similarity {photo.score.toFixed(2)}" onclick={() => (openIndex = i + 1)}>
							<img src="/api/photos/{photo.id}/thumb" alt="Photo from {formatDate(photo.taken_at)}" loading="lazy" />
						</button>
					</div>
				{/each}
			</div>
			{#if result.photos.length >= limit}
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
			oncollection={() => void loadCollections().catch(() => {})}
			onstar={() => shelfPhoto && toggleStar(shelfPhoto)}
			onclose={() => (openIndex = null)}
			onchange={() => {}}
			onremove={removed}
		/>
	{/if}
</div>

<style>
	/* The shelf is fixed to the right edge; the page gives up that width so the grid reflows. */
	.page { --shelf-w: 372px; }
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
		gap: 12px;
		align-items: center;
		margin: calc(-1 * var(--main-pad-top, 24px)) calc(-1 * var(--main-pad-x, 32px)) 0;
		padding: var(--main-pad-top, 24px) var(--main-pad-x, 32px) 10px;
		background: var(--bg);
	}
	.bar h1 { margin: 0; }
	.source { flex: none; width: 56px; height: 56px; padding: 0; border: 0; border-radius: 6px; overflow: hidden; background: var(--hover); cursor: pointer; }
	.source img { display: block; width: 100%; height: 100%; object-fit: cover; }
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
	.tile:hover, .tile:focus-within, .tile[aria-current] { opacity: 1; }
	.tile[aria-current] { outline: 2px solid var(--accent); outline-offset: 2px; }
	.tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.tile button { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: none; cursor: pointer; }
	.tile button:focus-visible { outline-offset: -2px; }
</style>
