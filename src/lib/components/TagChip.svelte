<script lang="ts">
	import Briefcase from '@lucide/svelte/icons/briefcase';
	import Calendar from '@lucide/svelte/icons/calendar';
	import GalleryVerticalEnd from '@lucide/svelte/icons/gallery-vertical-end';
	import MapPin from '@lucide/svelte/icons/map-pin';
	import X from '@lucide/svelte/icons/x';
	import type { Tag } from '#lib/client.ts';
	import { COLORS } from '#lib/colors.ts';

	// A pill with a tag's name. The type isn't spelled out: a color has its swatch, a person can
	// have a face, and what isn't a tag (a collection, trip, date or place) has an icon.
	let {
		tag,
		href,
		onclick,
		onremove,
		count = true,
		negated = false,
		soft = false,
		face,
		photo,
		size,
		title = `${tag.type}: ${tag.name}`
	}: {
		tag: Pick<Tag, 'type' | 'name'> & { count?: number };
		href?: string;
		onclick?: () => void;
		onremove?: () => void;
		count?: boolean;
		/** The filter is for photos without this tag. */
		negated?: boolean;
		/** Filled with the soft accent color: a filter in effect, or a tag a photo has. */
		soft?: boolean;
		/** The id of a face to show in front of a person's name. */
		face?: number;
		/** The id of a photo to show in front of the name. */
		photo?: number;
		/** Font size in pixels, where the chip isn't the usual size. */
		size?: number;
		title?: string;
	} = $props();

	const ICONS: Record<string, typeof X> = { collection: GalleryVerticalEnd, trip: Briefcase, date: Calendar, place: MapPin };
	let Icon = $derived(ICONS[tag.type]);
</script>

{#snippet body()}
	{#if negated}<span class="not">not</span>{/if}
	{#if face != null}<img src="/api/faces/{face}" alt="" />
	{:else if photo != null}<img src="/api/photos/{photo}/thumb" alt="" />
	{:else if tag.type === 'color'}<span class="dot" style:background={COLORS[tag.name]}></span>
	{:else if Icon}<Icon size={14} strokeWidth={1.75} aria-hidden="true" />{/if}
	<span class="name">{tag.name}</span>
	{#if count && tag.count != null}<span class="count">{tag.count.toLocaleString()}</span>{/if}
{/snippet}

<span class="chip {tag.type}" class:negated class:soft class:faced={face != null || photo != null} class:removable={onremove != null} style:font-size={size ? `${size}px` : undefined}>
	{#if href}
		<a class="main" {href} {title}>{@render body()}</a>
	{:else if onclick}
		<button class="main" type="button" {title} {onclick}>{@render body()}</button>
	{:else}
		<span class="main" {title}>{@render body()}</span>
	{/if}
	{#if onremove}
		<button class="remove" type="button" aria-label="Remove {negated ? 'not ' : ''}{tag.type}:{tag.name}" onclick={onremove}><X size={13} strokeWidth={2.2} aria-hidden="true" /></button>
	{/if}
</span>

<style>
	.chip {
		display: inline-flex;
		align-items: center;
		box-sizing: border-box;
		min-height: 30px;
		max-width: 100%;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: var(--surface);
		color: var(--fg);
		font-size: 13px;
		line-height: 1.2;
		white-space: nowrap;
	}
	.soft { border-color: transparent; background: var(--accent-soft); color: var(--accent-soft-fg); font-size: 13.5px; font-weight: 500; }
	.negated { border: 1px dashed var(--dash); background: none; color: var(--fg); }
	.main {
		display: inline-flex;
		gap: 6px;
		align-items: center;
		align-self: stretch;
		min-width: 0;
		padding: 0.3em 0.85em;
		border: 0;
		border-radius: inherit;
		background: none;
		color: inherit;
		font: inherit;
		text-decoration: none;
	}
	.removable .main { padding-right: 0.3em; }
	.faced .main { padding-left: 3px; }
	a.main, button.main { cursor: pointer; }
	a.main:hover, button.main:hover { color: inherit; background: rgb(127 127 127 / 0.12); }
	.main :global(svg) { flex: none; opacity: 0.75; }
	img { flex: none; width: 24px; height: 24px; border-radius: 50%; object-fit: cover; }
	.dot { flex: none; width: 0.75em; height: 0.75em; border-radius: 50%; box-shadow: 0 0 0 1px rgb(27 33 30 / 0.18); }
	.not { color: var(--danger); font-weight: 600; font-size: 0.9em; }
	.name { overflow: hidden; text-overflow: ellipsis; }
	.count { color: var(--muted); font-variant-numeric: tabular-nums; }
	.remove {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 22px;
		height: 22px;
		margin-right: 4px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: none;
		color: inherit;
		cursor: pointer;
	}
	.remove:hover { background: rgb(127 127 127 / 0.2); }
</style>
