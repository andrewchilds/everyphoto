<script lang="ts">
	import { untrack } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Info from '@lucide/svelte/icons/info';
	import Maximize from '@lucide/svelte/icons/maximize';
	import Minimize from '@lucide/svelte/icons/minimize';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import Star from '@lucide/svelte/icons/star';
	import { formatDate, type Photo } from '#lib/client.ts';

	// The Photos page's result set shown one photo at a time on a dark stage, each fading in over
	// the one before, or sliding in from the side it was asked for from, with a strip of thumbnails
	// underneath. It fills its container, or the screen: full screen leaves the photo alone, with
	// the bar and the strip sliding up over it while the pointer is at the bottom.
	let {
		index,
		count,
		photoAt,
		ensure,
		held = false,
		onindex,
		oninfo,
		onstar
	}: {
		/** Position in the result set of `count` photos; `onindex` asks the parent to change it. */
		index: number;
		count: number;
		/** The photo at a position, if the parent has loaded it. */
		photoAt: (index: number) => Photo | undefined;
		/** Ask the parent to load the photos from one position to another. */
		ensure: (from: number, to: number) => unknown;
		/** The shelf is open: it has the arrow keys, and the slideshow waits. */
		held?: boolean;
		onindex: (index: number) => void;
		oninfo: () => void;
		onstar: (photo: Photo) => void;
	} = $props();

	/** How long a photo can stay up once its full-size image has arrived, in seconds; the user picks. */
	const SPEEDS = [3, 5, 10, 30, 60];
	const SPEED_KEY = 'everyphoto.slideshowSpeed';
	/** A thumbnail in the strip is a square this big, one every STEP pixels. Both match the CSS. */
	const THUMB = 56;
	const STEP = 60;

	let playing = $state(true);
	let speed = $state(storedSpeed());
	// Milliseconds until the slideshow moves on, counted down in the speed menu's label.
	let left = $state(0);

	function storedSpeed(): number {
		try {
			const n = Number(localStorage.getItem(SPEED_KEY));
			if (SPEEDS.includes(n)) return n;
		} catch {
			// no storage: the default
		}
		return 5;
	}

	function setSpeed(n: number) {
		speed = n;
		try {
			localStorage.setItem(SPEED_KEY, String(n));
		} catch {
			// not kept
		}
	}
	// The last change was the slideshow's own, which fades slower than one made by hand.
	let slow = $state(false);
	// The photo on show and the one it is fading in over. The one on show stays until the photo at
	// `index` has been loaded, so a jump to a part of the results not fetched yet doesn't blank it.
	let current = $state.raw<Photo>();
	let previous = $state.raw<Photo>();
	// Which way the last change went when it was a step to a neighbor made by hand (an arrow, an
	// arrow key, here or in the shelf, or the thumbnail next door): 1 forward, -1 back. The photo
	// slides in from that side. 0 for anything else, which only fades.
	let dir = $state(0);
	let shown = 0; // the index of `current`
	// Photos whose full-size image has arrived, and those where it failed and the thumbnail stands in.
	let loaded = $state<Record<number, true>>({});
	let failed = $state<Record<number, true>>({});

	$effect.pre(() => {
		const photo = photoAt(index);
		if (!photo) return;
		untrack(() => {
			if (photo.id !== current?.id) {
				previous = current;
				const step = index - shown;
				dir = current && !(slow && !held) && Math.abs(step) === 1 ? step : 0;
			}
			current = photo;
			shown = index;
		});
	});

	// The next photo's images are fetched ahead, so it can fade in complete.
	let upcoming = $derived(count > 1 ? photoAt((index + 1) % count) : undefined);
	let slides = $derived.by(() => {
		const out: { photo: Photo; role: 'was' | 'on' | 'next' }[] = [];
		if (previous && previous.id !== current?.id) out.push({ photo: previous, role: 'was' });
		if (current) out.push({ photo: current, role: 'on' });
		if (upcoming && !out.some((s) => s.photo.id === upcoming.id)) out.push({ photo: upcoming, role: 'next' });
		return out;
	});
	let waiting = $derived(current != null && !loaded[current.id] && !failed[current.id]);

	function go(to: number, auto = false) {
		if (to < 0 || to >= count || to === index) return;
		slow = auto;
		onindex(to);
	}

	// Keep the photos around the one on show loaded.
	$effect(() => {
		void photoAt(index);
		void ensure(index - 2, index + 2);
	});

	// Move on `speed` seconds after the photo on show is there in full; the last photo is followed
	// by the first. Anything that holds it up, or a change of speed, starts the count again.
	$effect(() => {
		const hold = speed * 1000;
		left = hold;
		if (!playing || held || count < 2 || !current || waiting) return;
		if (photoAt(index)?.id !== current.id) return;
		const next = (index + 1) % count;
		const end = performance.now() + hold;
		const timer = setTimeout(() => go(next, true), hold);
		const tick = setInterval(() => (left = Math.max(0, end - performance.now())), 100);
		return () => {
			clearTimeout(timer);
			clearInterval(tick);
		};
	});

	function onkey(e: KeyboardEvent) {
		const target = e.target as HTMLElement;
		if (held || e.metaKey || e.ctrlKey || e.altKey || target.closest('input, select, textarea, video')) return;
		if (e.key === 'ArrowLeft') go(index - 1);
		else if (e.key === 'ArrowRight') go(index + 1);
		else if (e.key === 'Home') go(0);
		else if (e.key === 'End') go(count - 1);
		else if (e.key === ' ' && !target.closest('button, a')) playing = !playing;
		else if (e.key === 'f' && canFull) toggleFull();
		else return;
		// A key the page leaves alone goes back to the app's window, which plays the alert sound.
		e.preventDefault();
	}

	// --- the strip: every photo has a place in it, and only those near the part on screen are drawn.
	// It is padded by half its width at each end, so scrolling to `i * STEP` centers photo `i`. ---
	let stripEl = $state<HTMLElement>();
	let stripWidth = $state(0);
	let centered = $state(0); // the photo in the middle of the strip as it is scrolled now
	let pad = $derived(Math.max(0, (stripWidth - THUMB) / 2));
	let reach = $derived(Math.ceil(stripWidth / 2 / STEP) + 4);
	let first = $derived(Math.max(0, Math.min(centered, count - 1) - reach));
	let last = $derived(Math.min(count - 1, centered + reach));
	let drawn = $derived(Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i));

	// Follow the photo on show: a glide to a neighbor, a jump to anything far off.
	$effect(() => {
		const left = index * STEP;
		void pad;
		if (!stripEl) return;
		const far = Math.abs(stripEl.scrollLeft - left) > 2 * stripEl.clientWidth;
		const still = far || matchMedia('(prefers-reduced-motion: reduce)').matches;
		stripEl.scrollTo({ left, behavior: still ? 'instant' : 'smooth' });
	});

	// Fetch the strip's photos once it has stopped moving, so scrolling it across the whole library
	// doesn't fetch everything it passes.
	$effect(() => {
		const [from, to] = [first, last];
		void photoAt(from);
		void photoAt(to);
		const timer = setTimeout(() => void ensure(from, to), 120);
		return () => clearTimeout(timer);
	});

	// --- full screen: nothing but the photo. The arrows are unseen and take the sides of the screen,
	// and the bar and the strip come up from the bottom while the pointer is down there. ---
	/** How near the bottom of the screen the pointer has to come to bring the bar and the strip up. */
	const EDGE = 64;
	/** How long the pointer stays still before it is hidden, in milliseconds. */
	const IDLE = 2000;
	const canFull = document.fullscreenEnabled;
	let rootEl = $state<HTMLElement>();
	let panelEl = $state<HTMLElement>();
	let full = $state(false);
	let peek = $state(false);
	let idle = $state(false);
	let idleTimer: ReturnType<typeof setTimeout> | undefined;

	function toggleFull() {
		if (!canFull || !rootEl) return;
		if (document.fullscreenElement) void document.exitFullscreen();
		else {
			// The shelf is left behind by full screen, so it closes.
			if (held) oninfo();
			void rootEl.requestFullscreen().catch(() => {});
		}
	}

	function onfullscreenchange() {
		full = document.fullscreenElement != null && document.fullscreenElement === rootEl;
		peek = false;
		idle = false;
		clearTimeout(idleTimer);
	}

	function onmove(e: MouseEvent) {
		if (!full) return;
		// Once up, they stay for as long as the pointer is over them.
		peek = e.clientY >= innerHeight - (peek ? (panelEl?.offsetHeight ?? EDGE) : EDGE);
		idle = false;
		clearTimeout(idleTimer);
		if (!peek) idleTimer = setTimeout(() => (idle = true), IDLE);
	}

	/** The shelf is beside the slideshow, so it is opened out of full screen. */
	function info() {
		if (full) void document.exitFullscreen();
		oninfo();
	}

	$effect(() => () => clearTimeout(idleTimer));

	/** A mouse wheel turns vertically; the strip only goes sideways. */
	function onwheel(e: WheelEvent) {
		if (!stripEl || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
		stripEl.scrollLeft += e.deltaY;
		e.preventDefault();
	}
</script>

<svelte:window onkeydown={onkey} />
<svelte:document {onfullscreenchange} />

<div
	class="slideshow"
	class:fs={full}
	class:peek
	class:idle
	role="group"
	aria-roledescription="slideshow"
	aria-label="Slideshow"
	bind:this={rootEl}
	onmousemove={onmove}
	onmouseleave={() => (peek = false)}
>
	<div class="stage">
		{#each slides as slide (slide.photo.id)}
			{@const id = slide.photo.id}
			<div class="slide {slide.role}" class:slow={slow && !held && !dir} class:fwd={dir === 1} class:back={dir === -1}>
				<!-- The thumbnail, at full size, is what shows until the image itself has arrived over it. -->
				<img class="rough" src="/api/photos/{id}/thumb" alt="" />
				{#if !failed[id]}
					<img
						class="full"
						class:in={loaded[id]}
						src="/api/photos/{id}/image"
						alt="{slide.photo.video ? 'Video' : 'Photo'} from {formatDate(slide.photo.taken_at)}"
						onload={() => (loaded[id] = true)}
						onerror={() => (failed[id] = true)}
					/>
				{/if}
			</div>
		{/each}
		{#if waiting && current}
			{#key current.id}
				<span class="spinner" role="status" aria-label="Loading the full-size photo"></span>
			{/key}
		{/if}
		<button class="nav prev" type="button" aria-label="Previous photo" disabled={index === 0} onclick={() => go(index - 1)}>
			<ChevronLeft size={22} aria-hidden="true" />
		</button>
		<button class="nav next" type="button" aria-label="Next photo" disabled={index >= count - 1} onclick={() => go(index + 1)}>
			<ChevronRight size={22} aria-hidden="true" />
		</button>
	</div>

	<div class="panel" bind:this={panelEl}>
	<div class="bar">
		<button class="tool play" type="button" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)' : 'Play (Space)'} onclick={() => (playing = !playing)}>
			{#if playing}<Pause size={16} aria-hidden="true" />{:else}<Play size={16} aria-hidden="true" />{/if}
		</button>
		<!-- The label counts down to the next photo; the menu itself is a select lying unseen over it. -->
		<span class="speed" title="Time on each photo">
			<span class="left" aria-hidden="true">{Math.max(1, Math.ceil(left / 1000))}s</span>
			<ChevronDown size={14} aria-hidden="true" />
			<select aria-label="Time on each photo" value={speed} onchange={(e) => setSpeed(Number(e.currentTarget.value))}>
				{#each SPEEDS as n (n)}
					<option value={n}>{n} seconds</option>
				{/each}
			</select>
		</span>
		<span class="when">{current ? formatDate(current.taken_at) : ''}</span>
		<span class="n">{(index + 1).toLocaleString()} / {count.toLocaleString()}</span>
		{#if current}
			<button
				class="tool star"
				type="button"
				aria-label="Starred"
				aria-pressed={current.starred === 1}
				title={current.starred ? 'Remove from Starred' : 'Add to Starred'}
				onclick={() => current && onstar(current)}
			>
				<Star size={16} aria-hidden="true" />
			</button>
		{/if}
		<button class="tool" type="button" aria-label="Details" aria-pressed={held} title="Show this photo's details" onclick={info}>
			<Info size={16} aria-hidden="true" />
		</button>
		{#if canFull}
			<button class="tool" type="button" aria-label="Full screen" aria-pressed={full} title={full ? 'Leave full screen (F)' : 'Full screen (F)'} onclick={toggleFull}>
				{#if full}<Minimize size={16} aria-hidden="true" />{:else}<Maximize size={16} aria-hidden="true" />{/if}
			</button>
		{/if}
	</div>

	<div class="strip" bind:this={stripEl} bind:clientWidth={stripWidth} onscroll={() => stripEl && (centered = Math.round(stripEl.scrollLeft / STEP))} {onwheel}>
		<div class="track" style:width="{2 * pad + count * STEP - (STEP - THUMB)}px">
			{#each drawn as i (i)}
				{@const photo = photoAt(i)}
				<button
					type="button"
					class="thumb"
					style:left="{pad + i * STEP}px"
					aria-label="Photo {(i + 1).toLocaleString()}{photo ? `, ${formatDate(photo.taken_at)}` : ''}"
					aria-current={i === index ? 'true' : undefined}
					onclick={() => go(i)}
				>
					{#if photo}<img src="/api/photos/{photo.id}/thumb" alt="" loading="lazy" />{/if}
				</button>
			{/each}
		</div>
	</div>
	</div>
</div>

<style>
	.slideshow { display: flex; flex-direction: column; height: 100%; background: #0e0e0f; color: #e8e8e6; }
	.stage { position: relative; flex: 1; min-height: 0; overflow: hidden; }
	/* The new photo fades in on top of the last one, which stays as it was until it is covered.
	   The one after waits underneath, unseen, with its images loading. */
	.slide { position: absolute; inset: 0; background: #0e0e0f; }
	.slide.next { opacity: 0; z-index: 0; }
	.slide.was { z-index: 1; }
	.slide.on { z-index: 2; animation: appear 250ms ease-out; }
	.slide.on.slow { animation: appear 1.2s ease-in-out; }
	@keyframes appear {
		from { opacity: 0; }
	}
	/* A step to the next photo or the one before: the new one comes in from that side as the old
	   one leaves by the other. */
	.slide.fwd { --shift: 48px; }
	.slide.back { --shift: -48px; }
	.slide.on:is(.fwd, .back) { animation: enter 300ms ease-out; }
	.slide.was:is(.fwd, .back) { animation: leave 300ms ease-out forwards; }
	@keyframes enter {
		from { opacity: 0; translate: var(--shift) 0; }
	}
	@keyframes leave {
		to { opacity: 0; translate: calc(-1 * var(--shift)) 0; }
	}
	.slide img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
	.full { opacity: 0; transition: opacity 250ms; }
	.full.in { opacity: 1; }
	/* Out of the way in a corner, and only once the wait has gone on long enough to notice. */
	.spinner {
		position: absolute;
		z-index: 3;
		top: 14px;
		right: 14px;
		box-sizing: border-box;
		width: 18px;
		height: 18px;
		border: 2px solid rgb(255 255 255 / 0.25);
		border-top-color: rgb(255 255 255 / 0.85);
		border-radius: 50%;
		filter: drop-shadow(0 0 2px rgb(0 0 0 / 0.6));
		animation: spin 0.9s linear infinite, appear 200ms 300ms backwards;
	}
	@keyframes spin {
		to { rotate: 360deg; }
	}
	.nav {
		position: absolute;
		z-index: 3;
		top: 50%;
		translate: 0 -50%;
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: rgb(0 0 0 / 0.45);
		color: #fff;
		cursor: pointer;
		opacity: 0;
		transition: opacity 150ms;
	}
	.prev { left: 14px; }
	.next { right: 14px; }
	.stage:hover .nav, .nav:focus-visible { opacity: 1; }
	.nav:hover { background: rgb(0 0 0 / 0.7); }
	.stage .nav:disabled { opacity: 0; cursor: default; }

	.panel { flex: none; }
	/* Full screen: the photo has the screen to itself. The arrows are the sides of it, unseen, and
	   the bar and the strip wait below the bottom edge. */
	.fs .panel {
		position: absolute;
		z-index: 4;
		left: 0;
		right: 0;
		bottom: 0;
		background: rgb(14 14 15 / 0.82);
		backdrop-filter: blur(12px);
		translate: 0 100%;
		transition: translate 200ms ease-out;
	}
	.fs.peek .panel, .fs .panel:has(:focus-visible) { translate: 0 0; }
	.fs .nav, .fs .nav:hover {
		top: 0;
		translate: none;
		width: 20%;
		height: 100%;
		border-radius: 0;
		background: none;
		color: transparent;
		opacity: 1;
	}
	.fs .prev { left: 0; }
	.fs .next { right: 0; }
	.fs .nav:focus-visible { outline-offset: -2px; }
	.fs.idle, .fs.idle * { cursor: none; }

	.bar { flex: none; display: flex; align-items: center; gap: 6px; padding: 6px 12px 2px; font-size: 14px; }
	.when { margin-left: 4px; }
	.n { margin-right: auto; padding-left: 8px; color: #9a9ea6; font-variant-numeric: tabular-nums; }
	.tool {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		padding: 0;
		border: 0;
		border-radius: 6px;
		background: none;
		color: inherit;
		cursor: pointer;
	}
	.tool:hover { background: rgb(255 255 255 / 0.12); }
	.play :global(svg) { fill: currentColor; }
	.speed {
		position: relative;
		display: flex;
		align-items: center;
		gap: 2px;
		height: 30px;
		padding: 0 6px;
		border-radius: 6px;
		color: #9a9ea6;
		font-variant-numeric: tabular-nums;
	}
	.speed:hover { background: rgb(255 255 255 / 0.12); color: inherit; }
	.speed:has(:focus-visible) { outline: 2px solid #86a8ff; }
	.left { min-width: 3ch; text-align: right; }
	.speed select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
	.tool[aria-pressed='true'] { background: rgb(255 255 255 / 0.16); }
	.star[aria-pressed='true'] { background: none; color: #ffcc33; }
	.star[aria-pressed='true']:hover { background: rgb(255 255 255 / 0.12); }
	.star[aria-pressed='true'] :global(svg) { fill: currentColor; }
	.slideshow :focus-visible { outline-color: #86a8ff; }

	.strip { flex: none; overflow-x: auto; overflow-y: hidden; padding: 6px 0 8px; scrollbar-width: none; }
	.strip::-webkit-scrollbar { display: none; }
	.track { position: relative; height: 56px; }
	.thumb {
		position: absolute;
		top: 0;
		width: 56px;
		height: 56px;
		padding: 0;
		border: 0;
		border-radius: 4px;
		overflow: hidden;
		background: #26282b;
		cursor: pointer;
		opacity: 0.55;
		transition: opacity 150ms;
	}
	.thumb:hover, .thumb:focus-visible, .thumb[aria-current] { opacity: 1; }
	.thumb[aria-current] { outline: 2px solid #fff; outline-offset: -2px; }
	.thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
	@media (prefers-reduced-motion: reduce) {
		.slide.on, .slide.on.slow, .slide.on:is(.fwd, .back), .slide.was:is(.fwd, .back) { animation: none; }
		.full { transition: none; }
		.fs .panel { transition: none; }
	}
</style>
