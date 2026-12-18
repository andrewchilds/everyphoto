<script lang="ts">
	import Star from '@lucide/svelte/icons/star';
	import { STARRED, type Collection } from '#lib/collections.ts';

	// The contents of a dropdown for putting photos in a collection: the collections to pick from,
	// a box to start a new one, and optionally the collections the photos can be taken out of.
	let {
		collections,
		removable = [],
		disabled = false,
		onadd,
		oncreate,
		onremove
	}: {
		collections: Collection[];
		/** Collections the photos are in; `count` is how many of the photos. */
		removable?: Collection[];
		disabled?: boolean;
		onadd: (collection: Collection) => void;
		oncreate: (name: string) => void;
		onremove?: (collection: Collection) => void;
	} = $props();

	let name = $state('');

	function create(e: SubmitEvent) {
		e.preventDefault();
		// Inside another form, as in the selection bar, the submit must not reach it.
		e.stopPropagation();
		if (name.trim()) oncreate(name.trim());
	}
</script>

{#snippet item(c: Collection, onclick: () => void)}
	<button type="button" {disabled} {onclick}>
		{#if c.id === STARRED}<Star size={13} aria-hidden="true" />{/if}
		<span class="name">{c.name}</span>
		<span class="muted n">{c.count.toLocaleString()}</span>
	</button>
{/snippet}

<div class="menu">
	{#if removable.length}<p class="muted">Add to</p>{/if}
	{#each collections as c (c.id)}{@render item(c, () => onadd(c))}{/each}
	<form onsubmit={create}>
		<input type="text" placeholder="New collection" aria-label="Name for a new collection" autocomplete="off" maxlength="100" bind:value={name} />
		<button class="btn" type="submit" disabled={disabled || !name.trim()}>Create</button>
	</form>
	{#if removable.length}
		<hr />
		<p class="muted">Remove from</p>
		{#each removable as c (c.id)}{@render item(c, () => onremove?.(c))}{/each}
	{/if}
</div>

<style>
	.menu { display: flex; flex-direction: column; min-width: 220px; max-height: 360px; overflow-y: auto; }
	.menu > button {
		display: flex;
		gap: 6px;
		align-items: center;
		border: 0;
		background: none;
		padding: 8px 10px;
		border-radius: 8px;
		text-align: left;
		cursor: pointer;
	}
	.menu > button:hover, .menu > button:focus-visible { background: var(--hover); }
	.menu > button:disabled { opacity: 0.5; cursor: default; }
	.menu > button :global(svg) { flex: none; color: var(--star); fill: currentColor; }
	.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.n { margin-left: auto; padding-left: 12px; font-variant-numeric: tabular-nums; }
	p { margin: 0; padding: 4px 8px 2px; font-size: 13px; }
	hr { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid var(--line); }
	form { display: flex; gap: 6px; padding: 4px; }
	form input { flex: 1; width: 0; min-width: 120px; }
</style>
