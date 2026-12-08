<script lang="ts">
	import { api, formatDate, TAG_TYPES, type Photo, type PhotoDetail } from '#lib/client.ts';
	import TagChip from './TagChip.svelte';

	let {
		photos,
		index = $bindable(),
		people,
		onclose,
		onchange,
		onneedmore
	}: {
		photos: Photo[];
		index: number;
		people: string[];
		onclose: () => void;
		onchange: () => void;
		onneedmore: () => void;
	} = $props();

	let detail = $state<PhotoDetail | null>(null);
	let failed = $state<string | null>(null);
	let photo = $derived(photos[index]);

	async function load(id: number) {
		try {
			const d = await api<PhotoDetail>(`/api/photos/${id}`);
			if (photos[index]?.id === id) detail = d;
		} catch (e) {
			failed = (e as Error).message;
		}
	}

	$effect(() => {
		detail = null;
		failed = null;
		void load(photo.id);
		if (index >= photos.length - 5) onneedmore();
	});

	function step(delta: number) {
		const n = index + delta;
		if (n >= 0 && n < photos.length) index = n;
	}

	function onkey(e: KeyboardEvent) {
		if ((e.target as HTMLElement).tagName === 'INPUT') {
			if (e.key === 'Escape') (e.target as HTMLElement).blur();
			return;
		}
		if (e.key === 'Escape') onclose();
		else if (e.key === 'ArrowLeft') step(-1);
		else if (e.key === 'ArrowRight') step(1);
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

	const size = (bytes: number) => (bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`);
</script>

<svelte:window onkeydown={onkey} />

<div class="overlay" role="dialog" aria-modal="true" aria-label="Photo viewer">
	<div class="stage">
		<button class="nav prev" type="button" aria-label="Previous photo" disabled={index === 0} onclick={() => step(-1)}>‹</button>
		{#key photo.id}
			<img src="/api/photos/{photo.id}/image" alt="Photo from {formatDate(photo.taken_at)}" />
		{/key}
		<button class="nav next" type="button" aria-label="Next photo" disabled={index >= photos.length - 1} onclick={() => step(1)}>›</button>
	</div>

	<aside>
		<div class="top">
			<strong>{formatDate(detail?.taken_at ?? photo.taken_at)}</strong>
			<button class="btn" type="button" onclick={onclose}>Close</button>
		</div>
		{#if failed}<p class="error">{failed}</p>{/if}
		{#if detail}
			<p class="path">{detail.path}</p>
			<p class="muted meta">
				{detail.width} × {detail.height} · {size(detail.size)}
				{#if detail.taken_src !== 'exif'}· date from {detail.taken_src === 'name' ? 'filename' : 'file modified time'}{/if}
			</p>
			<button class="btn" type="button" onclick={() => api(`/api/photos/${detail!.id}/reveal`, {})}>Show in Finder</button>
			{#if detail.lat != null && detail.lon != null}
				<p class="meta">
					<a href="/?geo={detail.lat.toFixed(5)},{detail.lon.toFixed(5)},1" onclick={onclose}>Photos within 1 km of here</a>
					<span class="muted">· {detail.lat.toFixed(4)}, {detail.lon.toFixed(4)}</span>
				</p>
			{/if}

			{#if detail.faces.length}
				<h2>People</h2>
				<ul class="faces">
					{#each detail.faces as face (face.id)}
						<li>
							<img src="/api/faces/{face.id}" alt="" />
							<input
								type="text"
								list="people-names"
								aria-label="Name for this face"
								placeholder="Who is this?"
								value={face.auto ? '' : (face.name ?? '')}
								onchange={(e) => nameFace(face.id, face.auto ? null : face.name, e.currentTarget.value)}
							/>
							{#if face.auto}<span class="muted">{face.name}</span>{/if}
						</li>
					{/each}
				</ul>
				<datalist id="people-names">
					{#each people as name}<option value={name}></option>{/each}
				</datalist>
			{/if}

			{#each TAG_TYPES.filter((t) => t !== 'person') as type}
				{@const tags = detail.tags.filter((t) => t.type === type)}
				{#if tags.length}
					<h2>{type}</h2>
					<div class="tags">
						{#each tags as tag (tag.id)}
							<TagChip {tag} href="/?tags={tag.id}" />
						{/each}
					</div>
				{/if}
			{/each}

			{#if detail.text}
				<h2>Recognised text</h2>
				<pre>{detail.text}</pre>
			{/if}
		{/if}
	</aside>
</div>

<style>
	.overlay {
		position: fixed;
		inset: 0;
		z-index: 20;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 340px;
		background: #0c0c0d;
	}
	.stage { position: relative; display: flex; align-items: center; justify-content: center; min-height: 0; min-width: 0; }
	.stage img { max-width: 100%; max-height: 100vh; object-fit: contain; }
	.nav {
		position: absolute;
		top: 50%;
		transform: translateY(-50%);
		width: 44px;
		height: 64px;
		border: 0;
		border-radius: 6px;
		background: rgb(0 0 0 / 0.45);
		color: #fff;
		font-size: 30px;
		cursor: pointer;
	}
	.nav:disabled { opacity: 0.25; cursor: default; }
	.prev { left: 12px; }
	.next { right: 12px; }
	aside { background: var(--surface); padding: 16px; overflow-y: auto; border-left: 1px solid var(--line); }
	.top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
	.path { font-size: 12px; overflow-wrap: anywhere; margin: 12px 0 4px; }
	.meta { font-size: 12px; margin: 0 0 12px; }
	.meta a { color: var(--accent); }
	.btn + .meta { margin-top: 12px; }
	.faces { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
	.faces li { display: flex; align-items: center; gap: 8px; }
	.faces img { width: 44px; height: 44px; border-radius: 6px; flex: none; }
	.faces input { flex: 1; }
	.faces .muted { font-size: 12px; white-space: nowrap; }
	.tags { display: flex; flex-wrap: wrap; gap: 6px; }
	pre { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: 12px; margin: 0; color: var(--muted); }
	.error { color: var(--danger); }
	@media (max-width: 800px) {
		.overlay { grid-template-columns: 1fr; grid-template-rows: 55vh 1fr; }
		.stage img { max-height: 55vh; }
		aside { border-left: 0; border-top: 1px solid var(--line); }
	}
</style>
