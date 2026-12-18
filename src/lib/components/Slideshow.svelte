<script lang="ts">
	import { untrack } from 'svelte';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';

	// Photos shown one at a time, each fading in over the one before. The page counts `tick` up and
	// every slideshow on it moves on when it changes, `delay` ms later, so they change in a ripple.
	// With `href`, the Photos page showing what the photos were picked from, a click on the photo
	// opens that as a slideshow starting from it.
	let { photos, label, tick, delay = 0, href }: { photos: { id: number; taken_at: string }[]; label: string; tick: number; delay?: number; href?: string } = $props();

	let current = $state(0);
	// The one being faded over, which stays up underneath until the next change.
	let previous = $state<number | null>(null);
	// Photos whose image has arrived, or failed and fallen back to the thumbnail.
	let ready = $state<Record<number, true>>({});
	let failed = $state<Record<number, true>>({});
	let hovering = $state(false);
	// The last change was a click on an arrow, which fades faster than the slideshow does by itself.
	let quick = $state(false);

	let count = $derived(photos.length);
	let next = $derived((current + 1) % count);
	let before = $derived((current - 1 + count) % count);
	// The photo on show has its image, so the ones either side can fetch theirs. Until then they
	// would only take a share of the connection from it, and of Dropbox for an online-only photo.
	let settled = $derived(!!ready[photos[current].id]);

	function show(index: number, byHand = false) {
		if (index === current) return;
		quick = byHand;
		previous = current;
		current = index;
	}

	let seen = untrack(() => tick);
	$effect(() => {
		if (tick === seen) return;
		seen = tick;
		const timer = setTimeout(() => {
			// One that is pointed at, or whose next photo hasn't loaded, sits this change out.
			if (count > 1 && !hovering && ready[photos[next].id]) show(next);
		}, delay);
		return () => clearTimeout(timer);
	});

	const date = (iso: string) => {
		const d = new Date(iso);
		return isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { dateStyle: 'long' });
	};
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="show" aria-label={label} aria-roledescription="slideshow" role="group" onmouseenter={() => (hovering = true)} onmouseleave={() => (hovering = false)}>
	{#each photos as p, i (p.id)}
		<!-- Only the photo on show, the one under it and, after it has loaded, the ones either side have their images. -->
		{#if i === current || i === previous || (settled && (i === next || i === before))}
			<div class="slide" class:on={i === current} class:quick class:was={i === previous && i !== current}>
				<!-- The thumbnail, at full size, is what shows until the image itself has arrived over it. -->
				<img class="photo" src="/api/photos/{p.id}/thumb" alt="" />
				<img
					class="photo"
					src={failed[p.id] ? `/api/photos/${p.id}/thumb` : `/api/photos/${p.id}/image`}
					alt=""
					onload={() => (ready[p.id] = true)}
					onerror={() => (failed[p.id] ? (ready[p.id] = true) : (failed[p.id] = true))}
				/>
			</div>
		{/if}
	{/each}
	<div class="caption">
		{#if date(photos[current].taken_at)}<span>{date(photos[current].taken_at)}</span>{/if}
		{#if count > 1}<span class="n">{current + 1} of {count}</span>{/if}
	</div>
	{#if href}
		<a class="open" href="{href}{href.includes('?') ? '&' : '?'}view=slideshow&photo={photos[current].id}" aria-label="Open {label} as a slideshow from this photo"></a>
	{/if}
	{#if count > 1}
		<button class="nav prev" type="button" aria-label="Previous photo" onclick={() => show(before, true)}><ChevronLeft size={20} /></button>
		<button class="nav next" type="button" aria-label="Next photo" onclick={() => show(next, true)}><ChevronRight size={20} /></button>
	{/if}
</div>

<style>
	/* Fills the top of its card, which rounds the corners. Every photo covers it: no bars beside one. */
	.show { position: relative; height: 300px; overflow: hidden; background: var(--placeholder); color: #fff; }
	/* The new photo fades in on top of the last one, which stays as it was until it is covered. */
	.slide { position: absolute; inset: 0; opacity: 0; background: var(--placeholder); }
	.slide.on.quick { transition-duration: 80ms; }
	.slide.was { opacity: 1; z-index: 1; }
	.slide.on { opacity: 1; z-index: 2; transition: opacity 1.5s ease-in-out; }
	.photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 35%; }
	.caption {
		position: absolute; z-index: 3; left: 12px; right: 12px; bottom: 12px;
		display: flex; justify-content: space-between; gap: 12px;
		font-size: 12.5px; font-weight: 500; pointer-events: none;
	}
	.caption span { padding: 4px 10px; border-radius: 999px; background: rgb(20 24 22 / 0.66); white-space: nowrap; }
	.n { margin-left: auto; font-variant-numeric: tabular-nums; }
	/* Over the photo and under the arrows. */
	.open { position: absolute; inset: 0; z-index: 3; }
	.open:focus-visible { outline-offset: -3px; }
	.nav {
		position: absolute; z-index: 3; top: 50%; translate: 0 -50%;
		display: grid; place-items: center; width: 34px; height: 34px; padding: 0;
		border: 0; border-radius: 50%; background: rgb(20 24 22 / 0.5); color: #fff; cursor: pointer;
		opacity: 0; transition: opacity 0.15s;
	}
	.prev { left: 10px; }
	.next { right: 10px; }
	.show:hover .nav, .nav:focus-visible { opacity: 1; }
	.nav:hover { background: rgb(20 24 22 / 0.75); }
	@media (prefers-reduced-motion: reduce) {
		.slide.on { transition: none; }
	}
</style>
