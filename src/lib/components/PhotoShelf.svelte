<script lang="ts">
	import Briefcase from '@lucide/svelte/icons/briefcase';
	import Calendar from '@lucide/svelte/icons/calendar';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Cloud from '@lucide/svelte/icons/cloud';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Folder from '@lucide/svelte/icons/folder';
	import MapPin from '@lucide/svelte/icons/map-pin';
	import Plus from '@lucide/svelte/icons/plus';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Star from '@lucide/svelte/icons/star';
	import X from '@lucide/svelte/icons/x';
	import { api, formatDate, TAG_TYPES, type Photo, type PhotoDetail, type Tag } from '#lib/client.ts';
	import { STARRED, type Collection } from '#lib/collections.ts';
	import L from 'leaflet';
	import 'leaflet/dist/leaflet.css';
	import { cubicOut } from 'svelte/easing';
	import { fly } from 'svelte/transition';
	import CollectionMenu from './CollectionMenu.svelte';
	import Dropdown from './Dropdown.svelte';
	import SetLocationDialog from './SetLocationDialog.svelte';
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
		onplace,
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
		/** The photo was given a position, or the one it was given was taken away. */
		onplace?: () => void;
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
		renaming = null;
		placing = false;
		void load(photoId);
	});

	function step(delta: number) {
		const n = index + delta;
		if (n >= 0 && n < count) index = n;
	}

	function onkey(e: KeyboardEvent) {
		// The dialog has the keys while it is open.
		if (placing) return;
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

	// Whether the dialog that says where the photo was taken is open.
	let placing = $state(false);
	let at = $derived(detail?.lat != null && detail.lon != null ? { lat: detail.lat, lon: detail.lon } : null);
	// A position from the file stays as it is; any other can be given, changed or taken away.
	let placeable = $derived(detail != null && (!at || detail.geo_src != null));

	/** Give the photo a position, or take away the one it was given. */
	async function place(change: { lat: number; lon: number } | { clear: true }) {
		const id = photo.id;
		placing = false;
		failed = null;
		try {
			await api('/api/photos/location', { ids: [id], ...change });
		} catch (e) {
			failed = (e as Error).message;
		}
		await load(id);
		onplace?.();
	}

	/** A small map with a pin where the photo was taken. The wheel is left to scroll the shelf. */
	function pinMap(node: HTMLElement, where: { lat: number; lon: number }) {
		const map = L.map(node, { scrollWheelZoom: false, worldCopyJump: true }).setView([where.lat, where.lon], 11);
		L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
			maxZoom: 19,
			attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
		}).addTo(map);
		const pin = L.marker([where.lat, where.lon], {
			interactive: false,
			keyboard: false,
			icon: L.divIcon({ className: 'geo-pin', iconSize: [18, 18] })
		}).addTo(map);
		return {
			update(next: { lat: number; lon: number }) {
				pin.setLatLng([next.lat, next.lon]);
				map.setView([next.lat, next.lon], map.getZoom(), { animate: false });
			},
			destroy: () => map.remove()
		};
	}

	// Tag types with "Add" after their tags, shown even when the photo has none.
	const ADDABLE: string[] = ['theme', 'object'];
	const HEADINGS: Record<string, string> = { theme: 'Themes', object: 'Objects', text: 'Text', color: 'Colors' };

	// The face whose name is being changed: a named one shows its name until "Change" is clicked.
	let renaming = $state<number | null>(null);

	const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
	const timeOnly = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
	let taken = $derived.by(() => {
		const iso = detail?.taken_at ?? photo.taken_at;
		const d = new Date(iso);
		return isNaN(d.getTime()) ? { date: iso, time: '' } : { date: dateOnly.format(d), time: timeOnly.format(d) };
	});
	/** The file's name, and the folders it is in below the home folder: the last three when there are more. */
	let file = $derived.by(() => {
		const parts = (detail?.path ?? '').split('/').filter(Boolean);
		const name = parts.pop() ?? '';
		const dirs = parts[0] === 'Users' ? parts.slice(2) : parts;
		return { name, folders: dirs.length > 3 ? ['…', ...dirs.slice(-3)] : dirs };
	});
	let onlineHint = $derived(
		!detail?.online_only
			? ''
			: detail.from_dropbox
				? 'The file is not on this Mac, so the original is fetched from Dropbox and kept for a day.'
				: detail.playable
					? 'The file is not on this Mac, so the video is played from Dropbox.'
					: 'The file is not on this Mac, so this is the copy Everyphoto kept. Download it in Dropbox to see the original.'
	);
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
	/** The box for a name that "Change" opened starts with the focus, and its text selected. */
	function focusIf(node: HTMLInputElement, on: boolean) {
		if (!on) return;
		node.focus();
		node.select();
	}

	const size = (bytes: number) => (bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`);
</script>

<svelte:window onkeydown={onkey} />

<!-- A panel beside the photo grid: the photo on top, its details underneath. -->
<aside aria-label="Photo details" transition:fly|global={slide}>
	<div class="top">
		<button class="icon" type="button" aria-label="Previous photo" disabled={index === 0} onclick={() => step(-1)}><ChevronLeft size={18} strokeWidth={1.75} aria-hidden="true" /></button>
		<button class="icon" type="button" aria-label="Next photo" disabled={index >= count - 1} onclick={() => step(1)}><ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" /></button>
		<div class="when">
			<strong>{taken.date}</strong>
			{#if taken.time}<span>{taken.time}</span>{/if}
		</div>
		<button class="icon star" type="button" aria-label="Starred" aria-pressed={photo.starred === 1} title={photo.starred ? 'Remove from Starred' : 'Add to Starred'} onclick={onstar}>
			<Star size={18} strokeWidth={1.75} aria-hidden="true" />
		</button>
		<button class="icon" type="button" aria-label="Close details" onclick={onclose}><X size={18} strokeWidth={1.75} aria-hidden="true" /></button>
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

	{#if failed}<p class="error">{failed}</p>{/if}
	{#if detail}
		<div class="file">
			<div class="name">{file.name}</div>
			<div class="where" title={detail.path}><Folder size={15} strokeWidth={1.75} aria-hidden="true" /><span>{file.folders.join(' › ')}</span></div>
			<div class="meta">
				<span>
					{#if photo.video}{(detail.playable && !unplayable ? 'Video' : unplayable ? 'Video that could not be played, showing a still' : 'Video, showing a still') + ' · '}{/if}{detail.width} × {detail.height}{#if detail.size}{' · ' + size(detail.size)}{/if}{#if detail.taken_src !== 'exif'}{' · date from ' + (detail.taken_src === 'name' ? 'filename' : 'file modified time')}{/if}
				</span>
				{#if detail.online_only}
					<span class="online" title={onlineHint}><Cloud size={14} strokeWidth={1.75} aria-hidden="true" />Online-only</span>
				{/if}
			</div>
		</div>

		<div class="actions">
			<button class="btn primary" type="button" onclick={() => api(`/api/photos/${detail!.id}/reveal`, {})}>Show in Finder</button>
			<Dropdown ariaLabel="Add to a collection" chevron={false}>
				{#snippet label()}<span class="plus"><Plus size={15} strokeWidth={1.75} aria-hidden="true" /></span>Add to collection{/snippet}
				{#snippet children(close)}
					<CollectionMenu
						collections={otherCollections}
						onadd={(c) => (close(), setCollection({ add: c.id }))}
						oncreate={(name) => (close(), setCollection({ create: name }))}
					/>
				{/snippet}
			</Dropdown>
			<span class="more">
				<Dropdown ariaLabel="More actions" chevron={false} onclose={() => (confirming = null)}>
					{#snippet label()}<Ellipsis size={18} strokeWidth={1.75} aria-hidden="true" />{/snippet}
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
			</span>
		</div>

		{#if inCollections.length}
			<section>
				<h3>Collections</h3>
				<div class="tags">
					{#each inCollections as c (c.id)}
						<TagChip soft tag={{ type: 'collection', name: c.name }} href="/?collection={c.id}" onremove={() => setCollection({ remove: c.id })} />
					{/each}
				</div>
			</section>
		{/if}

		{#if detail.faces.length}
			<section>
				<h3>People</h3>
				<ul class="faces">
					{#each detail.faces as face (face.id)}
						{@const named = face.tag_id != null && !face.auto}
						<li>
							{#if face.tag_id != null}
								<a class="face" href="/?tags={face.tag_id}" title="Photos of {face.name}" aria-label="Photos of {face.name}"><img src="/api/faces/{face.id}" alt="" /></a>
							{:else}
								<img src="/api/faces/{face.id}" alt="" />
							{/if}
							{#if named && renaming !== face.id}
								<a class="who" href="/?tags={face.tag_id}" title="Photos of {face.name}">{face.name}</a>
								<button class="change" type="button" onclick={() => (renaming = face.id)}>Change</button>
							{:else}
								<input
									type="text"
									list="people-names"
									aria-label="Name for this face"
									placeholder="Who is this?"
									value={named ? face.name : ''}
									use:focusIf={named}
									onblur={() => renaming === face.id && (renaming = null)}
									onchange={(e) => nameFace(face.id, named ? face.name : null, e.currentTarget.value)}
								/>
								{#if face.auto}<a class="unnamed" href="/?tags={face.tag_id}" title="Photos of {face.name}">{face.name}</a>{/if}
							{/if}
						</li>
					{/each}
				</ul>
				<datalist id="people-names">
					{#each people as name}<option value={name}></option>{/each}
				</datalist>
			</section>
		{/if}

		{#each TAG_TYPES.filter((t) => t !== 'person') as type}
			{@const tags = detail.tags.filter((t) => t.type === type)}
			{@const addable = ADDABLE.includes(type)}
			{#if tags.length || addable}
				<section>
					<h3>{HEADINGS[type] ?? type}</h3>
					<div class="tags">
						{#each tags as tag (tag.id)}
							<TagChip soft {tag} href="/?tags={tag.id}" />
						{/each}
						{#if addable}
							<Dropdown ariaLabel="Add {type}" chevron={false} dashed>
								{#snippet label()}<Plus size={13} strokeWidth={1.75} aria-hidden="true" />Add{/snippet}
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
						{/if}
					</div>
				</section>
			{/if}
		{/each}

		{@const day = detail.taken_at.slice(0, 10)}
		<section>
			<h3>See also</h3>
			<div class="also">
				{#if detail.trip}
					<a href="/?trip={detail.trip.id}" onclick={onclose}><Briefcase size={18} strokeWidth={1.75} aria-hidden="true" /><span>Photos from {detail.trip.name}</span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" /></a>
				{/if}
				{#if detail.lat != null && detail.lon != null}
					<a href="/?geo={detail.lat.toFixed(5)},{detail.lon.toFixed(5)},1" title="Within 1 km of {detail.lat.toFixed(4)}, {detail.lon.toFixed(4)}" onclick={onclose}><MapPin size={18} strokeWidth={1.75} aria-hidden="true" /><span>Photos from nearby</span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" /></a>
				{/if}
				<a href="/?range=custom&from={day}&to={day}" onclick={onclose}><Calendar size={18} strokeWidth={1.75} aria-hidden="true" /><span>Photos from this day</span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" /></a>
				{#if !photo.video}
					<a href="/?similar={detail.id}" onclick={onclose}><Sparkles size={18} strokeWidth={1.75} aria-hidden="true" /><span>Visually similar photos</span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" /></a>
				{/if}
			</div>
		</section>

		{#if detail.text}
			<section>
				<h3>Recognized text</h3>
				<pre>{detail.text}</pre>
			</section>
		{/if}

		{#if at || placeable}
			<section>
				<h3>Location</h3>
				{#if at}
					<div class="map" use:pinMap={at}></div>
					<div class="spot">
						{#if detail.place}<strong>{detail.place}</strong>{/if}
						<span>
							{at.lat.toFixed(4)}, {at.lon.toFixed(4)}{detail.geo_src === 'manual' ? ' · set by hand' : detail.geo_src === 'folder' ? " · from the folder's name" : ''}
						</span>
					</div>
				{/if}
				{#if placeable}
					<div class="actions">
						<button class="btn" type="button" onclick={() => (placing = true)}>{at ? 'Change location…' : 'Set location…'}</button>
						{#if at}<button class="btn" type="button" onclick={() => place({ clear: true })}>Remove location</button>{/if}
					</div>
				{/if}
			</section>
		{/if}
	{/if}
</aside>

{#if zoomed}
	<button class="zoom" type="button" aria-label="Close full screen view" onclick={() => (zoomed = false)}>
		{#key photo.id}
			<img src="/api/photos/{photo.id}/image" alt="Photo from {formatDate(photo.taken_at)}" />
		{/key}
	</button>
{/if}

{#if placing}
	<SetLocationDialog ids={[photo.id]} start={at} onapply={place} onclose={() => (placing = false)} />
{/if}

<style>
	aside {
		position: fixed;
		top: var(--header-h, 0px);
		right: 0;
		bottom: 0;
		z-index: 5;
		display: flex;
		flex-direction: column;
		gap: 18px;
		box-sizing: border-box;
		width: var(--shelf-w, 372px);
		overflow-y: auto;
		padding: 0 20px 24px;
		background: var(--surface);
		border-left: 1px solid var(--line);
	}
	aside > * { flex: none; }
	.top {
		position: sticky;
		top: 0;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: 6px;
		margin-bottom: -8px;
		padding: 16px 0 10px;
		background: var(--surface);
	}
	.when { flex: 1; min-width: 0; display: flex; flex-direction: column; padding-left: 6px; }
	.when strong { font-size: 15px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.when span { font-size: 13px; color: var(--muted); }
	.icon {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 36px;
		height: 36px;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--surface);
		cursor: pointer;
	}
	.icon:hover { background: var(--hover); }
	.icon:disabled { opacity: 0.5; cursor: default; }
	.star[aria-pressed='true'] { color: var(--star-line); }
	.star[aria-pressed='true'] :global(svg) { fill: var(--star); }
	.photo {
		display: block;
		width: 100%;
		max-height: 60vh;
		padding: 0;
		border: 0;
		border-radius: 12px;
		overflow: hidden;
		background: var(--placeholder) center / contain no-repeat;
		cursor: zoom-in;
	}
	video.photo { background-color: #0c0c0d; cursor: auto; object-fit: contain; }
	.photo img { display: block; width: 100%; height: 100%; object-fit: contain; }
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
	.file { display: flex; flex-direction: column; gap: 6px; }
	.name { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
	.where { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--muted); }
	.where :global(svg) { flex: none; }
	.where span { overflow-wrap: anywhere; }
	.meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); }
	.online { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px; border: 1px solid var(--line); border-radius: 999px; background: var(--bg); color: var(--fg); font-weight: 500; }
	.online :global(svg) { color: var(--muted); }
	.actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
	.actions :global(.btn) { padding: 0 11px; }
	.actions .primary { min-height: 40px; }
	.plus { display: flex; color: var(--muted); }
	.more :global(.trigger) { width: 40px; padding: 0; }
	.menu { display: flex; flex-direction: column; gap: 2px; }
	.menu button {
		min-height: 36px;
		border: 0;
		background: none;
		padding: 0 10px;
		border-radius: 8px;
		font-size: 14.5px;
		text-align: left;
		white-space: nowrap;
		cursor: pointer;
	}
	.menu button:hover, .menu button:focus-visible { background: var(--hover); }
	.menu .danger { color: var(--danger); font-weight: 600; }
	section { display: flex; flex-direction: column; gap: 8px; }
	h3 { margin: 0; font-size: 13px; font-weight: 600; color: var(--muted); }
	.faces { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
	.faces li { display: flex; align-items: center; gap: 10px; min-height: 40px; }
	.faces img { display: block; width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex: none; }
	.face { flex: none; border-radius: 50%; }
	.face:hover img { opacity: 0.85; }
	.who { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: inherit; font-weight: 600; text-decoration: none; }
	.who:hover { color: inherit; text-decoration: underline; }
	.change { height: 32px; padding: 0 10px; border: 0; border-radius: 8px; background: none; color: var(--accent); font-size: 13.5px; font-weight: 600; cursor: pointer; }
	.change:hover { background: var(--hover); }
	.faces input { flex: 1; }
	.unnamed { font-size: 13px; white-space: nowrap; text-decoration: none; }
	.unnamed:hover { text-decoration: underline; }
	.tags { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
	.also { display: flex; flex-direction: column; border-bottom: 1px solid var(--line); }
	.also a { display: flex; align-items: center; gap: 10px; min-height: 44px; border-top: 1px solid var(--line); color: var(--fg); text-decoration: none; font-size: 14.5px; font-weight: 500; }
	.also a span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.also a :global(svg) { flex: none; color: var(--accent); }
	.also a :global(svg:last-child) { color: var(--muted); }
	.also a:hover span { text-decoration: underline; }
	/* Leaflet's layers stack inside the map, under the shelf's top bar. */
	.map { height: 190px; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: var(--hover); isolation: isolate; }
	.map :global(.leaflet-container) { font: inherit; }
	.map :global(.geo-pin) { background: #2f5fd0; border: 2px solid #fff; border-radius: 50%; box-shadow: 0 0 0 1px rgb(0 0 0 / 0.4); }
	.spot { display: flex; flex-direction: column; gap: 2px; font-size: 13px; color: var(--muted); }
	.spot strong { font-size: 14.5px; font-weight: 600; color: var(--fg); }
	.wait { margin: 0; padding: 6px 8px; white-space: nowrap; }
	pre { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: 13px; margin: 0; color: var(--muted); }
	.error { margin: 0; color: var(--danger); }
	@media (max-width: 800px) {
		aside { left: 0; width: auto; border-left: 0; }
	}
</style>
