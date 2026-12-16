<script lang="ts">
	import type { Tag } from '#lib/client.ts';
	import { COLORS } from '#lib/colors.ts';

	let {
		tag,
		href,
		onclick,
		onremove,
		count = true,
		negated = false,
		size,
		title
	}: {
		tag: Pick<Tag, 'type' | 'name'> & { count?: number };
		href?: string;
		onclick?: () => void;
		onremove?: () => void;
		count?: boolean;
		/** The filter is for photos without this tag. */
		negated?: boolean;
		/** Font size in pixels, where the chip isn't the usual size. */
		size?: number;
		title?: string;
	} = $props();
</script>

{#snippet body()}
	{#if negated}<span class="not">not</span>{/if}<span class="dot" style:background={tag.type === 'color' ? COLORS[tag.name] : undefined}></span><span class="type">{tag.type}</span><span class="name">{tag.name}</span>
	{#if count && tag.count != null}<span class="count">{tag.count.toLocaleString()}</span>{/if}
{/snippet}

<span class="chip {tag.type}" class:negated style:font-size={size ? `${size}px` : undefined}>
	{#if href}
		<a class="main" {href} {title}>{@render body()}</a>
	{:else if onclick}
		<button class="main" type="button" {title} {onclick}>{@render body()}</button>
	{:else}
		<span class="main" {title}>{@render body()}</span>
	{/if}
	{#if onremove}
		<button class="remove" type="button" aria-label="Remove {negated ? 'not ' : ''}{tag.type}:{tag.name}" onclick={onremove}>×</button>
	{/if}
</span>

<style>
	.chip {
		display: inline-flex;
		align-items: stretch;
		border: 1px solid var(--line);
		border-radius: 6px;
		box-shadow: 0 1px 0 var(--line);
		background: var(--surface);
		font-size: 14px;
		line-height: 1;
		white-space: nowrap;
		max-width: 100%;
	}
	.person { --c: var(--person); }
	.theme { --c: var(--theme); }
	.object { --c: var(--object); }
	.text { --c: var(--text-tag); }
	.place { --c: var(--accent); }
	.collection { --c: var(--star); }
	.trip { --c: var(--trip); }
	.date { --c: var(--muted); }
	.color .dot { box-shadow: 0 0 0 1px var(--line); }
	.main {
		display: inline-flex;
		gap: 6px;
		align-items: baseline;
		padding: 6px 8px;
		color: inherit;
		text-decoration: none;
		background: none;
		border: 0;
		font: inherit;
		min-width: 0;
	}
	a.main, button.main { cursor: pointer; }
	a.main:hover, button.main:hover { background: var(--hover); }
	.dot { align-self: center; flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--c); }
	.type { color: var(--muted); font-size: 0.86em; }
	.negated { border-style: dashed; }
	.not { color: var(--danger); font-weight: 600; font-size: 0.86em; }
	.name { overflow: hidden; text-overflow: ellipsis; }
	.count { color: var(--muted); font-variant-numeric: tabular-nums; font-size: 0.93em; }
	.remove {
		border: 0;
		border-left: 1px solid var(--line);
		background: none;
		color: var(--muted);
		padding: 0 8px;
		cursor: pointer;
		font-size: 15px;
	}
	.remove:hover { color: var(--fg); background: var(--hover); }
</style>
