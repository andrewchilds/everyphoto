<script lang="ts">
	import Plus from '@lucide/svelte/icons/plus';
	import Star from '@lucide/svelte/icons/star';
	import { api, formatDate, TAG_TYPES, type Photo, type PhotoDetail, type Tag } from '#lib/client.ts';
	import { STARRED, type Collection } from '#lib/collections.ts';
	import { cubicOut } from 'svelte/easing';
	import { fly } from 'svelte/transition';
	import CollectionMenu from './CollectionMenu.svelte';
	import Dropdown from './Dropdown.svelte';
	import TagChip from './TagChip.svelte';
	import TagMenu from './TagMenu.svelte';

	let {
		photo,
		index = $bindable(),
		count,
		people,
		collections,
		onclose,
		onchange,
		oncollection,
		onstar,
		onremove
	}: {
		/** The photo at `index` of `count`; the parent supplies the next one when `index` changes. */
		photo: Photo;
		index: number;
		count: number;
		people: string[];
		collections: Collection[];
		onclose: () => void;
		onchange: () => void;
		/** The photo went into or out of the collection with this id. */
		oncollection: (id: number) => void;
		/** Toggle the photo's star; `photo.starred` follows. */
		onstar: () => void;
		onremove: (id: number) => void;
	} = $props();

	let detail = $state<PhotoDetail | null>(null);
	let failed = $state<string | null>(null);
	let photoId = $derived(photo.id);
	let zoomed = $state(false);
	// The video on show could not be loaded or decoded, so its still is shown instead.
	let unplayable = $state(false);
	// Starred has its own button; the rest are listed, with a menu of the ones the photo isn't in.
	let inCollections = $derived(detail?.collections.filter((c) => c.id !== STARRED) ?? []);
	let otherCollections = $derived(collections.filter((c) => c.id !== STARRED && !inCollections.some((i) => i.id === c.id)));
	// Which removal in the actions menu is waiting for its confirming click.
	let confirming = $state<'index' | 'file' | null>(null);
	// Slides in from the right edge; instant for people who ask for reduced motion.
	const slide = { x: '100%', opacity: 1, easing: cubicOut, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180 };

	async function load(id: number) {
		try {
			const d = await api<PhotoDetail>(`/api/photos/${id}`);
			if (photo.id === id) detail = d;
		} catch (e) {
			failed = (e as Error).message;
		}
	}

	$effect(() => {
		detail = null;
		failed = null;
		confirming = null;
		unplayable = false;
		void load(photoId);
	});

	function step(delta: number) {
		const n = index + delta;
		if (n >= 0 && n < count) index = n;
	}

	function onkey(e: KeyboardEvent) {
		// A video with the focus has the arrow keys for itself, to seek.
		if ((e.target as HTMLElement).tagName === 'VIDEO' && e.key !== 'Escape') return;
		if ((e.target as HTMLElement).tagName === 'INPUT') {
			if (e.key === 'Escape') {
				(e.target as HTMLElement).blur();
				e.preventDefault();
			}
			return;
		}
		if (e.key === 'Escape') {
			if (zoomed) zoomed = false;
			else onclose();
		} else if (e.key === 'ArrowLeft') step(-1);
		else if (e.key === 'ArrowRight') step(1);
		else return;
		// A key the page leaves alone goes back to the app's window, which plays the alert sound.
		e.preventDefault();
	}

	async function nameFace(faceId: number, current: string | null, value: string) {
		const name = value.trim();
		if (name === (current ?? '')) return;
		try {
			await api(`/api/faces/${faceId}`, { name });
			await load(photo.id);
			onchange();
		} catch (e) {
			failed = (e as Error).message;
		}
	}

	/** Put the photo in a collection, by id or by the name of one to find or create, or take it out. */
	async function setCollection(change: { add: number } | { create: string } | { remove: number }) {
		const id = photo.id;
		failed = null;
		let changed: number | null = null;
		try {
			changed = (await api<{ id: number }>('/api/photos/collections', { ids: [id], ...change })).id;
		} catch (e) {
			failed = (e as Error).message;
		}
		await load(id);
		if (changed != null) oncollection(changed);
	}

	// Tag types with a "+" after their tags, shown even when the photo has none.
	const ADDABLE: string[] = ['theme', 'object'];
	const allTags = () => api<{ tags: Tag[] }>('/api/tags');

	/** Give the photo a tag of this type by name, creating the tag if there isn't one. */
	async function addTag(type: string, name: string) {
		const id = photo.id;
		failed = null;
		try {
			await api('/api/photos/tags', { ids: [id], add: `${type}:${name}` });
		} catch (e) {
			failed = (e as Error).message;
		}
		await load(id);
		onchange();
	}

	/** Take the photo out of the index, and with `file` also move its file to the Trash. */
	async function remove(file: boolean) {
		const id = photo.id;
		failed = null;
		try {
			await api(`/api/photos/${id}${file ? '?file=1' : ''}`, undefined, 'DELETE');
			onremove(id);
		} catch (e) {
			failed = (e as Error).message;
		}
	}

	// A confirm button replaces the item that had focus, so hand the focus over.
	function focus(node: HTMLElement) {
		node.focus();
	}

	const size = (bytes: number) => (bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`);
</script>

<svelte:window onkeydown={onkey} />

<!-- A panel beside the photo grid: the photo on top, its details underneath. -->
<aside aria-label="Selected photo" transition:fly|global={slide}>
	<div class="top">
		<button class="btn icon" type="button" aria-label="Previous photo" disabled={index === 0} onclick={() => step(-1)}>‹</button>
		<button class="btn icon" type="button" aria-label="Next photo" disabled={index >= count - 1} onclick={() => step(1)}>›</button>
		<strong>{formatDate(detail?.taken_at ?? photo.taken_at)}</strong>
		<button class="btn icon star" type="button" aria-label="Starred" aria-pressed={photo.starred === 1} title={photo.starred ? 'Remove from Starred' : 'Add to Starred'} onclick={onstar}>
			<Star size={16} aria-hidden="true" />
		</button>
		<button class="btn icon" type="button" aria-label="Close" onclick={onclose}>×</button>
	</div>

	{#if photo.video && detail?.playable && !unplayable}
		<!-- A video plays in place, from its still; nothing is fetched until it is started. -->
		{#key photo.id}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video
				class="photo"
				controls
				playsinline
				preload="none"
				poster="/api/photos/{photo.id}/image"
				src="/api/photos/{photo.id}/video"
				aria-label="Video from {formatDate(photo.taken_at)}"
				style:aspect-ratio={photo.width && photo.height ? `${photo.width} / ${photo.height}` : '4 / 3'}
				onerror={() => (unplayable = true)}
			></video>
		{/key}
	{:else}
		<!-- The thumbnail fills in behind the full image while it loads. -->
		<button
			class="photo"
			type="button"
			aria-label="View full screen"
			style:aspect-ratio={photo.width && photo.height ? `${photo.width} / ${photo.height}` : '4 / 3'}
			style:background-image="url(/api/photos/{photo.id}/thumb)"
			onclick={() => (zoomed = true)}
		>
			{#key photo.id}
				<img src="/api/photos/{photo.id}/image" alt="Photo from {formatDate(photo.taken_at)}" />
			{/key}
		</button>
	{/if}

	<div class="details">
		{#if failed}<p class="error">{failed}</p>{/if}
		{#if detail}
			<p class="path">{detail.path}</p>
			<p class="muted meta">
				{#if photo.video}{(detail.playable && !unplayable ? 'Video' : unplayable ? 'Video that could not be played, showing a still' : 'Video, showing a still') + ' · '}{/if}{detail.width} × {detail.height}{#if detail.size}{' · ' + size(detail.size)}{/if}
				{#if detail.from_dropbox}· <span title="The file is not on this Mac, so the original is fetched from Dropbox and kept for a day.">online-only, from Dropbox</span>
				{:else if detail.online_only && detail.playable}· <span title="The file is not on this Mac, so the video is played from Dropbox.">online-only, played from Dropbox</span>
				{:else if detail.online_only}· <span title="The file is not on this Mac, so this is the copy Everyphoto kept. Download it in Dropbox to see the original.">online-only, showing a cached copy</span>{/if}
				{#if detail.taken_src !== 'exif'}· date from {detail.taken_src === 'name' ? 'filename' : 'file modified time'}{/if}
			</p>
			<div class="actions">
				<button class="btn" type="button" onclick={() => api(`/api/photos/${detail!.id}/reveal`, {})}>Show in Finder</button>
				<Dropdown ariaLabel="More actions" chevron={false} onclose={() => (confirming = null)}>
					{#snippet label()}<span class="dots" aria-hidden="true">⋯</span>{/snippet}
					{#snippet children(close)}
						<div class="menu">
							{#if confirming === 'index'}
								<button class="danger" type="button" use:focus onclick={() => (close(), remove(false))}>Confirm: remove from index</button>
							{:else}
								<button type="button" title="Hide this photo from Everyphoto. The file stays on disk." onclick={() => (confirming = 'index')}>Remove from index…</button>
							{/if}
							{#if confirming === 'file'}
								<button class="danger" type="button" use:focus onclick={() => (close(), remove(true))}>Confirm: move file to Trash</button>
							{:else}
								<button type="button" title="Remove this photo from Everyphoto and move its file to the Trash." onclick={() => (confirming = 'file')}>Remove from index and delete file…</button>
							{/if}
						</div>
					{/snippet}
				</Dropdown>
			</div>
			{@const day = detail.taken_at.slice(0, 10)}

			<h2>See also</h2>
			<div class="also">
				{#if detail.trip}
					<a href="/?trip={detail.trip.id}" onclick={onclose}>Photos from {detail.trip.name}</a>
				{/if}
				{#if detail.lat != null && detail.lon != null}
					<a href="/?geo={detail.lat.toFixed(5)},{detail.lon.toFixed(5)},1" title="Within 1 km of {detail.lat.toFixed(4)}, {detail.lon.toFixed(4)}" onclick={onclose}>Photos from nearby</a>
				{/if}
				<a href="/?range=custom&from={day}&to={day}" onclick={onclose}>Photos from this day</a>
				{#if !photo.video}
					<a href="/similar/{detail.id}" onclick={onclose}>Visually similar photos</a>
				{/if}
			</div>

			<h2>Collections</h2>
			<div class="tags">
				{#each inCollections as c (c.id)}
					<TagChip tag={{ type: 'collection', name: c.name }} href="/?collection={c.id}" onremove={() => setCollection({ remove: c.id })} />
				{/each}
				<Dropdown ariaLabel="Add to a collection">
					{#snippet label()}Add to collection{/snippet}
					{#snippet children(close)}
						<CollectionMenu
							collections={otherCollections}
							onadd={(c) => (close(), setCollection({ add: c.id }))}
							oncreate={(name) => (close(), setCollection({ create: name }))}
						/>
					{/snippet}
				</Dropdown>
			</div>

			{#if detail.faces.length}
				<h2>People</h2>
				<ul class="faces">
					{#each detail.faces as face (face.id)}
						<li>
							{#if face.tag_id != null}
							<a class="face" href="/?tags={face.tag_id}" title="Photos of {face.name}" aria-label="Photos of {face.name}"><img src="/api/faces/{face.id}" alt="" /></a>
						{:else}
							<img src="/api/faces/{face.id}" alt="" />
						{/if}
							<input
								type="text"
								list="people-names"
								aria-label="Name for this face"
								placeholder="Who is this?"
								value={face.auto ? '' : (face.name ?? '')}
								onchange={(e) => nameFace(face.id, face.auto ? null : face.name, e.currentTarget.value)}
							/>
							{#if face.auto}<a class="unnamed" href="/?tags={face.tag_id}" title="Photos of {face.name}">{face.name}</a>{/if}
						</li>
					{/each}
				</ul>
				<datalist id="people-names">
					{#each people as name}<option value={name}></option>{/each}
				</datalist>
			{/if}

			{#each TAG_TYPES.filter((t) => t !== 'person') as type}
				{@const tags = detail.tags.filter((t) => t.type === type)}
				{@const addable = ADDABLE.includes(type)}
				{#if tags.length || addable}
					<h2>{type}</h2>
					<div class="tags">
						{#each tags as tag (tag.id)}
							<TagChip {tag} href="/?tags={tag.id}" />
						{/each}
						{#if addable}
							<span class="add" title="Add {type}">
								<Dropdown ariaLabel="Add {type}" chevron={false}>
									{#snippet label()}<Plus size={15} aria-hidden="true" />{/snippet}
									{#snippet children(close)}
										{#await allTags()}
											<p class="muted wait">Loading…</p>
										{:then res}
											<TagMenu
												{type}
												tags={res.tags.filter((t) => t.type === type && !tags.some((has) => has.id === t.id))}
												onadd={(name) => (close(), addTag(type, name))}
											/>
										{:catch e}
											<p class="error wait">{e.message}</p>
										{/await}
									{/snippet}
								</Dropdown>
							</span>
						{/if}
					</div>
				{/if}
			{/each}

			{#if detail.text}
				<h2>Recognised text</h2>
				<pre>{detail.text}</pre>
			{/if}
		{/if}
	</div>
</aside>

{#if zoomed}
	<button class="zoom" type="button" aria-label="Close full screen view" onclick={() => (zoomed = false)}>
		{#key photo.id}
			<img src="/api/photos/{photo.id}/image" alt="Photo from {formatDate(photo.taken_at)}" />
		{/key}
	</button>
{/if}

<style>
	h2 { font-size: 15px; margin: 24px 0 8px; }
	aside {
		position: fixed;
		top: var(--header-h, 0px);
		right: 0;
		bottom: 0;
		z-index: 5;
		box-sizing: border-box;
		width: var(--shelf-w, 440px);
		overflow-y: auto;
		background: var(--surface);
		border-left: 1px solid var(--line);
	}
	.top {
		position: sticky;
		top: 0;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 10px 12px;
		background: var(--surface);
	}
	.top strong { margin-left: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.icon { width: 30px; height: 30px; padding: 0; font-size: 18px; line-height: 1; flex: none; }
	.star { display: grid; place-items: center; margin-left: auto; }
	.star[aria-pressed='true'] { color: var(--star); }
	.star[aria-pressed='true'] :global(svg) { fill: currentColor; }
	.photo {
		display: block;
		width: 100%;
		max-height: 60vh;
		padding: 0;
		border: 0;
		background: var(--hover) center / contain no-repeat;
		cursor: zoom-in;
	}
	video.photo { background-color: #0c0c0d; cursor: auto; object-fit: contain; }
	.photo img { display: block; width: 100%; height: 100%; object-fit: contain; }
	.details { padding: 4px 16px 20px; }
	.zoom {
		position: fixed;
		inset: 0;
		z-index: 20;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 0;
		background: #0c0c0d;
		cursor: zoom-out;
	}
	.zoom img { max-width: 100%; max-height: 100vh; object-fit: contain; }
	.path { font-size: 13px; overflow-wrap: anywhere; margin: 12px 0 4px; }
	.meta { font-size: 13px; margin: 0 0 12px; }
	.also { display: flex; flex-wrap: wrap; gap: 8px; }
	.also a {
		padding: 6px 12px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		color: inherit;
		text-decoration: none;
	}
	.also a:hover { background: var(--hover); }
	.actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
	.dots { font-size: 16px; line-height: 1; }
	.menu { display: flex; flex-direction: column; }
	.menu button {
		border: 0;
		background: none;
		padding: 6px 10px;
		border-radius: 5px;
		text-align: left;
		white-space: nowrap;
		cursor: pointer;
	}
	.menu button:hover, .menu button:focus-visible { background: var(--hover); }
	.menu .danger { color: var(--danger); font-weight: 600; }
	.faces { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
	.faces li { display: flex; align-items: center; gap: 8px; }
	.faces img { display: block; width: 44px; height: 44px; border-radius: 6px; flex: none; }
	.face { flex: none; border-radius: 6px; }
	.face:hover img { opacity: 0.85; }
	.faces input { flex: 1; }
	.unnamed { font-size: 13px; white-space: nowrap; color: var(--accent); text-decoration: none; }
	.unnamed:hover { text-decoration: underline; }
	.tags { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
	.add { display: inline-flex; }
	.add :global(.trigger) { padding: 5px; }
	.wait { margin: 0; padding: 6px 8px; white-space: nowrap; }
	pre { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: 13px; margin: 0; color: var(--muted); }
	.error { color: var(--danger); }
	@media (max-width: 800px) {
		aside { left: 0; width: auto; border-left: 0; }
	}
</style>
