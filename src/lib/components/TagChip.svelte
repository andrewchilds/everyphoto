<script lang="ts">
	import type { Tag } from '#lib/client.ts';
	import { COLORS } from '#lib/colors.ts';

	let {
		tag,
		href,
		onclick,
		onremove,
		count = true
	}: {
		tag: Pick<Tag, 'type' | 'name'> & { count?: number };
		href?: string;
		onclick?: () => void;
		onremove?: () => void;
		count?: boolean;
	} = $props();
</script>

{#snippet body()}
	<span class="dot" style:background={tag.type === 'color' ? COLORS[tag.name] : undefined}></span><span class="type">{tag.type}</span><span class="name">{tag.name}</span>
	{#if count && tag.count != null}<span class="count">{tag.count.toLocaleString()}</span>{/if}
{/snippet}

<span class="chip {tag.type}">
	{#if href}
		<a class="main" {href}>{@render body()}</a>
	{:else if onclick}
		<button class="main" type="button" {onclick}>{@render body()}</button>
	{:else}
		<span class="main">{@render body()}</span>
	{/if}
	{#if onremove}
		<button class="remove" type="button" aria-label="Remove {tag.type}:{tag.name}" onclick={onremove}>×</button>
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
		font-size: 13px;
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
	.type { color: var(--muted); font-size: 11px; }
	.name { overflow: hidden; text-overflow: ellipsis; }
	.count { color: var(--muted); font-variant-numeric: tabular-nums; font-size: 12px; }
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
