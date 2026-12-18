<script lang="ts">
	import type { Tag } from '#lib/client.ts';

	// The contents of a dropdown for tagging a photo: a box that narrows the tags to pick from and
	// names a new one when none of them fits.
	let {
		type,
		tags,
		onadd
	}: {
		type: string;
		/** Tags of this type the photo doesn't have yet. */
		tags: Tag[];
		/** The name of a tag to find or create. */
		onadd: (name: string) => void;
	} = $props();

	// More than this is a list nobody reads; typing narrows it.
	const SHOWN = 50;

	let name = $state('');
	let q = $derived(name.trim().toLowerCase());
	let matches = $derived(q ? tags.filter((t) => t.name.toLowerCase().includes(q)) : tags);
	let exact = $derived(tags.some((t) => t.name.toLowerCase() === q));

	function submit(e: SubmitEvent) {
		e.preventDefault();
		if (q) onadd(name.trim());
	}

	function focus(node: HTMLElement) {
		node.focus();
	}
</script>

<div class="menu">
	<form onsubmit={submit}>
		<input type="text" placeholder="Find or create" aria-label="Name of the {type} to add" autocomplete="off" maxlength="100" use:focus bind:value={name} />
		<button class="btn" type="submit" disabled={!q}>{q && !exact ? 'Create' : 'Add'}</button>
	</form>
	{#each matches.slice(0, SHOWN) as t (t.id)}
		<button type="button" onclick={() => onadd(t.name)}>
			<span class="name">{t.name}</span>
			<span class="muted n">{t.count.toLocaleString()}</span>
		</button>
	{/each}
	{#if matches.length > SHOWN}
		<p class="muted">{(matches.length - SHOWN).toLocaleString()} more; type to narrow them down.</p>
	{/if}
</div>

<style>
	.menu { display: flex; flex-direction: column; min-width: 220px; max-height: 320px; overflow-y: auto; }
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
	.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.n { margin-left: auto; padding-left: 12px; font-variant-numeric: tabular-nums; }
	p { margin: 0; padding: 4px 8px; font-size: 13px; }
	form { position: sticky; top: 0; display: flex; gap: 6px; padding: 4px; background: var(--surface); }
	form input { flex: 1; width: 0; min-width: 120px; }
</style>
